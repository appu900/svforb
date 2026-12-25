import { Injectable } from '@nestjs/common';
import { Prisma, SellMoreChargeStatus, SellMoreFormatStatus, SellMoreListingStatus, SellMoreOfferStatus, SellMoreOrderStatus, SellMoreSide } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SaversClock } from '../../savers/savers-clock';
import { orderedQuantity } from '../common/packaging';
import { money } from '../common/views';
import { SellMoreParties, party, partyName } from '../market/party.service';
import { sellerPartyOf } from '../orders/order-lifecycle.service';

export type AttentionType = 'OFFERS' | 'ORDERS_TO_CONFIRM' | 'AWAITING_BUYER' | 'PRICE_NEEDED' | 'DELIVERIES_TO_CONFIRM' | 'RECALL' | 'FEES_UNPAID';

export interface AttentionRow {
  type: AttentionType;
  /** Whose work it is: a buyer's offers open My purchases, a seller's open Offers & enquiries */
  role: SellMoreSide;
  count: number;
  title: string;
  detail: string;
  deadline: { at: string; secondsLeft: number } | null;
  /** The record that comes first; open it directly when `count` is 1 */
  target: { id: string } | null;
}

const { SELLER, BUYER } = SellMoreSide;
const MINUTE = 60_000;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "18 hours", "1 hour", "40 minutes". */
export function timeLeft(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / MINUTE));
  return minutes < 60 ? plural(minutes, 'minute') : plural(Math.floor(minutes / 60), 'hour');
}

/** What needs an answer: M01 "Needs your attention" and the same counts on D08. */
@Injectable()
export class SellMoreAttention {
  constructor(
    private readonly prisma: PrismaService,
    private readonly parties: SellMoreParties,
    private readonly clock: SaversClock,
  ) {}

  private deadline(at: Date | null): AttentionRow['deadline'] {
    return at ? { at: at.toISOString(), secondsLeft: Math.max(0, Math.floor((at.getTime() - this.clock.now().getTime()) / 1000)) } : null;
  }

  private day(at: Date, timezone: string): string {
    return new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', timeZone: timezone }).format(at);
  }

  private left(at: Date): string {
    return timeLeft(at.getTime() - this.clock.now().getTime());
  }

  // ─── Counts (D08) ────────────────────────────────────────────────────────

  private sellerWhere(organisationId: number, siteIds: number[] | null) {
    const orders: Prisma.SellMoreOrderWhereInput = { sellerOrganisationId: organisationId, ...(siteIds ? { sellerSiteId: { in: siteIds } } : {}) };
    return {
      offers: { sellerOrganisationId: organisationId, ...(siteIds ? { sellerSiteId: { in: siteIds } } : {}), status: SellMoreOfferStatus.OPEN, turn: SELLER } satisfies Prisma.SellMoreOfferWhereInput,
      confirm: { ...orders, status: SellMoreOrderStatus.REQUESTED },
      delivered: { ...orders, status: SellMoreOrderStatus.DELIVERED },
      price: {
        organisationId,
        ...(siteIds ? { siteId: { in: siteIds } } : {}),
        status: { in: [SellMoreListingStatus.LIVE, SellMoreListingStatus.SCHEDULED] },
        formats: { some: { enabled: true, status: SellMoreFormatStatus.PRICE_NEEDED } },
      } satisfies Prisma.SellMoreListingWhereInput,
      fees: { organisationId, status: { in: [SellMoreChargeStatus.RETRYING, SellMoreChargeStatus.FAILED] } } satisfies Prisma.SellMoreChargeWhereInput,
    };
  }

