import { Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma, SellMoreOffer, SellMoreOfferStatus, SellMoreSide, SellMoreThreadKind } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SaversClock } from '../../savers/savers-clock';
import { SellMoreBusinessHooks } from '../access/business-hooks';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { AcceptDto, CounterDto, MakeOfferDto, OffersQueryDto, OptionalReasonDto, VersionDto } from '../buying/buying.dto';
import { HOUR_MS, SellMoreBuyingRules } from '../buying/buying-rules.service';
import { SellMoreLive } from '../common/live';
import { ListingRow, lockListing, lockOffer } from '../common/locks';
import { kgNumber, orderedQuantity, weightKg } from '../common/packaging';
import { pageOf, paged } from '../common/paging';
import { SellMoreRequest } from '../common/sell-more-request';
import { After, SellMoreTx, Tx } from '../common/sell-more-tx';
import { cleanText } from '../common/text-guard';
import { money } from '../common/views';
import { MINUTE_MS, SellMoreJobRegistry } from '../jobs/job-registry';
import { SellMoreListingLifecycle } from '../listings/listing-lifecycle.service';
import { BusinessInfo, SellMoreParties, party, partyName } from '../market/party.service';
import { SellMoreThreadsService } from '../messages/threads.service';
import { NoticeData } from '../notices/notice-copy';
import { SellMoreNotices } from '../notices/notice.service';
import { SellMoreOrderLifecycle } from '../orders/order-lifecycle.service';
import { SellMoreOrdersService } from '../orders/orders.service';
import { sellMoreError } from '../sell-more.errors';
import { SellMoreSettingsService } from '../settings/sell-more-settings.service';
import { OfferAction, OfferState, counterRange, offerActions, offerProblem } from './offer-rules';

const S = SellMoreOfferStatus;
const { SELLER, BUYER } = SellMoreSide;

const INCLUDE = {
  rounds: { orderBy: { id: 'asc' } },
  order: { select: { publicId: true } },
  buyerSite: { select: { address: true, state: true } },
  listing: { include: { site: { select: { address: true, state: true } }, threads: { where: { kind: SellMoreThreadKind.LISTING }, select: { publicId: true, buyerOrganisationId: true } } } },
} satisfies Prisma.SellMoreOfferInclude;
type OfferRow = Prisma.SellMoreOfferGetPayload<{ include: typeof INCLUDE }>;
type OfferNotice = 'SELL_MORE_OFFER_RECEIVED' | 'SELL_MORE_OFFER_COUNTERED' | 'SELL_MORE_OFFER_ACCEPTED' | 'SELL_MORE_OFFER_DECLINED' | 'SELL_MORE_OFFER_EXPIRED';

