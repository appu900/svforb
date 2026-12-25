import { Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleKey, OutcomePathway, Prisma, SellMoreDisposal, SellMoreDocumentPurpose, SellMoreFormatKey, SellMoreListingStatus, SellMoreOrder, SellMoreOrderStatus, SellMoreSide, SellMoreVerificationStatus, Pathway } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { localDateAt } from '../../connections/connection.schedule';
import { OutcomeService } from '../../marketplace-core/outcomes/outcome.service';
import { SaversClock } from '../../savers/savers-clock';
import { StockService } from '../../savers/stock/stock.service';
import { SellMoreBusinessHooks } from '../access/business-hooks';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { BuyDto, OptionalReasonDto, VersionDto } from '../buying/buying.dto';
import { HOUR_MS, SellMoreBuyingRules } from '../buying/buying-rules.service';
import { ListingRow, lockListing, lockOrder, lockStock } from '../common/locks';
import { quantity, unitsPer, weightKg } from '../common/packaging';
import { pageOf, paged } from '../common/paging';
import { SellMoreRequest } from '../common/sell-more-request';
import { After, SellMoreTx, Tx } from '../common/sell-more-tx';
import { cleanText } from '../common/text-guard';
import { dateOnly, dayMonth, money } from '../common/views';
import { SellMoreDocumentsService } from '../documents/documents.service';
import { MINUTE_MS, SellMoreJobRegistry } from '../jobs/job-registry';
import { SellMoreListingLifecycle } from '../listings/listing-lifecycle.service';
import { LISTING_SOURCE } from '../listings/listings.service';
import { SellMoreParties } from '../market/party.service';
import { NoticeData, SellMoreNoticeType } from '../notices/notice-copy';
import { SellMoreNotices } from '../notices/notice.service';
import { sellMoreError } from '../sell-more.errors';
import { SellMoreSettingsService } from '../settings/sell-more-settings.service';
import { businessDayNumber } from './business-days';
import { Move, SellMoreOrderLifecycle } from './order-lifecycle.service';
import { ACTIVE_ORDERS, CLOSED_ORDERS, acceptedValue, orderActions } from './order-machine';
import { Contact, ORDER_INCLUDE, OrderRow, orderView } from './order-view';
import { ConfirmOrderDto, DispatchDto, InvoiceDto, OrdersQueryDto, ReceiveDto, ReceivePreviewDto, RejectDto, ReturnsDto } from './orders.dto';

const S = SellMoreOrderStatus;
const DAY_MS = 86_400_000;
const REASON_TEXT = { SHORT: 'fewer arrived than ordered', DAMAGED: 'damaged', QUALITY: 'quality', WRONG_PRODUCT: 'wrong product' } as const;

/** Where food that didn't come back went, for the food record (R-SM-LEFT-06). */
export const DISPOSAL_PATHWAY: Record<SellMoreDisposal, OutcomePathway> = {
  ANIMAL_FEED: OutcomePathway.DISCARDED,
  COMPOST: OutcomePathway.DISCARDED,
  LANDFILL: OutcomePathway.DISCARDED,
  OTHER: OutcomePathway.OTHER_UNCONFIRMED,
};

type Locks = 'ORDER' | 'STOCK';