  /** All five lines of D08, zeros included; fees only for people who may see them. */
  async counts(organisationId: number, siteIds: number[] | null, withFees: boolean): Promise<{ key: AttentionType; count: number; target: null }[]> {
    const w = this.sellerWhere(organisationId, siteIds);
    const [offers, confirm, delivered, price, fees] = await Promise.all([
      this.prisma.sellMoreOffer.count({ where: w.offers }),
      this.prisma.sellMoreOrder.count({ where: w.confirm }),
      this.prisma.sellMoreOrder.count({ where: w.delivered }),
      this.prisma.sellMoreListing.count({ where: w.price }),
      withFees ? this.prisma.sellMoreCharge.count({ where: w.fees }) : 0,
    ]);
    const rows: [AttentionType, number][] = [['OFFERS', offers], ['ORDERS_TO_CONFIRM', confirm], ['AWAITING_BUYER', delivered], ['PRICE_NEEDED', price], ...(withFees ? ([['FEES_UNPAID', fees]] as [AttentionType, number][]) : [])];
    return rows.map(([key, count]) => ({ key, count, target: null }));
  }

  // ─── M01 rows ────────────────────────────────────────────────────────────

  async seller(organisationId: number, siteIds: number[] | null, withFees: boolean): Promise<AttentionRow[]> {
    const w = this.sellerWhere(organisationId, siteIds);
    const count = new Map((await this.counts(organisationId, siteIds, withFees)).map((r) => [r.key, r.count]));
    const n = (key: AttentionType) => count.get(key) ?? 0;
    const rows: AttentionRow[] = [];

    if (n('FEES_UNPAID')) {
      const sum = await this.prisma.sellMoreCharge.aggregate({ where: w.fees, _sum: { totalMinor: true } });
      const first = await this.prisma.sellMoreCharge.findFirst({ where: w.fees, select: { currency: true } });
      rows.push({ type: 'FEES_UNPAID', role: SELLER, count: n('FEES_UNPAID'), title: `${plural(n('FEES_UNPAID'), 'fee')} unpaid`, detail: `${money(sum._sum.totalMinor ?? 0, first?.currency ?? 'AUD')} is overdue. Pay it to keep selling.`, deadline: null, target: null });
    }
    if (n('OFFERS')) {
      const o = await this.prisma.sellMoreOffer.findFirst({ where: w.offers, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }] });
      const buyer = o ? await this.parties.one(o.buyerOrganisationId) : null;
      if (o) rows.push({ type: 'OFFERS', role: SELLER, count: n('OFFERS'), title: `${plural(n('OFFERS'), 'offer')} to answer`, detail: `${buyer?.name || 'A'} offer expires in ${this.left(o.expiresAt)}`, deadline: this.deadline(o.expiresAt), target: { id: o.publicId } });
    }
    if (n('ORDERS_TO_CONFIRM')) {
      const o = await this.prisma.sellMoreOrder.findFirst({ where: w.confirm, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }] });
      const buyer = o ? await this.parties.one(o.buyerOrganisationId) : null;
      if (o) {
        const left = o.expiresAt ? ` ${this.left(o.expiresAt)} left` : '';
        rows.push({ type: 'ORDERS_TO_CONFIRM', role: SELLER, count: n('ORDERS_TO_CONFIRM'), title: `${plural(n('ORDERS_TO_CONFIRM'), 'order')} to confirm`, detail: `${buyer?.name || 'A buyer'}, ${orderedQuantity(o.format, o.quantity, o.units, o).label}.${left}`, deadline: this.deadline(o.expiresAt), target: { id: o.publicId } });
      }
    }
    if (n('AWAITING_BUYER')) {
      const o = await this.prisma.sellMoreOrder.findFirst({ where: w.delivered, orderBy: [{ autoConfirmAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }] });
      if (o) {
        const auto = o.autoConfirmAt && !o.autoConfirmStoppedAt ? o.autoConfirmAt : null;
        rows.push({ type: 'AWAITING_BUYER', role: SELLER, count: n('AWAITING_BUYER'), title: `${n('AWAITING_BUYER')} ${n('AWAITING_BUYER') === 1 ? 'delivery' : 'deliveries'} awaiting buyer`, detail: auto ? `Confirms automatically on ${this.day(auto, o.buyerTimezone)}` : 'The buyer has to confirm it: the batch was recalled', deadline: this.deadline(auto), target: { id: o.publicId } });
      }
    }
    if (n('PRICE_NEEDED')) {
      const l = await this.prisma.sellMoreListing.findFirst({ where: w.price, orderBy: { id: 'asc' }, select: { publicId: true, title: true } });
      if (l) rows.push({ type: 'PRICE_NEEDED', role: SELLER, count: n('PRICE_NEEDED'), title: `${plural(n('PRICE_NEEDED'), 'listing')} ${n('PRICE_NEEDED') === 1 ? 'needs' : 'need'} a new price`, detail: `${l.title}: part of the lot is sold, so set a new whole-lot price`, deadline: null, target: { id: l.publicId } });
    }
    return rows;
  }

  async buyer(organisationId: number, siteIds: number[] | null): Promise<AttentionRow[]> {
    const mine = { buyerOrganisationId: organisationId, ...(siteIds ? { buyerSiteId: { in: siteIds } } : {}) };
    const rows: AttentionRow[] = [];

    const recalled = { ...mine, acknowledgedAt: null } satisfies Prisma.SellMoreRecallRecipientWhereInput;
    const recalls = await this.prisma.sellMoreRecallRecipient.findMany({ where: recalled, distinct: ['recallId'], orderBy: { id: 'desc' }, include: { recall: { select: { publicId: true, productName: true, batchNumber: true } } } });
    if (recalls.length) {
      const r = recalls[0].recall;
      rows.push({ type: 'RECALL', role: BUYER, count: recalls.length, title: `${plural(recalls.length, 'recall')} to act on`, detail: `Stop using ${r.productName}, batch ${r.batchNumber}`, deadline: null, target: { id: r.publicId } });
    }

    const offers = { ...mine, status: SellMoreOfferStatus.OPEN, turn: BUYER } satisfies Prisma.SellMoreOfferWhereInput;
    const offerCount = await this.prisma.sellMoreOffer.count({ where: offers });
    const o = offerCount ? await this.prisma.sellMoreOffer.findFirst({ where: offers, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }], include: { listing: { include: { site: { select: { address: true, state: true } } } } } }) : null;
    if (o) {
      // The seller's name may be hidden (R-SM-MKT-04).
      const seller = partyName(party(await this.parties.one(o.sellerOrganisationId), o.listing.site, { hidden: o.listing.hideSellerName, description: o.listing.hiddenDescription }));
      rows.push({ type: 'OFFERS', role: BUYER, count: offerCount, title: `${plural(offerCount, 'counter-offer')} to answer`, detail: `${seller} countered. Expires in ${this.left(o.expiresAt)}`, deadline: this.deadline(o.expiresAt), target: { id: o.publicId } });
    }

    const delivered = { ...mine, status: SellMoreOrderStatus.DELIVERED } satisfies Prisma.SellMoreOrderWhereInput;
    const deliveredCount = await this.prisma.sellMoreOrder.count({ where: delivered });
    const d = deliveredCount ? await this.prisma.sellMoreOrder.findFirst({ where: delivered, orderBy: [{ autoConfirmAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }] }) : null;
    if (d) {
      const auto = d.autoConfirmAt && !d.autoConfirmStoppedAt ? d.autoConfirmAt : null;
      const seller = partyName(sellerPartyOf(d, await this.parties.one(d.sellerOrganisationId), null));
      rows.push({ type: 'DELIVERIES_TO_CONFIRM', role: BUYER, count: deliveredCount, title: `${deliveredCount} ${deliveredCount === 1 ? 'delivery' : 'deliveries'} to confirm`, detail: `${d.title} from ${seller}. ${auto ? `Confirms automatically on ${this.day(auto, d.buyerTimezone)}` : 'Tell the seller what arrived'}`, deadline: this.deadline(auto), target: { id: d.publicId } });
    }
    return rows;
  }
}

/** Recalls and unpaid fees first, then whatever runs out soonest. */
export function byUrgency(rows: AttentionRow[]): AttentionRow[] {
  const rank = (r: AttentionRow) => (r.type === 'RECALL' ? 0 : r.type === 'FEES_UNPAID' ? 1 : 2);
  return [...rows].sort((a, b) => rank(a) - rank(b) || (a.deadline?.secondsLeft ?? Infinity) - (b.deadline?.secondsLeft ?? Infinity) || 0);
}
