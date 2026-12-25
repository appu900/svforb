import { Injectable } from '@nestjs/common';
import { SellMoreOfferStatus, SellMoreSide, SellMoreThreadKind } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SaversClock } from '../../savers/savers-clock';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { SellMoreChargesService } from '../fees/charges.service';
import { SellMoreFeesService } from '../fees/fees.service';
import { addMonths, monthOf, monthStart } from '../fees/months';
import { SellMoreLotsService } from '../inventory/lots.service';
import { RUNNING } from '../listings/listing-lifecycle.service';
import { ACTIVE_ORDERS } from '../orders/order-machine';
import { SellMoreException } from '../sell-more.errors';
import { SellMoreAttention, byUrgency } from './attention.service';
import { SellMoreReportsQuery } from './reports.query';

/** "Dec 2026" */
const shortMonth = (month: string): string => new Intl.DateTimeFormat('en-AU', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

/** M01 Sell More home, and the "This month" block of M14. */
@Injectable()
export class SellMoreHomeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly attention: SellMoreAttention,
    private readonly lots: SellMoreLotsService,
    private readonly fees: SellMoreFeesService,
    private readonly charges: SellMoreChargesService,
    private readonly query: SellMoreReportsQuery,
    private readonly clock: SaversClock,
  ) {}

  /** Works for everyone who can open Sell More; each part only when the person may see it. */
  async home(caller: SellMoreCaller, siteId?: number) {
    const organisationId = caller.organisationId;
    const filter = await this.access.siteFilter(caller, siteId);
    const siteIds = filter === undefined ? null : typeof filter === 'number' ? [filter] : filter.in;
    const org = await this.prisma.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { name: true, brandName: true } });
    const site = siteId !== undefined ? await this.prisma.site.findUnique({ where: { id: siteId }, select: { name: true, organisationName: true } }) : null;
    const b = await this.access.business(organisationId);
    const sells = caller.viewOnly || caller.maySell;
    const buys = caller.viewOnly || caller.mayBuy;
    const headOffice = caller.isHeadOffice || caller.viewOnly;

    const sellerSite = siteIds ? { sellerSiteId: { in: siteIds } } : {};
    const buyerSite = siteIds ? { buyerSiteId: { in: siteIds } } : {};
    const open = SellMoreOfferStatus.OPEN;
    const [products, listingsLive, offers, questions, ordersInProgress, buyingOrders, buyingOffers] = await Promise.all([
      sells ? this.lots.productCount(caller, siteId) : 0,
      sells ? this.prisma.sellMoreListing.count({ where: { organisationId, ...(siteIds ? { siteId: { in: siteIds } } : {}), status: { in: RUNNING } } }) : 0,
      sells ? this.prisma.sellMoreOffer.count({ where: { sellerOrganisationId: organisationId, ...sellerSite, status: open } }) : 0,
      // Questions that wait for an answer
      sells ? this.prisma.sellMoreThread.count({ where: { sellerOrganisationId: organisationId, ...sellerSite, kind: SellMoreThreadKind.LISTING, lastMessageSide: SellMoreSide.BUYER } }) : 0,
      sells ? this.prisma.sellMoreOrder.count({ where: { sellerOrganisationId: organisationId, ...sellerSite, status: { in: ACTIVE_ORDERS } } }) : 0,
      buys ? this.prisma.sellMoreOrder.count({ where: { buyerOrganisationId: organisationId, ...buyerSite, status: { in: ACTIVE_ORDERS } } }) : 0,
      buys ? this.prisma.sellMoreOffer.count({ where: { buyerOrganisationId: organisationId, ...buyerSite, status: open } }) : 0,
    ]);
    return {
      organisationName: org.brandName?.trim() || org.name,
      siteName: site ? (site.name ?? site.organisationName) : null,
      attention: byUrgency([...(sells ? await this.attention.seller(organisationId, siteIds, headOffice) : []), ...(buys ? await this.attention.buyer(organisationId, siteIds) : [])]),
      counts: { products, listingsLive, offersOpen: offers + questions, ordersInProgress, purchasesActive: buyingOrders + buyingOffers },
      month: headOffice && b.profile?.sellerApprovedAt ? await this.month(organisationId) : null,
      actions: caller.maySell && this.access.sellBlocker(b) === null ? ['LIST_STOCK'] : [],
    };
  }

  /** The whole business, whatever site is chosen: the monthly fee is for the business. */
  private async month(organisationId: number) {
    const m = await this.fees.month(organisationId, undefined, false);
    const { timezone } = await this.charges.billing(organisationId, this.clock.now());
    const t = await this.query.totals({ sellerId: organisationId, siteIds: null, timezone, from: monthStart(m.month, timezone), to: monthStart(addMonths(m.month, 1), timezone) });
    return {
      label: shortMonth(m.month),
      salesMinor: m.salesMinor,
      foodSoldKg: t.foodKg,
      commissionMinor: m.commissionMinor,
      monthlyFeeMinor: m.monthlyFeeMinor,
      feeState: !m.started ? ('NOT_STARTED' as const) : m.covered ? ('COVERED' as const) : ('TOP_UP_DUE' as const),
      topUpMinor: m.topUpMinor,
      currency: m.currency,
    };
  }

  /** M14 "This month": what was accepted, what it weighed and what was saved (R-SM-RPT-05). */
  async purchases(caller: SellMoreCaller, siteId?: number) {
    const filter = await this.access.siteFilter(caller, siteId);
    const siteIds = filter === undefined ? null : typeof filter === 'number' ? [filter] : filter.in;
    const organisationId = caller.organisationId;
    const now = this.clock.now();
    // No market yet: nothing can have been bought, and the list itself still opens.
    const billing = await this.charges.billing(organisationId, now).catch((err: unknown) => {
      if (err instanceof SellMoreException) return null;
      throw err;
    });
    if (!billing) return null;
    const { timezone, market } = billing;
    const month = monthOf(now, timezone);
    const t = await this.query.totals({ buyerId: organisationId, siteIds, timezone, from: monthStart(month, timezone), to: monthStart(addMonths(month, 1), timezone) });
    return { label: shortMonth(month), spentMinor: t.salesMinor, foodBoughtKg: t.foodKg, savedMinor: t.savedMinor, currency: market.currency };
  }
}