/** Buy Now and orders for both sides: M10, M12, M14, M15 (SPEC §7, §8; CONTRACT B.5, B.6). */
@Injectable()
export class SellMoreOrdersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly rules: SellMoreBuyingRules,
    private readonly lifecycle: SellMoreOrderLifecycle,
    private readonly listings: SellMoreListingLifecycle,
    private readonly settings: SellMoreSettingsService,
    private readonly parties: SellMoreParties,
    private readonly documents: SellMoreDocumentsService,
    private readonly notices: SellMoreNotices,
    private readonly stock: StockService,
    private readonly outcomes: OutcomeService,
    private readonly hooks: SellMoreBusinessHooks,
    private readonly jobs: SellMoreJobRegistry,
    private readonly tx: SellMoreTx,
    private readonly clock: SaversClock,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: 'orders.timers', everyMs: MINUTE_MS, run: () => this.sweep() });
    this.jobs.register({ name: 'orders.reminders', everyMs: 15 * MINUTE_MS, run: () => this.remind() });
    this.listings.registerClosedHandler({
      onListingClosed: async (tx, after, l, reason) => {
        const rows = await tx.sellMoreOrder.findMany({ where: { listingId: l.id, status: S.REQUESTED }, select: { id: true }, orderBy: { id: 'asc' } });
        for (const { id } of rows) {
          const o = await lockOrder(tx, id);
          if (o.status !== S.REQUESTED) continue;
          if (reason === 'END_DATE') await this.expire(tx, after, o);
          else await this.declined(tx, after, o, { side: SellMoreSide.SELLER, userId: null, reason: reason === 'SELLER' ? 'The seller ended the listing.' : 'This stock is no longer available.' });
        }
      },
    });
    this.hooks.register({
      // R-SM-VER-06: a suspended buyer's open requests are withdrawn.
      onBlocked: async (tx, after, e) => {
        if (e.reason !== 'SUSPENDED') return;
        const rows = await tx.sellMoreOrder.findMany({ where: { buyerOrganisationId: e.organisationId, status: S.REQUESTED }, select: { id: true, listingId: true }, orderBy: [{ listingId: 'asc' }, { id: 'asc' }] });
        for (const r of rows) {
          await lockListing(tx, r.listingId);
          const o = await lockOrder(tx, r.id);
          if (o.status === S.REQUESTED) await this.cancelled(tx, after, o, { side: SellMoreSide.BUYER, userId: null, reason: 'The buyer can’t buy at the moment.' });
        }
      },
      onUnblocked: () => Promise.resolve(),
    });
  }

  // ─── Buy Now (R-SM-BUY-01/02) ────────────────────────────────────────────

  async buy(caller: SellMoreCaller, listingPublicId: string, dto: BuyDto, req: SellMoreRequest) {
    const { id } = await this.rules.find(caller, listingPublicId);
    const orderId = await this.tx.once(req, caller.organisationId, 'order.buy', { listingPublicId, ...dto }, async (tx, after) => {
      const { listing, shopper, quote, quantity: n } = await this.rules.prepare(tx, caller, id, dto);
      if (!listing.buyersCan.includes('BUY_NOW')) throw sellMoreError('NOT_AVAILABLE', 'The seller only takes offers for this stock.');
      this.rules.assertNoProblem(quote.problems);
      if (quote.goodsMinor !== dto.expectedGoodsMinor) {
        throw sellMoreError('PRICE_CHANGED', null, { goodsMinor: quote.goodsMinor, unitPriceMinor: quote.goodsMinor / n, currency: listing.currency });
      }
      await this.rules.assertBelowLimit(tx, shopper);
      const hold = await this.listings.hold(tx, after, listing, quote.units);
      const order = await this.lifecycle.create(tx, after, {
        listing,
        market: shopper.market,
        buyerOrganisationId: caller.organisationId,
        buyerUserId: caller.userId,
        buyerSite: shopper.site,
        format: dto.format,
        quantity: n,
        units: quote.units,
        unitPriceMinor: quote.goodsMinor / n,
        deliveryMethod: dto.deliveryMethod,
        freightPaidBy: listing.freightPaidBy ?? 'AGREE_PER_ORDER',
        resaleLimits: listing.resaleLimits,
        resaleAcceptedAt: listing.resaleLimits.length ? this.clock.now() : null,
        note: cleanText(dto.note),
        holdId: hold.id,
        offerId: null,
        expiresAt: this.rules.deadline(shopper, listing.endsAt),
      });
      await this.requested(tx, order, false);
      return order.publicId;
    });
    return this.get(caller, orderId);
  }

  // ─── Reading ─────────────────────────────────────────────────────────────

  async list(caller: SellMoreCaller, q: OrdersQueryDto) {
    this.access.requireView(caller, q.role);
    const siteId = await this.access.siteFilter(caller, q.siteId);
    const seller = q.role === SellMoreSide.SELLER;
    const base: Prisma.SellMoreOrderWhereInput = {
      ...(seller
        ? { sellerOrganisationId: caller.organisationId, ...(siteId !== undefined ? { sellerSiteId: siteId } : {}) }
        : { buyerOrganisationId: caller.organisationId, ...(siteId !== undefined ? { buyerSiteId: siteId } : {}) }),
      ...(q.listingId ? { listing: { publicId: q.listingId } } : {}),
    };
    const active = (q.tab ?? 'ACTIVE') === 'ACTIVE';
    const p = pageOf(q);
    const [counts, rows] = await Promise.all([
      Promise.all([this.prisma.sellMoreOrder.count({ where: { ...base, status: { in: ACTIVE_ORDERS } } }), this.prisma.sellMoreOrder.count({ where: { ...base, status: { in: CLOSED_ORDERS } } })]),
      this.prisma.sellMoreOrder.findMany({
        where: { ...base, status: { in: active ? ACTIVE_ORDERS : CLOSED_ORDERS } },
        include: ORDER_INCLUDE,
        orderBy: active ? [{ createdAt: 'desc' }, { id: 'desc' }] : [{ closedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
        skip: p.skip,
        take: p.take,
      }),
    ]);
    return { ...paged(await this.views(caller, q.role, rows), active ? counts[0] : counts[1], p), counts: { active: counts[0], completed: counts[1] } };
  }

  async get(caller: SellMoreCaller, publicId: string) {
    const { o, side } = await this.find(caller, publicId, false);
    const row = await this.prisma.sellMoreOrder.findUniqueOrThrow({ where: { id: o.id }, include: ORDER_INCLUDE });
    const [contact, lotDocuments] = o.confirmedAt
      ? await Promise.all([
          this.contact(side === SellMoreSide.SELLER ? o.buyerOrganisationId : o.sellerOrganisationId),
          this.prisma.sellMoreDocument.findMany({ where: { lotId: o.lotId, status: 'READY' }, orderBy: { id: 'asc' }, select: { publicId: true, kind: true } }),
        ])
      : [null, []];
    return (await this.views(caller, side, [row], contact, lotDocuments))[0];
  }

  /** The caller's order and side. Someone who is not part of it, or without the permission or site, gets 404. */
  async find(caller: SellMoreCaller, publicId: string, act: boolean): Promise<{ o: SellMoreOrder; side: SellMoreSide }> {
    const o = await this.prisma.sellMoreOrder.findUnique({ where: { publicId } });
    const side = o?.sellerOrganisationId === caller.organisationId ? SellMoreSide.SELLER : o?.buyerOrganisationId === caller.organisationId ? SellMoreSide.BUYER : null;
    if (!o || !side || !this.access.inReach(caller, side === SellMoreSide.SELLER ? o.sellerSiteId : o.buyerSiteId)) throw sellMoreError('NOT_FOUND');
    if (act) this.access.requirePerson(caller, side);
    else this.access.requireView(caller, side);
    return { o, side };
  }

  // ─── Seller ──────────────────────────────────────────────────────────────

  async confirm(caller: SellMoreCaller, publicId: string, dto: ConfirmOrderDto, req: SellMoreRequest) {
    return this.act(caller, publicId, SellMoreSide.SELLER, 'CONFIRM', 'ORDER', dto, req, async (tx, after, o) => {
      await this.access.requireSeller(o.sellerOrganisationId, tx);
      const buyer = await tx.organisationVerification.findUnique({ where: { organisationId: o.buyerOrganisationId }, select: { sellMoreStatus: true } });
      if (buyer?.sellMoreStatus === SellMoreVerificationStatus.SUSPENDED) throw sellMoreError('NOT_AVAILABLE', 'Saveful has paused this buyer, so the order can’t be confirmed. Decline it to put the stock back on sale.');
      const agreedFor = dto.agreedFor ? this.agreedDay(dto.agreedFor, o.sellerTimezone) : null;
      if ((dto.agreedFrom || dto.agreedTo) && !(agreedFor && dto.agreedFrom && dto.agreedTo && dto.agreedFrom < dto.agreedTo)) throw sellMoreError('INVALID_DATES', 'Check the day and times.');
      const row = await this.lifecycle.move(tx, after, o, S.CONFIRMED, {
        side: SellMoreSide.SELLER,
        userId: caller.userId,
        patch: { confirmedAt: this.clock.now(), agreedFor, agreedFrom: dto.agreedFrom ?? null, agreedTo: dto.agreedTo ?? null },
      });
      await this.listings.commit(tx, after, o.listingId, o.holdId, caller.userId);
      const n = await this.lifecycle.names(tx, row);
      await this.tell(tx, row, 'SELL_MORE_ORDER_CONFIRMED', SellMoreSide.BUYER, { ...this.data(row, n.seller) });
    });
  }

  async decline(caller: SellMoreCaller, publicId: string, dto: OptionalReasonDto, req: SellMoreRequest) {
    return this.act(caller, publicId, SellMoreSide.SELLER, 'DECLINE', 'ORDER', dto, req, async (tx, after, o, l) => {
      const reason = await this.rules.sellerText(tx, { organisationId: l.organisationId, siteId: l.siteId, hideSellerName: o.sellerNameHidden }, dto.reason);
      await this.declined(tx, after, o, { side: SellMoreSide.SELLER, userId: caller.userId, reason });
    });
  }

  /** R-SM-ORD-04: added or replaced until the order is final. */
  async invoice(caller: SellMoreCaller, publicId: string, dto: InvoiceDto) {
    const { o: found } = await this.sideOnly(caller, publicId, SellMoreSide.SELLER);
    await this.tx.run(async (tx, after) => {
      const o = await lockOrder(tx, found.id);
      this.assertCan(o, SellMoreSide.SELLER, 'INVOICE', dto.version);
      const old = o.invoiceDocumentId ? await tx.sellMoreDocument.findUnique({ where: { id: o.invoiceDocumentId } }) : null;
      let documentId = old?.id ?? null;
      if (old?.publicId !== dto.documentId) {
        const [doc] = await this.documents.unused(tx, caller, SellMoreDocumentPurpose.INVOICE, [dto.documentId]);
        documentId = doc.id;
        await tx.sellMoreDocument.update({ where: { id: doc.id }, data: { orderId: o.id } });
        // Off the order; the clean-up job deletes the file.
        if (old) await tx.sellMoreDocument.update({ where: { id: old.id }, data: { orderId: null } });
      }
      const patch = { invoiceNumber: dto.number, invoiceTerms: dto.terms, invoiceDocumentId: documentId, invoicedAt: o.invoicedAt ?? this.clock.now() };
      const m = { side: SellMoreSide.SELLER, userId: caller.userId, patch, data: { number: dto.number } };
      const row = o.status === S.CONFIRMED ? await this.lifecycle.move(tx, after, o, S.INVOICED, m) : await this.lifecycle.note(tx, after, o, 'INVOICE', m);
      const n = await this.lifecycle.names(tx, row);
      await this.tell(tx, row, 'SELL_MORE_INVOICE_ADDED', SellMoreSide.BUYER, this.data(row, n.seller), `v${row.version}`);
    });
    return this.get(caller, publicId);
  }

  async collected(caller: SellMoreCaller, publicId: string, dto: VersionDto, req: SellMoreRequest) {
    return this.act(caller, publicId, SellMoreSide.SELLER, 'COLLECTED', 'ORDER', dto, req, (tx, after, o) => this.markDelivered(tx, after, o, caller.userId, 'COLLECTED'));
  }

  async dispatched(caller: SellMoreCaller, publicId: string, dto: DispatchDto, req: SellMoreRequest) {
    return this.act(caller, publicId, SellMoreSide.SELLER, 'DISPATCHED', 'ORDER', dto, req, async (tx, after, o) => {
      const row = await this.lifecycle.move(tx, after, o, S.DISPATCHED, { side: SellMoreSide.SELLER, userId: caller.userId, patch: { dispatchedAt: this.clock.now(), carrier: dto.carrier || null, tracking: dto.tracking || null } });
      const n = await this.lifecycle.names(tx, row);
      await this.tell(tx, row, 'SELL_MORE_DISPATCHED', SellMoreSide.BUYER, this.data(row, n.seller));
    });
  }

  async delivered(caller: SellMoreCaller, publicId: string, dto: VersionDto, req: SellMoreRequest) {
    return this.act(caller, publicId, SellMoreSide.SELLER, 'DELIVERED', 'ORDER', dto, req, (tx, after, o) => this.markDelivered(tx, after, o, caller.userId, 'DELIVERED'));
  }

  /** R-SM-ORD-13: what came back returns to the lot; the rest is recorded once. */
  async returns(caller: SellMoreCaller, publicId: string, dto: ReturnsDto, req: SellMoreRequest) {
    return this.act(caller, publicId, SellMoreSide.SELLER, 'RETURNS', 'STOCK', dto, req, async (tx, after, o, l) => {
      const gone = dto.notReturned.reduce((sum, r) => sum + r.units, 0);
      const total = o.notAcceptedUnits ?? 0;
      if (dto.returnedUnits + gone !== total) throw sellMoreError('INVALID_QUANTITY', `Tell us about all ${quantity(total, o).label} that weren’t accepted.`, { units: total });
      const now = this.clock.now();
      await this.lifecycle.note(tx, after, o, 'RETURNS', {
        side: SellMoreSide.SELLER,
        userId: caller.userId,
        data: { returnedUnits: dto.returnedUnits, notReturned: gone },
        patch: { returnedUnits: dto.returnedUnits, notReturned: dto.notReturned.map((r) => ({ units: r.units, reason: r.reason })), returnsRecordedAt: now },
      });
      // What is gone leaves the balance first, so the rest below can't be promised twice.
      await this.stock.adjustIfTracked(l.productId, l.siteId, -gone, { type: 'SELL_MORE_RETURN', id: o.publicId }, caller.userId, tx);
      // Back on an ended listing it is leftover stock (M16); otherwise it is free again on the lot (never on sale by itself).
      const ended = l.status === SellMoreListingStatus.ENDED;
      await tx.stockLot.update({
        where: { id: o.lotId },
        data: { pendingReturnUnits: { decrement: total }, movedOutUnits: { increment: gone }, ...(ended ? { listedUnits: { increment: dto.returnedUnits } } : {}), version: { increment: 1 } },
      });
      if (ended && dto.returnedUnits > 0) {
        await tx.sellMoreListing.update({ where: { id: l.id }, data: { withdrawnUnits: { decrement: dto.returnedUnits } } });
        const free = l.product.archivedAt ? 0 : await this.stock.freeIfTracked(l.productId, l.siteId, tx);
        const units = free === null ? dto.returnedUnits : Math.min(free, dto.returnedUnits);
        if (units > 0) await this.stock.allocate({ productId: l.productId, siteId: l.siteId, pathway: Pathway.SELL_MORE, units, source: { type: LISTING_SOURCE, id: l.publicId }, actorUserId: caller.userId }, tx);
      }
      for (const [i, r] of dto.notReturned.entries()) {
        await this.outcomes.record(tx, {
          module: ModuleKey.SELL_MORE,
          pathway: DISPOSAL_PATHWAY[r.reason],
          siteId: o.sellerSiteId,
          organisationId: o.sellerOrganisationId,
          source: { type: 'SELL_MORE_RETURN', id: `${o.publicId}:${i}` },
          listingId: null,
          units: r.units,
          weightKg: weightKg(r.units, o.netWeightKg),
          occurredAt: now,
        });
      }
    });
  }

  // ─── Buyer ───────────────────────────────────────────────────────────────

  async receivePreview(caller: SellMoreCaller, publicId: string, dto: ReceivePreviewDto) {
    const { o, side } = await this.find(caller, publicId, false);
    if (side !== SellMoreSide.BUYER) throw sellMoreError('NOT_FOUND');
    const units = this.acceptedUnits(o, dto.format, dto.acceptedQuantity);
    const acceptedMinor = acceptedValue(o.goodsMinor, units, o.units);
    const refused = quantity(o.units - units, o);
    const per = unitsPer(dto.format, o) ?? 1;
    const each = acceptedValue(o.goodsMinor, per, o.units);
    return {
      acceptedUnits: units,
      acceptedMinor,
      notAcceptedUnits: o.units - units,
      notAcceptedLabel: units === o.units ? '' : refused.label,
      // "90 × $9.00 = $810.00" only when it is exactly right; an agreed whole-lot price doesn't always divide.
      text: each * dto.acceptedQuantity === acceptedMinor ? `${dto.acceptedQuantity.toLocaleString('en-AU')} × ${cents(each, o.currency)} = ${cents(acceptedMinor, o.currency)}` : cents(acceptedMinor, o.currency),
      currency: o.currency,
    };
  }

  /** M15 (R-SM-ORD-08). */
  async receive(caller: SellMoreCaller, publicId: string, dto: ReceiveDto, req: SellMoreRequest) {
    return this.act(caller, publicId, SellMoreSide.BUYER, 'RECEIVE', 'STOCK', dto, req, async (tx, after, o) => {
      const units = this.acceptedUnits(o, dto.format, dto.acceptedQuantity);
      if (units < o.units && !dto.reason) throw sellMoreError('REASON_REQUIRED', 'Tell the seller what was wrong with the rest.');
      await this.settle(tx, after, caller, o, units, dto);
    });
  }

  async reject(caller: SellMoreCaller, publicId: string, dto: RejectDto, req: SellMoreRequest) {
    return this.act(caller, publicId, SellMoreSide.BUYER, 'REJECT', 'STOCK', dto, req, async (tx, after, o) => {
      if (!dto.reason) throw sellMoreError('REASON_REQUIRED', 'Tell the seller why you reject the delivery.');
      await this.settle(tx, after, caller, o, 0, dto);
    });
  }

  /** R-SM-ORD-07: the buyer before an answer; either side until dispatch or collection. */
  async cancel(caller: SellMoreCaller, publicId: string, dto: OptionalReasonDto, req: SellMoreRequest) {
    const { side } = await this.find(caller, publicId, true);
    return this.act(caller, publicId, side, 'CANCEL', 'ORDER', dto, req, async (tx, after, o) => {
      const reason = cleanText(dto.reason, { allowContact: o.confirmedAt !== null });
      if (o.status !== S.REQUESTED && (reason ?? '').length < 3) throw sellMoreError('REASON_REQUIRED', 'Tell the other business why you are cancelling.');
      await this.cancelled(tx, after, o, { side, userId: caller.userId, reason });
    });
  }

  // ─── Timers (R-SM-BUY-01, R-SM-ORD-06, R-SM-ORD-11) ──────────────────────

  async sweep(): Promise<void> {
    const now = this.clock.now();
    const expired = await this.prisma.sellMoreOrder.findMany({ where: { status: S.REQUESTED, expiresAt: { lte: now } }, select: { id: true, listingId: true }, orderBy: { id: 'asc' }, take: 500 });
    await this.jobs.each('Sell More request expiry', expired, (r) =>
      this.tx.run(async (tx, after) => {
        await lockListing(tx, r.listingId);
        const o = await lockOrder(tx, r.id);
        if (o.status === S.REQUESTED && o.expiresAt && o.expiresAt <= now) await this.expire(tx, after, o);
      }),
    );
    const silent = await this.prisma.sellMoreOrder.findMany({ where: { status: S.DELIVERED, autoConfirmAt: { lte: now }, autoConfirmStoppedAt: null }, select: { id: true, listingId: true }, orderBy: { id: 'asc' }, take: 500 });
    await this.jobs.each('Sell More automatic confirmation', silent, (r) =>
      this.tx.run(async (tx, after) => {
        await lockStock(tx, this.stock, r.listingId);
        const o = await lockOrder(tx, r.id);
        if (o.status !== S.DELIVERED || o.autoConfirmStoppedAt || !o.autoConfirmAt || o.autoConfirmAt > now) return;
        const row = await this.lifecycle.complete(tx, after, o, { acceptedUnits: o.units, reason: null, details: null, userId: null, automatic: true });
        await this.completed(tx, row, true);
      }),
    );
  }

  async remind(): Promise<void> {
    const now = this.clock.now();
    // Less than 4 hours left to answer; a request made with less than 5 hours to go has just been announced.
    const soon = await this.prisma.sellMoreOrder.findMany({ where: { status: S.REQUESTED, expiresAt: { gt: now, lte: new Date(now.getTime() + 4 * HOUR_MS) }, NOT: { remindersSent: { has: 'answer' } } }, take: 500 });
    await this.jobs.each('Sell More answer reminder', soon, (o) => this.once(o, 'answer', async (tx, row) => {
      if (row.expiresAt && row.expiresAt.getTime() - row.createdAt.getTime() >= 5 * HOUR_MS) await this.requested(tx, row, true);
    }));

    const waiting = await this.prisma.sellMoreOrder.findMany({ where: { status: S.DELIVERED, autoConfirmStoppedAt: null, deliveredAt: { not: null } }, include: { listing: { select: { marketCode: true } } }, orderBy: { id: 'asc' }, take: 5000 });
    await this.jobs.each('Sell More delivery reminder', waiting, async (o) => {
      if (!o.deliveredAt || !o.autoConfirmAt || localHour(now, o.buyerTimezone) < 9) return;
      const { settings } = await this.settings.market(o.listing.marketCode, now);
      const n = businessDayNumber(o.deliveredAt, now, o.buyerTimezone, settings.holidays);
      const step = `confirm:${n}`;
      if (n === null || ![1, 3, settings.confirmBusinessDays].includes(n) || o.remindersSent.includes(step)) return;
      await this.once(o, step, async (tx, row) => {
        if (row.status !== S.DELIVERED) return;
        const names = await this.lifecycle.names(tx, row);
        await this.tell(tx, row, 'SELL_MORE_CONFIRM_REMINDER', SellMoreSide.BUYER, { ...this.data(row, names.seller), confirmBy: this.confirmBy(row) }, step);
      });
    });

    // A week past the agreed day (or the confirmation, when no day was agreed) and nothing happened.
    const week = new Date(now.getTime() - 7 * DAY_MS);
    const stuck = await this.prisma.sellMoreOrder.findMany({
      where: { status: { in: [S.CONFIRMED, S.INVOICED, S.DISPATCHED] }, NOT: { remindersSent: { has: 'overdue' } }, OR: [{ agreedFor: { lte: week } }, { agreedFor: null, confirmedAt: { lte: week } }] },
      take: 500,
    });
    await this.jobs.each('Sell More overdue reminder', stuck, (o) => this.once(o, 'overdue', async (tx, row) => {
      const names = await this.lifecycle.names(tx, row);
      await this.tell(tx, row, 'SELL_MORE_DELIVERY_OVERDUE', SellMoreSide.SELLER, { ...this.data(row, names.buyer), role: 'SELLER' }, 'seller');
      await this.tell(tx, row, 'SELL_MORE_DELIVERY_OVERDUE', SellMoreSide.BUYER, { ...this.data(row, names.seller), role: 'BUYER' }, 'buyer');
    }));
  }

  // ─── Shared steps ────────────────────────────────────────────────────────

  async cancelled(tx: Tx, after: After, o: SellMoreOrder, m: Move & { reason: string | null }): Promise<SellMoreOrder> {
    const row = await this.lifecycle.close(tx, after, o, S.CANCELLED, m);
    const names = await this.lifecycle.names(tx, row);
    const reason = m.reason ?? 'No reason was given.';
    // To the side that didn't do it; Saveful or a recall tells the buyer.
    if (m.side === SellMoreSide.BUYER) await this.tell(tx, row, 'SELL_MORE_ORDER_CANCELLED', SellMoreSide.SELLER, { ...this.data(row, names.buyer), role: 'SELLER', reason });
    else await this.tell(tx, row, 'SELL_MORE_ORDER_CANCELLED', SellMoreSide.BUYER, { ...this.data(row, names.seller), role: 'BUYER', reason });
    return row;
  }

  async declined(tx: Tx, after: After, o: SellMoreOrder, m: Move & { reason: string | null }): Promise<void> {
    const row = await this.lifecycle.close(tx, after, o, S.DECLINED, m);
    const names = await this.lifecycle.names(tx, row);
    await this.tell(tx, row, 'SELL_MORE_ORDER_DECLINED', SellMoreSide.BUYER, this.data(row, names.seller));
  }

  private async expire(tx: Tx, after: After, o: SellMoreOrder): Promise<void> {
    const row = await this.lifecycle.close(tx, after, o, S.EXPIRED, { side: null, userId: null, reason: 'The seller didn’t answer in time.' });
    const names = await this.lifecycle.names(tx, row);
    await this.tell(tx, row, 'SELL_MORE_ORDER_EXPIRED', SellMoreSide.BUYER, { ...this.data(row, names.seller), role: 'BUYER' }, 'buyer');
    await this.tell(tx, row, 'SELL_MORE_ORDER_EXPIRED', SellMoreSide.SELLER, { ...this.data(row, names.buyer), role: 'SELLER' }, 'seller');
  }

  private async markDelivered(tx: Tx, after: After, o: SellMoreOrder, userId: number, type: string): Promise<void> {
    const row = await this.lifecycle.delivered(tx, after, o, { side: SellMoreSide.SELLER, userId, type });
    const names = await this.lifecycle.names(tx, row);
    await this.tell(tx, row, 'SELL_MORE_DELIVERED', SellMoreSide.BUYER, { ...this.data(row, names.seller), confirmBy: this.confirmBy(row) });
  }

  private async settle(tx: Tx, after: After, caller: SellMoreCaller, o: SellMoreOrder, acceptedUnits: number, dto: Pick<ReceiveDto, 'reason' | 'details' | 'photoIds'>): Promise<void> {
    const all = acceptedUnits === o.units;
    const photos = all ? [] : await this.documents.unused(tx, caller, SellMoreDocumentPurpose.DELIVERY_PHOTO, dto.photoIds ?? []);
    if (photos.length) await tx.sellMoreDocument.updateMany({ where: { id: { in: photos.map((d) => d.id) } }, data: { orderId: o.id } });
    const row = await this.lifecycle.complete(tx, after, o, { acceptedUnits, reason: all ? null : (dto.reason ?? null), details: all ? null : cleanText(dto.details, { allowContact: true }), userId: caller.userId });
    await this.completed(tx, row, false);
  }

  private async completed(tx: Tx, o: SellMoreOrder, automatic: boolean): Promise<void> {
    const names = await this.lifecycle.names(tx, o);
    if (o.status === S.REJECTED) {
      await this.tell(tx, o, 'SELL_MORE_REJECTED_DELIVERY', SellMoreSide.SELLER, { ...this.data(o, names.buyer), reason: o.deliveryReason ? REASON_TEXT[o.deliveryReason] : 'not given' });
      return;
    }
    await this.tell(tx, o, 'SELL_MORE_ORDER_COMPLETED', SellMoreSide.SELLER, { ...this.data(o, names.buyer), part: (o.notAcceptedUnits ?? 0) > 0, automatic, accepted: quantity(o.acceptedUnits ?? 0, o).label });
  }

  private async requested(tx: Tx, o: SellMoreOrder, reminder: boolean): Promise<void> {
    const names = await this.lifecycle.names(tx, o);
    await this.tell(tx, o, 'SELL_MORE_ORDER_REQUESTED', SellMoreSide.SELLER, { ...this.data(o, names.buyer), quantity: quantity(o.units, o).label, amount: money(o.goodsMinor, o.currency), reminder }, reminder ? 'reminder' : '');
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  /** One action: idempotent, locked, with the same rule that offered the button. */
  private async act(
    caller: SellMoreCaller,
    publicId: string,
    side: SellMoreSide,
    action: string,
    locks: Locks,
    dto: VersionDto,
    req: SellMoreRequest,
    fn: (tx: Tx, after: After, o: SellMoreOrder, l: ListingRow) => Promise<unknown>,
  ) {
    const { o: found } = await this.sideOnly(caller, publicId, side);
    await this.tx.once(req, caller.organisationId, `order.${action}`, { publicId, ...dto }, async (tx, after) => {
      const l = locks === 'STOCK' ? await lockStock(tx, this.stock, found.listingId) : await lockListing(tx, found.listingId);
      const o = await lockOrder(tx, found.id);
      this.assertCan(o, side, action, dto.version);
      await fn(tx, after, o, l);
      return publicId;
    });
    return this.get(caller, publicId);
  }

  private async sideOnly(caller: SellMoreCaller, publicId: string, side: SellMoreSide) {
    const found = await this.find(caller, publicId, true);
    if (found.side !== side) throw sellMoreError('NOT_FOUND');
    return found;
  }

  private assertCan(o: SellMoreOrder, side: SellMoreSide, action: string, version: number): void {
    const now = this.clock.now();
    if (action === 'CONFIRM' || action === 'DECLINE') {
      if (o.status === S.EXPIRED || (o.status === S.REQUESTED && o.expiresAt && o.expiresAt <= now)) throw sellMoreError('EXPIRED');
    }
    if (o.version !== version) throw sellMoreError('VERSION_CONFLICT', null, { version: o.version, status: o.status });
    if (!orderActions({ ...o, recallOpen: false }, side, now).includes(action)) throw sellMoreError('WRONG_STATUS', null, { status: o.status });
  }

  private acceptedUnits(o: SellMoreOrder, format: SellMoreFormatKey, amount: number): number {
    const per = format === SellMoreFormatKey.WHOLE_LOT ? o.units : unitsPer(format, o);
    if (!per) throw sellMoreError('PACKAGING_REQUIRED');
    const units = amount * per;
    if (units > o.units) throw sellMoreError('INVALID_QUANTITY', `Only ${quantity(o.units, o).label} were ordered.`, { ordered: quantity(o.units, o) });
    return units;
  }

  /** `2026-12-16`, or a full time whose day is taken at the seller's site. */
  private agreedDay(value: string, timezone: string): Date {
    const instant = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
    if (Number.isNaN(instant.getTime())) throw sellMoreError('INVALID_DATES');
    const day = value.length === 10 ? instant : localDateAt(timezone, instant);
    if (value.length === 10 && dateOnly(day) !== value) throw sellMoreError('INVALID_DATES');
    const today = localDateAt(timezone, this.clock.now());
    if (day < today || day.getTime() > today.getTime() + 180 * DAY_MS) throw sellMoreError('INVALID_DATES', 'Choose a day from today.');
    return day;
  }

  private data(o: SellMoreOrder, other: string) {
    return { orderId: o.publicId, reference: o.reference, title: o.title, other };
  }

  /** The last day the buyer can answer: the automatic confirmation is at 00:00 after it. */
  private confirmBy(o: SellMoreOrder): string {
    return o.autoConfirmAt ? dayMonth(localDateAt(o.buyerTimezone, new Date(o.autoConfirmAt.getTime() - 1000))) : '';
  }

  async tell<T extends SellMoreNoticeType>(tx: Tx, o: SellMoreOrder, type: T, to: SellMoreSide, data: NoticeData<T>, key = ''): Promise<void> {
    const seller = to === SellMoreSide.SELLER;
    await this.notices.add<T>(tx, { type, organisationId: seller ? o.sellerOrganisationId : o.buyerOrganisationId, siteId: seller ? o.sellerSiteId : o.buyerSiteId, audience: to, dedupeKey: `${type}:${o.publicId}${key ? `:${key}` : ''}`, data });
  }

  /** Marks a reminder as sent and sends it in one transaction; a second worker finds it done. */
  private async once(o: { id: number }, step: string, fn: (tx: Tx, row: SellMoreOrder) => Promise<void>): Promise<void> {
    await this.tx.run(async (tx) => {
      const row = await lockOrder(tx, o.id);
      if (row.remindersSent.includes(step)) return;
      await tx.sellMoreOrder.update({ where: { id: o.id }, data: { remindersSent: { push: step } } });
      await fn(tx, row);
    });
  }

  private async contact(organisationId: number): Promise<Contact | null> {
    const p = await this.prisma.sellMoreProfile.findUnique({ where: { organisationId }, select: { contactName: true, contactPhone: true, contactEmail: true } });
    return p ? { name: p.contactName, phone: p.contactPhone, email: p.contactEmail } : null;
  }

  private async views(caller: SellMoreCaller, side: SellMoreSide, rows: OrderRow[], contact: Contact | null = null, lotDocuments: Parameters<typeof orderView>[1]['lotDocuments'] = []) {
    const now = this.clock.now();
    const seller = side === SellMoreSide.SELLER;
    const others = await this.parties.load(rows.map((o) => (seller ? o.buyerOrganisationId : o.sellerOrganisationId)));
    const invoicedMonthly = seller ? await this.settings.invoicedMonthly(caller.organisationId, now) : false;
    const days = new Map<string, number>();
    for (const code of new Set(rows.map((o) => o.listing.marketCode))) days.set(code, (await this.settings.market(code, now)).settings.confirmBusinessDays);
    const mayAct = seller ? caller.maySell : caller.mayBuy;
    return rows.map((o) => orderView(o, { side, mayAct, mayRecall: caller.mayRecall, other: others.get(seller ? o.buyerOrganisationId : o.sellerOrganisationId), contact, lotDocuments, now, confirmBusinessDays: days.get(o.listing.marketCode) ?? 5, invoicedMonthly }));
  }
}

const cents = (minor: number, currency: string) => new Intl.NumberFormat('en-AU', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(minor / 100);

function localHour(now: Date, timezone: string): number {
  return Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: timezone }).format(now));
}