/** Offers and counter-offers: M09, M13, M14 (SPEC §7, CONTRACT B.5). Lock order: listing, then offer. */
@Injectable()
export class SellMoreOffersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly rules: SellMoreBuyingRules,
    private readonly listings: SellMoreListingLifecycle,
    private readonly orders: SellMoreOrderLifecycle,
    private readonly ordersApi: SellMoreOrdersService,
    private readonly threads: SellMoreThreadsService,
    private readonly settings: SellMoreSettingsService,
    private readonly parties: SellMoreParties,
    private readonly notices: SellMoreNotices,
    private readonly live: SellMoreLive,
    private readonly hooks: SellMoreBusinessHooks,
    private readonly jobs: SellMoreJobRegistry,
    private readonly tx: SellMoreTx,
    private readonly clock: SaversClock,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: 'offers.timers', everyMs: MINUTE_MS, run: () => this.sweep() });
    this.listings.registerClosedHandler({
      onListingClosed: async (tx, after, l, reason) => {
        for (const o of await this.open(tx, { listingId: l.id })) {
          if (reason === 'END_DATE') await this.expire(tx, after, l, o);
          else await this.close(tx, after, l, o, S.DECLINED, { userId: null, reason: reason === 'SELLER' ? 'The seller ended the listing.' : 'This stock is no longer available.', tell: BUYER });
        }
      },
    });
    this.hooks.register({
      // R-SM-VER-06: a suspended buyer's open offers are withdrawn.
      onBlocked: async (tx, after, e) => {
        if (e.reason !== 'SUSPENDED') return;
        const rows = await tx.sellMoreOffer.findMany({ where: { buyerOrganisationId: e.organisationId, status: S.OPEN }, select: { id: true, listingId: true }, orderBy: { listingId: 'asc' } });
        for (const r of rows) {
          const l = await lockListing(tx, r.listingId);
          const o = await lockOffer(tx, r.id);
          if (o.status === S.OPEN) await this.close(tx, after, l, o, S.WITHDRAWN, { userId: null, reason: 'The buyer can’t buy at the moment.', tell: SELLER });
        }
      },
      onUnblocked: () => Promise.resolve(),
    });
  }

  // ─── Reading ─────────────────────────────────────────────────────────────

  async list(caller: SellMoreCaller, q: OffersQueryDto) {
    this.access.requireView(caller, q.role);
    const siteId = await this.access.siteFilter(caller, q.siteId);
    const seller = q.role === SELLER;
    const base: Prisma.SellMoreOfferWhereInput = {
      ...(seller ? { sellerOrganisationId: caller.organisationId, ...(siteId !== undefined ? { sellerSiteId: siteId } : {}) } : { buyerOrganisationId: caller.organisationId, ...(siteId !== undefined ? { buyerSiteId: siteId } : {}) }),
      ...(q.listingId ? { listing: { publicId: q.listingId } } : {}),
    };
    const isOpen = (q.state ?? 'OPEN') === 'OPEN';
    const p = pageOf(q);
    const where = { ...base, status: isOpen ? S.OPEN : { not: S.OPEN } };
    const [open, closed, rows] = await Promise.all([
      this.prisma.sellMoreOffer.count({ where: { ...base, status: S.OPEN } }),
      this.prisma.sellMoreOffer.count({ where: { ...base, status: { not: S.OPEN } } }),
      this.prisma.sellMoreOffer.findMany({ where, include: INCLUDE, orderBy: isOpen ? [{ expiresAt: 'asc' }, { id: 'asc' }] : [{ closedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }], skip: p.skip, take: p.take }),
    ]);
    const names = await this.parties.load(rows.map((o) => (seller ? o.buyerOrganisationId : o.sellerOrganisationId)));
    return { ...paged(rows.map((o) => this.view(caller, o, q.role, names.get(seller ? o.buyerOrganisationId : o.sellerOrganisationId))), isOpen ? open : closed, p), counts: { open, closed } };
  }

  async get(caller: SellMoreCaller, publicId: string) {
    const { o, side } = await this.find(caller, publicId, false);
    return this.view(caller, o, side, await this.parties.one(side === SELLER ? o.buyerOrganisationId : o.sellerOrganisationId));
  }

  // ─── Buyer opens (M13) ───────────────────────────────────────────────────

  async make(caller: SellMoreCaller, listingPublicId: string, dto: MakeOfferDto, req: SellMoreRequest) {
    const { id } = await this.rules.find(caller, listingPublicId);
    const offerId = await this.tx.once(req, caller.organisationId, 'offer.make', { listingPublicId, ...dto }, async (tx, after) => {
      const { listing: l, shopper, quote, quantity } = await this.rules.prepare(tx, caller, id, dto, dto.priceMinor);
      if (!l.buyersCan.includes('OFFER')) throw sellMoreError('NOT_AVAILABLE', 'The seller doesn’t take offers for this stock.');
      const askingMinor = l.formats.find((f) => f.format === dto.format)?.priceMinor ?? 0;
      if (dto.priceMinor < 1) throw sellMoreError('INVALID_PRICE', 'Enter the price you want to offer.');
      if (quote.units > 0 && dto.priceMinor >= askingMinor) throw sellMoreError('INVALID_PRICE', 'Your offer needs to be below the asking price.', { askingMinor });
      const mine = await tx.sellMoreOffer.findFirst({ where: { listingId: l.id, buyerOrganisationId: caller.organisationId, status: S.OPEN }, select: { publicId: true } });
      if (mine) throw sellMoreError('OFFER_EXISTS', null, { offerId: mine.publicId });
      this.rules.assertNoProblem(quote.problems);
      await this.rules.assertBelowLimit(tx, shopper);
      const hold = await this.listings.hold(tx, after, l, quote.units);
      const o = await tx.sellMoreOffer.create({
        data: {
          listingId: l.id,
          sellerOrganisationId: l.organisationId,
          sellerSiteId: l.siteId,
          buyerOrganisationId: caller.organisationId,
          buyerSiteId: shopper.site.id,
          buyerUserId: caller.userId,
          holdId: hold.id,
          format: dto.format,
          quantity,
          units: quote.units,
          currency: l.currency,
          askingMinor,
          currentMinor: dto.priceMinor,
          turn: SELLER,
          maxRounds: shopper.market.settings.maxRounds,
          deliveryMethod: dto.deliveryMethod,
          freightPaidBy: l.freightPaidBy ?? 'AGREE_PER_ORDER',
          resaleLimits: l.resaleLimits,
          expiresAt: this.rules.deadline(shopper, l.endsAt),
          rounds: { create: { side: BUYER, round: 1, priceMinor: dto.priceMinor, totalMinor: quote.goodsMinor, note: cleanText(dto.note), actorUserId: caller.userId, createdAt: this.clock.now() } },
          createdAt: this.clock.now(),
        },
      });
      await this.threads.open(tx, { listingId: l.id, sellerOrganisationId: l.organisationId, sellerSiteId: l.siteId, buyerOrganisationId: caller.organisationId, buyerSiteId: shopper.site.id });
      await this.tell(tx, l, o, 'SELL_MORE_OFFER_RECEIVED', SELLER);
      this.changed(after, o);
      return o.publicId;
    });
    return this.get(caller, offerId);
  }

  // ─── Answers (M09, M14) ──────────────────────────────────────────────────

  async counter(caller: SellMoreCaller, publicId: string, dto: CounterDto, req: SellMoreRequest) {
    return this.act(caller, publicId, 'COUNTER', dto, req, async (tx, after, l, o, side, state) => {
      const range = counterRange(state);
      if (!range) throw sellMoreError('INVALID_PRICE', 'There is no price left between your last ones. You can accept or decline.');
      if (dto.priceMinor < range.from || dto.priceMinor > range.to) {
        throw sellMoreError('INVALID_PRICE', `Enter a price from ${money(range.from, o.currency)} to ${money(range.to, o.currency)}.`, { fromMinor: range.from, toMinor: range.to });
      }
      const seller = side === SELLER;
      const note = seller ? await this.rules.sellerText(tx, l, dto.note) : cleanText(dto.note);
      const { settings } = await this.settings.market(l.marketCode, this.clock.now(), tx);
      const row = await tx.sellMoreOffer.update({
        where: { id: o.id },
        data: {
          currentMinor: dto.priceMinor,
          turn: seller ? BUYER : SELLER,
          ...(seller ? { sellerRounds: { increment: 1 } } : { buyerRounds: { increment: 1 } }),
          // Each price restarts the time to answer.
          expiresAt: new Date(Math.min(this.clock.now().getTime() + settings.answerHours * HOUR_MS, l.endsAt?.getTime() ?? Infinity)),
          remindedAt: null,
          version: { increment: 1 },
          rounds: { create: { side, round: (seller ? o.sellerRounds : o.buyerRounds) + 1, priceMinor: dto.priceMinor, totalMinor: dto.priceMinor * o.quantity, note, actorUserId: caller.userId, createdAt: this.clock.now() } },
        },
      });
      await this.tell(tx, l, row, 'SELL_MORE_OFFER_COUNTERED', seller ? BUYER : SELLER, `v${row.version}`);
      this.changed(after, row);
    });
  }

  /** R-SM-BUY-06: the offer becomes a confirmed order; its stock is never freed in between. */
  async accept(caller: SellMoreCaller, publicId: string, dto: AcceptDto, req: SellMoreRequest) {
    await this.act(caller, publicId, 'ACCEPT', dto, req, async (tx, after, l, o, side) => {
      const total = o.currentMinor * o.quantity;
      if (total !== dto.expectedTotalMinor) throw sellMoreError('PRICE_CHANGED', null, { totalMinor: total, currency: o.currency });
      // Both must still be allowed to trade.
      await this.access.requireSeller(o.sellerOrganisationId, tx);
      await this.access.requireBuyer(o.buyerOrganisationId, tx);
      const market = await this.settings.market(l.marketCode, this.clock.now(), tx);
      const buyerSite = await tx.site.findUniqueOrThrow({ where: { id: o.buyerSiteId } });
      const row = await tx.sellMoreOffer.update({ where: { id: o.id }, data: { status: S.ACCEPTED, closedAt: this.clock.now(), version: { increment: 1 } } });
      await this.orders.create(tx, after, {
        listing: l,
        market,
        buyerOrganisationId: o.buyerOrganisationId,
        buyerUserId: o.buyerUserId,
        buyerSite,
        format: o.format,
        quantity: o.quantity,
        units: o.units,
        unitPriceMinor: o.currentMinor,
        deliveryMethod: o.deliveryMethod,
        freightPaidBy: o.freightPaidBy,
        resaleLimits: o.resaleLimits,
        resaleAcceptedAt: o.resaleLimits.length ? o.createdAt : null,
        note: null,
        holdId: o.holdId,
        offerId: o.id,
        expiresAt: null,
      });
      await this.listings.commit(tx, after, l.id, o.holdId, caller.userId);
      await this.tell(tx, l, row, 'SELL_MORE_OFFER_ACCEPTED', side === SELLER ? BUYER : SELLER);
      this.changed(after, row);
    });
    const { order } = await this.prisma.sellMoreOffer.findUniqueOrThrow({ where: { publicId }, select: { order: { select: { publicId: true } } } });
    if (!order) throw sellMoreError('WRONG_STATUS');
    return this.ordersApi.get(caller, order.publicId);
  }

  async decline(caller: SellMoreCaller, publicId: string, dto: OptionalReasonDto, req: SellMoreRequest) {
    return this.act(caller, publicId, 'DECLINE', dto, req, async (tx, after, l, o, side) => {
      const reason = side === SELLER ? await this.rules.sellerText(tx, l, dto.reason) : cleanText(dto.reason);
      await this.close(tx, after, l, o, S.DECLINED, { userId: caller.userId, reason, tell: side === SELLER ? BUYER : SELLER });
    });
  }

  async withdraw(caller: SellMoreCaller, publicId: string, dto: VersionDto, req: SellMoreRequest) {
    return this.act(caller, publicId, 'WITHDRAW', dto, req, (tx, after, l, o) => this.close(tx, after, l, o, S.WITHDRAWN, { userId: caller.userId, reason: null, tell: SELLER }));
  }

  // ─── Timers ──────────────────────────────────────────────────────────────

  async sweep(): Promise<void> {
    const now = this.clock.now();
    const due = await this.prisma.sellMoreOffer.findMany({ where: { status: S.OPEN, expiresAt: { lte: now } }, select: { id: true, listingId: true }, orderBy: { id: 'asc' }, take: 500 });
    await this.jobs.each('Sell More offer expiry', due, (r) =>
      this.tx.run(async (tx, after) => {
        const l = await lockListing(tx, r.listingId);
        const o = await lockOffer(tx, r.id);
        if (o.status === S.OPEN && o.expiresAt <= now) await this.expire(tx, after, l, o);
      }),
    );
    // Less than 4 hours left. Prices given with less than 5 hours to go have just been announced.
    const soon = await this.prisma.sellMoreOffer.findMany({ where: { status: S.OPEN, remindedAt: null, expiresAt: { gt: now, lte: new Date(now.getTime() + 4 * HOUR_MS) } }, select: { id: true, listingId: true }, take: 500 });
    await this.jobs.each('Sell More offer reminder', soon, (r) =>
      this.tx.run(async (tx) => {
        const l = await lockListing(tx, r.listingId);
        const o = await lockOffer(tx, r.id);
        if (o.status !== S.OPEN || o.remindedAt) return;
        await tx.sellMoreOffer.update({ where: { id: o.id }, data: { remindedAt: now } });
        const last = await tx.sellMoreOfferRound.findFirst({ where: { offerId: o.id }, orderBy: { id: 'desc' }, select: { createdAt: true } });
        if (last && o.expiresAt.getTime() - last.createdAt.getTime() < 5 * HOUR_MS) return;
        await this.tell(tx, l, o, o.sellerRounds === 0 ? 'SELL_MORE_OFFER_RECEIVED' : 'SELL_MORE_OFFER_COUNTERED', o.turn, `reminder:v${o.version}`, true);
      }),
    );
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  /** Open offers, each locked, in id order. The caller holds the listing. */
  private async open(tx: Tx, where: { listingId: number }): Promise<SellMoreOffer[]> {
    const rows = await tx.sellMoreOffer.findMany({ where: { ...where, status: S.OPEN }, select: { id: true }, orderBy: { id: 'asc' } });
    const locked: SellMoreOffer[] = [];
    for (const { id } of rows) {
      const o = await lockOffer(tx, id);
      if (o.status === S.OPEN) locked.push(o);
    }
    return locked;
  }

  private async expire(tx: Tx, after: After, l: ListingRow, o: SellMoreOffer): Promise<void> {
    await this.close(tx, after, l, o, S.EXPIRED, { userId: null, reason: 'Nobody answered in time.', tell: null });
    await this.tell(tx, l, o, 'SELL_MORE_OFFER_EXPIRED', BUYER, 'buyer');
    await this.tell(tx, l, o, 'SELL_MORE_OFFER_EXPIRED', SELLER, 'seller');
  }

  private async close(tx: Tx, after: After, l: ListingRow, o: SellMoreOffer, status: SellMoreOfferStatus, x: { userId: number | null; reason: string | null; tell: SellMoreSide | null }): Promise<void> {
    const row = await tx.sellMoreOffer.update({ where: { id: o.id }, data: { status, closedAt: this.clock.now(), closeReason: x.reason, version: { increment: 1 } } });
    await this.listings.release(tx, after, l.id, o.holdId, x.userId);
    if (x.tell) await this.tell(tx, l, row, 'SELL_MORE_OFFER_DECLINED', x.tell);
    this.changed(after, row);
  }

  private async act(
    caller: SellMoreCaller,
    publicId: string,
    action: OfferAction,
    dto: VersionDto,
    req: SellMoreRequest,
    fn: (tx: Tx, after: After, l: ListingRow, o: SellMoreOffer, side: SellMoreSide, state: OfferState) => Promise<void>,
  ) {
    const { o: found, side } = await this.find(caller, publicId, true);
    await this.tx.once(req, caller.organisationId, `offer.${action}`, { publicId, ...dto }, async (tx, after) => {
      const l = await lockListing(tx, found.listingId);
      const o = await lockOffer(tx, found.id);
      const rounds = await tx.sellMoreOfferRound.findMany({ where: { offerId: o.id }, orderBy: { id: 'asc' } });
      const state = this.state({ ...o, rounds });
      const now = this.clock.now();
      // First whether it is still open, then whether the person saw the latest price.
      const problem = offerProblem(state, side, action, now);
      if (problem === 'EXPIRED' || problem === 'WRONG_STATUS') throw sellMoreError(problem, null, { status: o.status });
      if (o.version !== dto.version) throw sellMoreError('VERSION_CONFLICT', null, { version: o.version, status: o.status });
      if (problem) throw sellMoreError(problem);
      await fn(tx, after, l, o, side, state);
      return publicId;
    });
    return this.get(caller, publicId);
  }

  private async find(caller: SellMoreCaller, publicId: string, act: boolean): Promise<{ o: OfferRow; side: SellMoreSide }> {
    const o = await this.prisma.sellMoreOffer.findUnique({ where: { publicId }, include: INCLUDE });
    const side = o?.sellerOrganisationId === caller.organisationId ? SELLER : o?.buyerOrganisationId === caller.organisationId ? BUYER : null;
    if (!o || !side || !this.access.inReach(caller, side === SELLER ? o.sellerSiteId : o.buyerSiteId)) throw sellMoreError('NOT_FOUND');
    if (act) this.access.requirePerson(caller, side);
    else this.access.requireView(caller, side);
    return { o, side };
  }

  private state(o: SellMoreOffer & { rounds: { side: SellMoreSide; priceMinor: number }[] }): OfferState {
    const last = (side: SellMoreSide) => o.rounds.filter((r) => r.side === side).at(-1)?.priceMinor;
    return { ...o, lastBuyerMinor: last(BUYER) ?? 0, lastSellerMinor: last(SELLER) ?? o.askingMinor };
  }

  private view(caller: SellMoreCaller, o: OfferRow, side: SellMoreSide, info: BusinessInfo | undefined) {
    const now = this.clock.now();
    const seller = side === SELLER;
    const state = this.state(o);
    const last = o.rounds[o.rounds.length - 1];
    const range = counterRange(state);
    const mayAct = seller ? caller.maySell : caller.mayBuy;
    const actions = mayAct ? offerActions(state, side, now) : [];
    const thread = o.listing.threads.find((t) => t.buyerOrganisationId === o.buyerOrganisationId);
    return {
      id: o.publicId,
      version: o.version,
      role: side,
      listingId: o.listing.publicId,
      title: o.listing.title,
      imageUrl: o.listing.imageUrl,
      other: seller ? party(info, o.buyerSite) : party(info, o.listing.site, { hidden: o.listing.hideSellerName && !o.order, description: o.listing.hiddenDescription }),
      quantity: orderedQuantity(o.format, o.quantity, o.units, o.listing),
      formatQuantity: o.quantity,
      weightKg: kgNumber(weightKg(o.units, o.listing.netWeightKg)),
      format: o.format,
      status: o.status,
      turn: o.turn,
      round: last?.round ?? 1,
      maxRounds: o.maxRounds,
      // Totals for the quantity (M09 "Asking $360 · Offer $315"); prices per carton are in `rounds` and `…PriceMinor`.
      askingMinor: o.askingMinor * o.quantity,
      currentMinor: o.currentMinor * o.quantity,
      askingPriceMinor: o.askingMinor,
      currentPriceMinor: o.currentMinor,
      counterRange: actions.includes('COUNTER') && range ? { fromMinor: range.from, toMinor: range.to } : null,
      rounds: o.rounds.map((r) => ({ by: r.side, round: r.round, priceMinor: r.priceMinor, totalMinor: r.totalMinor, note: r.note, at: r.createdAt.toISOString() })),
      deliveryMethod: o.deliveryMethod,
      resaleLimits: o.resaleLimits,
      deadline: o.status === S.OPEN ? { at: o.expiresAt.toISOString(), secondsLeft: Math.max(0, Math.floor((o.expiresAt.getTime() - now.getTime()) / 1000)) } : null,
      closeReason: o.closeReason,
      orderId: o.order?.publicId ?? null,
      threadId: thread?.publicId ?? null,
      currency: o.currency,
      createdAt: o.createdAt.toISOString(),
      actions: [...actions, ...(mayAct && thread && o.status === S.OPEN ? ['REPLY'] : [])],
    };
  }

  private async tell(tx: Tx, l: ListingRow, o: SellMoreOffer, type: OfferNotice, to: SellMoreSide, key = '', reminder = false): Promise<void> {
    const seller = to === SELLER;
    const info = await this.parties.one(seller ? o.buyerOrganisationId : o.sellerOrganisationId, tx);
    // The seller's name is told only once there is an order between the two.
    const hidden = !seller && l.hideSellerName && o.status !== S.ACCEPTED;
    const data: NoticeData<OfferNotice> = { offerId: o.publicId, title: l.title, other: hidden ? partyName(party(info, null, { hidden: true, description: l.hiddenDescription })) : info.name, amount: money(o.currentMinor * o.quantity, o.currency), reminder };
    await this.notices.add(tx, { type, organisationId: seller ? o.sellerOrganisationId : o.buyerOrganisationId, siteId: seller ? o.sellerSiteId : o.buyerSiteId, audience: to, dedupeKey: `${type}:${o.publicId}${key ? `:${key}` : ''}`, data });
  }

  private changed(after: After, o: SellMoreOffer): void {
    after(() => this.live.emit([o.sellerOrganisationId, o.buyerOrganisationId], 'offer.changed', { offerId: o.publicId, status: o.status }));
  }
}
