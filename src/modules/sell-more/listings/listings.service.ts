import { Injectable } from '@nestjs/common';
import {
  Prisma, SellMoreFoodUse, SellMoreFormatKey, SellMoreFormatStatus, SellMoreListingStatus, SellMoreOfferStatus, SellMoreOrderStatus, SellMorePauseReason, SellMoreSide, SellMoreThreadKind, Site, StockLot, Pathway,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { instantForLocalTime, localDateAt } from '../../connections/connection.schedule';
import { EnterpriseScopeService } from '../../enterprise/services/enterprise-scope.service';
import { siteState } from '../../savers/activation/au-state';
import { FeeRule } from '../../marketplace-core/fees/compute-fee';
import { S3Service } from '../../../uploads/s3/s3.service';
import { SaversClock } from '../../savers/savers-clock';
import { StockService } from '../../savers/stock/stock.service';
import { STATE_NAME, hiddenDescription } from '../access/describe';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { LISTING_INCLUDE, ListingRow, listingTerms, lockLot, lockStock } from '../common/locks';
import { formatUnits, kgNumber, quantity, unitsPer, weightKg } from '../common/packaging';
import { pageOf, paged } from '../common/paging';
import { SellMoreRequest } from '../common/sell-more-request';
import { After, SellMoreTx, Tx } from '../common/sell-more-tx';
import { cleanText, mentionsName } from '../common/text-guard';
import { dateOnly, dayMonth, productView } from '../common/views';
import { SellMoreLotsService, DEFAULT_TIMEZONE, availableUnits } from '../inventory/lots.service';
import { buyerDetail, shownDetails } from '../market/buyer-view';
import { SellMoreParties } from '../market/party.service';
import { SellMoreErrorKey, SellMoreException, errorCodeOf, sellMoreError } from '../sell-more.errors';
import { isRecalled } from '../recalls/recalled';
import { FeeTerms, commissionLabel, commissionRule } from '../settings/fee-terms';
import { SellMoreMarket, SellMoreSettingsService } from '../settings/sell-more-settings.service';
import { SellMoreSetupService } from '../setup/setup.service';
import { DAY_KEYS, available, dateProblem, deliveryProblem, formatViews, priceProblem, progress, saving, statusLabel, unsold, youKeep } from './listing-rules';
import { RUNNING, SellMoreListingLifecycle } from './listing-lifecycle.service';
import { CreateListingDto, ListingFormatDto, ListingsQueryDto, PublishListingDto, UpdateListingDto, WholeLotPriceDto } from './listings.dto';

const S = SellMoreListingStatus;
const F = SellMoreFormatKey;
export const LISTING_SOURCE = 'SELL_MORE_LISTING';

const TABS: Record<'LIVE' | 'DRAFTS' | 'ENDED', SellMoreListingStatus[]> = { LIVE: RUNNING, DRAFTS: [S.DRAFT], ENDED: [S.ENDED, S.REMOVED] };

/** Requests and orders that still need work from the seller. */
const OPEN_ORDERS: SellMoreOrderStatus[] = [SellMoreOrderStatus.REQUESTED, SellMoreOrderStatus.CONFIRMED, SellMoreOrderStatus.INVOICED, SellMoreOrderStatus.DISPATCHED, SellMoreOrderStatus.DELIVERED];

type CheckKey = 'BUSINESS' | 'QUANTITY' | 'PRICES' | 'DATES' | 'DELIVERY';
interface Check {
  key: CheckKey;
  ok: boolean;
  text: string;
  /** Why publishing is refused */
  error: SellMoreErrorKey | null;
}

/** Read once before a transaction: these change by date, not by the rows being locked. */
interface Rates {
  market: SellMoreMarket | null;
  fees: { terms: FeeTerms; active: boolean } | null;
  rule: FeeRule | null;
  hasCard: boolean;
}

/** Listings for the seller: M04 to M08 (SPEC §5, CONTRACT B.3). */
@Injectable()
export class SellMoreListingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly setup: SellMoreSetupService,
    private readonly settings: SellMoreSettingsService,
    private readonly lots: SellMoreLotsService,
    private readonly parties: SellMoreParties,
    private readonly lifecycle: SellMoreListingLifecycle,
    private readonly stock: StockService,
    private readonly enterprise: EnterpriseScopeService,
    private readonly s3: S3Service,
    private readonly tx: SellMoreTx,
    private readonly clock: SaversClock,
  ) {}

  // ─── Reading ─────────────────────────────────────────────────────────────

  async list(caller: SellMoreCaller, q: ListingsQueryDto) {
    this.access.requireView(caller, 'SELLER');
    const siteId = await this.access.siteFilter(caller, q.siteId);
    const base: Prisma.SellMoreListingWhereInput = { organisationId: caller.organisationId, ...(siteId !== undefined ? { siteId } : {}) };
    const tab = q.tab ?? 'LIVE';
    const p = pageOf(q);
    const where = { ...base, status: { in: TABS[tab] } };
    const [byStatus, rows] = await Promise.all([
      this.prisma.sellMoreListing.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.prisma.sellMoreListing.findMany({
        where,
        include: LISTING_INCLUDE,
        orderBy: tab === 'LIVE' ? [{ endsAt: { sort: 'asc', nulls: 'last' } }, { id: 'desc' }] : tab === 'DRAFTS' ? [{ updatedAt: 'desc' }, { id: 'desc' }] : [{ endedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
        skip: p.skip,
        take: p.take,
      }),
    ]);
    const count = (statuses: SellMoreListingStatus[]) => byStatus.filter((s) => statuses.includes(s.status)).reduce((sum, s) => sum + s._count._all, 0);
    const counts = { live: count(TABS.LIVE), drafts: count(TABS.DRAFTS), ended: count(TABS.ENDED) };
    const badges = await this.badges(rows.map((r) => r.id));
    return {
      ...paged(rows.map((l) => this.row(caller, l, badges.get(l.id))), { LIVE: counts.live, DRAFTS: counts.drafts, ENDED: counts.ended }[tab], p),
      counts,
    };
  }

  async get(caller: SellMoreCaller, publicId: string) {
    this.access.requireView(caller, 'SELLER');
    return this.view(caller, await this.own(caller, publicId));
  }

  // ─── Drafts ──────────────────────────────────────────────────────────────

  async create(caller: SellMoreCaller, dto: CreateListingDto, req: SellMoreRequest) {
    this.access.requirePerson(caller, 'SELLER');
    await this.access.requireSeller(caller.organisationId);
    const lot = await this.prisma.stockLot.findFirst({ where: { publicId: dto.lotId, organisationId: caller.organisationId }, include: { product: true, site: true } });
    if (!lot || !this.access.inReach(caller, lot.siteId)) throw sellMoreError('NOT_FOUND');
    const market = await this.settings.market(lot.site.marketCode, this.clock.now());
    const id = await this.tx.once(req, caller.organisationId, 'listing.create', dto, async (tx) => {
      const locked = await lockLot(tx, lot.id);
      const totalUnits = formatUnits(dto.quantity.format, dto.quantity.amount, locked, availableUnits(locked));
      this.assertOnLot(locked, totalUnits);
      const profile = await tx.sellMoreProfile.findUnique({ where: { organisationId: caller.organisationId }, select: { businessType: true } });
      const state = locked.site.state ?? siteState(locked.site);
      const today = localDateAt(locked.site.timezone ?? DEFAULT_TIMEZONE, this.clock.now());
      const l = await tx.sellMoreListing.create({
        data: {
          organisationId: caller.organisationId,
          siteId: locked.siteId,
          productId: locked.productId,
          lotId: locked.id,
          marketCode: market.code,
          currency: market.currency,
          ...this.copies({ ...locked, product: locked.product }),
          state,
          totalUnits,
          minimumOrderMinor: market.settings.minimumOrderMinor,
          availableFrom: today,
          hiddenDescription: hiddenDescription({ state, businessType: profile?.businessType ?? null, categoryKey: locked.product.categoryKey }),
          createdByUserId: caller.userId,
        },
      });
      await this.lifecycle.event(tx, l.id, 'CREATED', caller.userId);
      return l.publicId;
    });
    return this.get(caller, id);
  }

  async update(caller: SellMoreCaller, publicId: string, dto: UpdateListingDto) {
    this.access.requirePerson(caller, 'SELLER');
    await this.access.requireSeller(caller.organisationId);
    const found = await this.own(caller, publicId);
    const rates = await this.rates(caller.organisationId, found.site);
    await this.tx.run(async (tx, after) => {
      const l = await lockStock(tx, this.stock, found.id);
      this.assertVersion(l, dto.version);
      const draft = l.status === S.DRAFT;
      if (!draft && !RUNNING.includes(l.status)) throw sellMoreError('WRONG_STATUS', 'This listing has ended.');
      if (!draft && dto.foodUse !== undefined && dto.foodUse !== l.foodUse) throw sellMoreError('WRONG_STATUS', 'What the food is for can’t change after publishing.');
      if (dto.foodUse === SellMoreFoodUse.NOT_HUMAN && !rates.market?.settings.notHumanEnabled) {
        throw sellMoreError('NOT_AVAILABLE', 'Food that is not for people to eat can’t be listed yet.');
      }

      const totalUnits = dto.quantity ? this.newTotal(l, dto.quantity) : l.totalUnits;
      if (dto.formats) await this.saveFormats(tx, l, dto.formats, { ...listingTerms(l), totalUnits });
      const minimum = rates.market?.settings.minimumOrderMinor ?? l.minimumOrderMinor;
      if (dto.minimumOrderMinor !== undefined && dto.minimumOrderMinor < minimum) throw sellMoreError('BELOW_MINIMUM', null, { minimumOrderMinor: minimum });
      const from = dto.availableFrom !== undefined ? date(dto.availableFrom) : l.availableFrom;
      const until = dto.availableUntil !== undefined ? date(dto.availableUntil) : l.availableUntil;

      await tx.sellMoreListing.update({
        where: { id: l.id },
        data: {
          version: { increment: 1 },
          totalUnits,
          ...(dto.step !== undefined && draft ? { step: dto.step } : {}),
          ...(dto.foodUse !== undefined ? { foodUse: dto.foodUse } : {}),
          ...(dto.buyersCan ? { buyersCan: dto.buyersCan } : {}),
          ...(dto.minimumOrderMinor !== undefined ? { minimumOrderMinor: dto.minimumOrderMinor } : {}),
          ...(dto.comparison !== undefined
            ? {
                comparisonType: dto.comparison?.type ?? null,
                comparisonFormat: dto.comparison?.format ?? null,
                comparisonPriceMinor: dto.comparison?.priceMinor ?? null,
                genuineConfirmed: dto.comparison?.genuineConfirmed ?? false,
              }
            : {}),
          availableFrom: from,
          availableUntil: until,
          ...this.instants(l.site, from, until),
          ...(dto.pickupTimes ? { pickupDays: dto.pickupTimes.days.map((d) => DAY_KEYS.indexOf(d) + 1).sort(), pickupFrom: dto.pickupTimes.from, pickupTo: dto.pickupTimes.to } : {}),
          ...(dto.deliveryMethods ? { deliveryMethods: dto.deliveryMethods } : {}),
          ...(dto.freightPaidBy !== undefined ? { freightPaidBy: dto.freightPaidBy } : {}),
          ...(dto.loadingNotes !== undefined ? { loadingNotes: cleanText(dto.loadingNotes) } : {}),
          ...(dto.buyerStates ? { buyerStates: [...dto.buyerStates].sort() } : {}),
          ...(dto.hideSellerName !== undefined ? { hideSellerName: dto.hideSellerName } : {}),
          ...(dto.resaleLimits ? { resaleLimits: dto.resaleLimits } : {}),
        },
      });
      if (draft) return;

      // Already public: a change must leave it as good as at publishing.
      if (totalUnits < l.totalUnits) await this.returnToLot(tx, l, l.totalUnits - totalUnits, caller.userId);
      const row = await tx.sellMoreListing.findUniqueOrThrow({ where: { id: l.id }, include: LISTING_INCLUDE });
      const failed = (await this.termChecks(tx, row, rates)).find((c) => !c.ok);
      if (failed) throw sellMoreError(failed.error ?? 'WRONG_STATUS', failed.text, { check: failed.key });
      await this.lifecycle.event(tx, l.id, 'EDITED', caller.userId, { fields: Object.keys(dto).filter((k) => k !== 'version' && (dto as unknown as Record<string, unknown>)[k] !== undefined) });
      await this.lifecycle.refresh(tx, after, l.id, caller.userId);
    });
    return this.get(caller, publicId);
  }

  async remove(caller: SellMoreCaller, publicId: string): Promise<void> {
    this.access.requirePerson(caller, 'SELLER');
    const found = await this.own(caller, publicId);
    const gone = await this.prisma.sellMoreListing.deleteMany({ where: { id: found.id, status: S.DRAFT } });
    if (!gone.count) throw sellMoreError('WRONG_STATUS', 'Only a draft can be deleted. End the listing instead.');
  }

  // ─── Checks and publishing (M07) ─────────────────────────────────────────

  async check(caller: SellMoreCaller, publicId: string) {
    this.access.requireView(caller, 'SELLER');
    const l = await this.own(caller, publicId);
    const rates = await this.rates(caller.organisationId, l.site);
    const checks = await this.checks(this.prisma, l, rates);
    const documents = await this.prisma.sellMoreDocument.findMany({ where: { lotId: l.lotId, status: 'READY' }, orderBy: { id: 'asc' } });
    return {
      ok: checks.every((c) => c.ok),
      checks: checks.map(({ key, ok, text }) => ({ key, ok, text })),
      buyerPreview: buyerDetail({ ...l, lot: { ...l.lot, documents } }, await this.parties.one(caller.organisationId), {
        distanceKm: null,
        savingLimitPercent: rates.market?.settings.savingLimitPercent ?? 0,
        answerHours: rates.market?.settings.answerHours ?? 24,
      }),
      commissionText: rates.rule ? `${commissionLabel(rates.rule)} commission` : null,
      termsVersion: rates.market?.settings.termsVersion ?? null,
      termsUrl: rates.market?.settings.termsUrl ?? null,
    };
  }

  async publish(caller: SellMoreCaller, publicId: string, dto: PublishListingDto, req: SellMoreRequest) {
    this.access.requirePerson(caller, 'SELLER');
    const found = await this.own(caller, publicId);
    if (dto.declarationAccepted !== true) throw sellMoreError('DECLARATION_REQUIRED');
    const rates = await this.rates(caller.organisationId, found.site);
    const snapshot = await this.enterprise.snapshotForSite(found.siteId);
    await this.tx.once(req, caller.organisationId, 'listing.publish', { publicId, ...dto }, async (tx, after) => {
      const l = await lockStock(tx, this.stock, found.id);
      this.assertVersion(l, dto.version);
      if (l.status !== S.DRAFT) throw sellMoreError('WRONG_STATUS', 'This listing is already published.');
      if (!rates.market || dto.termsVersion !== rates.market.settings.termsVersion) {
        throw sellMoreError('TERMS_REQUIRED', 'The Sell More terms have changed. Read the current version and accept it.', { termsVersion: rates.market?.settings.termsVersion ?? null });
      }
      const checks = await this.checks(tx, l, rates);
      const failed = checks.find((c) => !c.ok);
      if (failed) throw sellMoreError(failed.error ?? 'WRONG_STATUS', failed.text, { checks: checks.map(({ key, ok, text }) => ({ key, ok, text })) });

      const now = this.clock.now();
      const state = l.site.state ?? siteState(l.site);
      const profile = await tx.sellMoreProfile.findUnique({ where: { organisationId: l.organisationId }, select: { businessType: true } });
      await tx.stockLot.update({ where: { id: l.lotId }, data: { listedUnits: { increment: l.totalUnits }, version: { increment: 1 } } });
      await this.allocate(tx, l, caller.userId);
      await tx.sellMoreListingFormat.deleteMany({ where: { listingId: l.id, enabled: false } });
      await tx.sellMoreListingFormat.updateMany({ where: { listingId: l.id }, data: { status: SellMoreFormatStatus.ACTIVE } });
      await tx.sellMoreListingFormat.updateMany({ where: { listingId: l.id, format: F.WHOLE_LOT }, data: { pricedUnits: l.totalUnits } });
      await tx.sellMoreListing.update({
        where: { id: l.id },
        data: {
          ...this.copies({ ...l.lot, product: l.product }),
          ...this.instants(l.site, l.availableFrom, l.availableUntil),
          ...snapshot,
          state,
          hiddenDescription: hiddenDescription({ state, businessType: profile?.businessType ?? null, categoryKey: l.product.categoryKey }),
          status: S.LIVE,
          publishedAt: now,
          step: 4,
          version: { increment: 1 },
        },
      });
      await tx.$executeRaw`
        UPDATE "sell_more_listings" l SET "location" = COALESCE(s."location", ST_SetSRID(ST_MakePoint(s."longitude", s."latitude"), 4326)::geography)
        FROM "sites" s WHERE s."id" = l."siteId" AND l."id" = ${l.id}`;
      await tx.sellMoreDeclaration.create({
        data: {
          listingId: l.id,
          userId: caller.userId,
          termsVersion: dto.termsVersion,
          text: 'I confirm the listing is accurate, the food is safe and correctly stored, and the saving shown is genuine',
          commissionText: rates.rule ? commissionLabel(rates.rule) : '',
        },
      });
      await this.lifecycle.event(tx, l.id, 'PUBLISHED', caller.userId, { totalUnits: l.totalUnits });
      await this.lifecycle.refresh(tx, after, l.id, caller.userId);
      return l.publicId;
    });
    return this.get(caller, publicId);
  }

  // ─── After publishing ────────────────────────────────────────────────────

  async pause(caller: SellMoreCaller, publicId: string, req: SellMoreRequest) {
    return this.act(caller, publicId, 'pause', req, async (tx, after, l) => {
      if (l.status === S.PAUSED) return;
      if (!RUNNING.includes(l.status)) throw sellMoreError('WRONG_STATUS');
      await this.lifecycle.pause(tx, after, l, SellMorePauseReason.SELLER, caller.userId);
    });
  }

  async resume(caller: SellMoreCaller, publicId: string, req: SellMoreRequest) {
    return this.act(caller, publicId, 'resume', req, async (tx, after, l) => {
      if (RUNNING.includes(l.status) && l.status !== S.PAUSED) return;
      if (l.status !== S.PAUSED) throw sellMoreError('WRONG_STATUS');
      const b = await this.access.requireSeller(l.organisationId, tx);
      if (b.profile?.feesBlockedAt) throw sellMoreError('FEES_OVERDUE');
      await this.lifecycle.resume(tx, after, l, caller.userId);
    });
  }

  async end(caller: SellMoreCaller, publicId: string, req: SellMoreRequest) {
    return this.act(caller, publicId, 'end', req, async (tx, after, l) => {
      if (l.status === S.ENDED) return;
      if (!RUNNING.includes(l.status)) throw sellMoreError('WRONG_STATUS');
      await this.lifecycle.close(tx, after, l, S.ENDED, 'SELLER', caller.userId);
    });
  }

  /** M08 "Confirm a new whole-lot price": for exactly what is left (R-SM-LST-05). */
  async wholeLotPrice(caller: SellMoreCaller, publicId: string, dto: WholeLotPriceDto, req: SellMoreRequest) {
    if (Boolean(dto.turnOff) === (dto.priceMinor !== undefined)) throw sellMoreError('INVALID_PRICE', 'Enter a new price, or turn the whole lot off.');
    return this.act(caller, publicId, 'whole-lot-price', req, async (tx, after, l) => {
      this.assertVersion(l, dto.version);
      if (!RUNNING.includes(l.status)) throw sellMoreError('WRONG_STATUS');
      const f = l.formats.find((x) => x.format === F.WHOLE_LOT);
      if (!f) throw sellMoreError('WRONG_STATUS', 'This listing isn’t sold as a whole lot.');
      if (dto.turnOff) {
        if (l.formats.filter((x) => x.enabled).length < 2) throw sellMoreError('WRONG_STATUS', 'This is the only way to buy this stock. Set a new price, or end the listing.');
        await tx.sellMoreListingFormat.delete({ where: { id: f.id } });
      } else {
        const price = dto.priceMinor as number;
        if (price < l.minimumOrderMinor) throw sellMoreError('BELOW_MINIMUM', 'The whole-lot price is below your minimum order value.', { minimumOrderMinor: l.minimumOrderMinor });
        await tx.sellMoreListingFormat.update({ where: { id: f.id }, data: { enabled: true, priceMinor: price, pricedUnits: unsold(listingTerms(l)), status: SellMoreFormatStatus.ACTIVE } });
      }
      await tx.sellMoreListing.update({ where: { id: l.id }, data: { version: { increment: 1 } } });
      await this.lifecycle.event(tx, l.id, dto.turnOff ? 'WHOLE_LOT_OFF' : 'WHOLE_LOT_PRICED', caller.userId, dto.turnOff ? undefined : { priceMinor: dto.priceMinor as number });
      await this.lifecycle.refresh(tx, after, l.id, caller.userId);
    }, dto);
  }

  // ─── Views ───────────────────────────────────────────────────────────────

  async view(caller: SellMoreCaller, l: ListingRow) {
    const now = this.clock.now();
    const [lot, rates] = await Promise.all([
      this.prisma.stockLot.findUniqueOrThrow({ where: { id: l.lotId }, include: SellMoreLotsService.include }),
      this.rates(caller.organisationId, l.site),
    ]);
    const terms = listingTerms(l);
    const d = shownDetails(l);
    const q = (units: number) => quantity(units, terms);
    return {
      id: l.publicId,
      version: l.version,
      status: l.status,
      statusLabel: statusLabel(l.status, l.pauseReason, priceNeeded(l), l.holds.length > 0),
      pauseReason: l.pauseReason,
      step: l.step,
      lot: this.lots.view(caller, lot),
      product: { ...productView(l.product), name: d.title, imageUrl: d.imageUrl, storage: d.storage, storageNotes: d.storageNotes, allergens: d.allergens },
      total: q(l.totalUnits),
      available: q(available(l)),
      held: q(l.heldUnits),
      sold: q(l.soldUnits),
      weightKg: kgNumber(weightKg(l.totalUnits, d.netWeightKg)),
      foodUse: l.foodUse,
      notHumanAvailable: rates.market?.settings.notHumanEnabled ?? false,
      formats: formatViews(terms),
      buyersCan: l.buyersCan,
      minimumOrderMinor: l.minimumOrderMinor,
      platformMinimumMinor: rates.market?.settings.minimumOrderMinor ?? l.minimumOrderMinor,
      comparison:
        l.comparisonType && l.comparisonFormat && l.comparisonPriceMinor
          ? { type: l.comparisonType, format: l.comparisonFormat, priceMinor: l.comparisonPriceMinor, genuineConfirmed: l.genuineConfirmed }
          : null,
      saving: saving(l, l.formats, rates.market?.settings.savingLimitPercent ?? 0),
      youKeep: rates.rule ? youKeep(terms, rates.rule) : [],
      commissionText: rates.rule ? `${commissionLabel(rates.rule)} commission` : null,
      availableFrom: dateOnly(l.availableFrom),
      availableUntil: dateOnly(l.availableUntil),
      endsAt: l.endedAt?.toISOString() ?? lastMoment(l.endsAt),
      pickupTimes: l.pickupDays.length && l.pickupFrom && l.pickupTo ? { days: l.pickupDays.map((n) => DAY_KEYS[n - 1]), from: l.pickupFrom, to: l.pickupTo } : null,
      deliveryMethods: l.deliveryMethods,
      freightPaidBy: l.freightPaidBy,
      loadingNotes: l.loadingNotes,
      buyerStates: l.buyerStates,
      hideSellerName: l.hideSellerName,
      hiddenDescription: l.hiddenDescription,
      resaleLimits: l.resaleLimits,
      currency: l.currency,
      siteTimezone: l.site.timezone ?? DEFAULT_TIMEZONE,
      serverTime: now.toISOString(),
      actions: this.actions(caller, l),
    };
  }

  private row(caller: SellMoreCaller, l: ListingRow, badges: { orders: number; offers: number; questions: number } | undefined) {
    const d = shownDetails(l);
    const terms = listingTerms(l);
    const needed = priceNeeded(l);
    const open = RUNNING.includes(l.status);
    const left = available(l);
    return {
      id: l.publicId,
      version: l.version,
      title: d.title,
      batchNumber: l.lot.batchNumber,
      imageUrl: d.imageUrl,
      status: l.status,
      statusLabel: statusLabel(l.status, l.pauseReason, needed, l.holds.length > 0),
      progress: open && needed ? { ...progress(terms), label: `${quantity(unsold(terms), terms).label} · whole-lot price withdrawn after a part sale` } : progress(terms),
      badges: badges ?? { orders: 0, offers: 0, questions: 0 },
      endsAt: l.endedAt?.toISOString() ?? lastMoment(l.endsAt),
      leftover: (l.status === S.ENDED || l.status === S.REMOVED) && left > 0 ? quantity(left, terms) : null,
      siteId: l.siteId,
      siteName: l.site.name ?? l.site.organisationName,
      siteTimezone: l.site.timezone ?? DEFAULT_TIMEZONE,
      actions: this.actions(caller, l),
    };
  }

  private actions(caller: SellMoreCaller, l: ListingRow): string[] {
    if (!caller.maySell) return [];
    if (l.status === S.DRAFT) return ['EDIT', 'DELETE', 'PUBLISH'];
    const recall = caller.mayRecall ? ['RECALL'] : [];
    if (l.status === S.ENDED || l.status === S.REMOVED) return [...(available(l) > 0 ? ['LEFTOVER'] : []), ...recall];
    return [
      'EDIT',
      ...(l.status !== S.PAUSED ? ['PAUSE'] : l.pauseReason === SellMorePauseReason.SELLER ? ['RESUME'] : []),
      ...(priceNeeded(l) ? ['WHOLE_LOT_PRICE'] : []),
      'END',
      ...recall,
    ];
  }

  private async badges(listingIds: number[]) {
    const map = new Map(listingIds.map((id) => [id, { orders: 0, offers: 0, questions: 0 }]));
    if (!listingIds.length) return map;
    const inIds = { listingId: { in: listingIds } };
    const [orders, offers, questions] = await Promise.all([
      this.prisma.sellMoreOrder.groupBy({ by: ['listingId'], where: { ...inIds, status: { in: OPEN_ORDERS } }, _count: { _all: true } }),
      this.prisma.sellMoreOffer.groupBy({ by: ['listingId'], where: { ...inIds, status: SellMoreOfferStatus.OPEN }, _count: { _all: true } }),
      // Waiting for an answer: the buyer wrote last.
      this.prisma.sellMoreThread.groupBy({ by: ['listingId'], where: { ...inIds, kind: SellMoreThreadKind.LISTING, lastMessageSide: SellMoreSide.BUYER }, _count: { _all: true } }),
    ]);
    for (const [key, rows] of [['orders', orders], ['offers', offers], ['questions', questions]] as const) {
      for (const r of rows) {
        const b = map.get(r.listingId);
        if (b) b[key] = r._count._all;
      }
    }
    return map;
  }

  // ─── Checks ──────────────────────────────────────────────────────────────

  private async rates(organisationId: number, site: Site): Promise<Rates> {
    const now = this.clock.now();
    let market: SellMoreMarket | null = null;
    try {
      market = await this.settings.market(site.marketCode, now);
    } catch (err) {
      if (!(err instanceof SellMoreException)) throw err;
    }
    const fees = await this.settings.terms(organisationId, site.marketCode, now);
    const card = await this.prisma.businessPaymentMethod.findUnique({ where: { organisationId }, select: { providerPaymentMethodId: true } });
    return { market, fees, rule: fees ? commissionRule(fees.terms.commission) : null, hasCard: Boolean(card?.providerPaymentMethodId) };
  }

  /** The five M07 checks (R-SM-LST-13), in screen order. */
  private async checks(db: PrismaService | Tx, l: ListingRow, rates: Rates): Promise<Check[]> {
    return [await this.businessCheck(db, l, rates), await this.quantityCheck(db, l), ...(await this.termChecks(db, l, rates))];
  }

  private async businessCheck(db: PrismaService | Tx, l: ListingRow, rates: Rates): Promise<Check> {
    const b = await this.access.business(l.organisationId, db);
    const blocker = this.setup.sellingBlockers(b, { market: rates.market, feesActive: rates.fees?.active ?? false, hasCard: rates.hasCard, invoiced: rates.fees?.terms.invoicedMonthly ?? false })[0];
    if (blocker) return fail('BUSINESS', blocker, (sellMoreError(blocker).getResponse() as { message: string }).message);
    const state = l.site.state ?? siteState(l.site);
    if (!state || l.site.latitude === null || l.site.longitude === null) return fail('BUSINESS', 'WRONG_STATUS', 'Check the address of this site. We need it to show buyers how far away the stock is.');
    if (!this.access.registrations(b).some((r) => r.state === state)) {
      return fail('BUSINESS', 'NOT_APPROVED', `Add your food business registration for ${STATE_NAME[state] ?? state}.`);
    }
    return pass('BUSINESS', 'Verified business and food business registration');
  }

  private async quantityCheck(db: PrismaService | Tx, l: ListingRow): Promise<Check> {
    if (await isRecalled(db, l)) return fail('QUANTITY', 'NOT_AVAILABLE', 'This batch has been recalled, so it can’t be sold.');
    const left = availableUnits(l.lot);
    if (l.product.archivedAt) return fail('QUANTITY', 'NOT_AVAILABLE', 'This product has been archived.');
    if (l.totalUnits > left) return fail('QUANTITY', 'INSUFFICIENT_STOCK', left > 0 ? `Only ${quantity(left, l.lot).label} of this stock lot can still be listed.` : 'All of this stock lot is already listed.');
    const free = await this.stock.freeIfTracked(l.productId, l.siteId, db);
    if (free !== null && l.totalUnits > free) return fail('QUANTITY', 'INSUFFICIENT_STOCK', 'Some of this stock is listed or offered somewhere else.');
    const q = quantity(l.totalUnits, l.lot);
    const kg = kgNumber(weightKg(l.totalUnits, l.lot.netWeightKg));
    const parts = [q.label, ...(q.pallets && q.cartons ? [`${q.cartons.toLocaleString('en-AU')} cartons`] : []), ...(kg !== null ? [`${kg.toLocaleString('en-AU')} kg`] : [])];
    return pass('QUANTITY', `${parts.join(' = ')}; no stock reserved elsewhere`);
  }

  /** Prices, dates and delivery: also run again when a public listing is changed. */
  private async termChecks(db: PrismaService | Tx, l: ListingRow, rates: Rates): Promise<Check[]> {
    const today = localDateAt(l.site.timezone ?? DEFAULT_TIMEZONE, this.clock.now());
    const d = shownDetails(l);
    const price = priceProblem(listingTerms(l), l.buyersCan, rates.market?.settings.minimumOrderMinor ?? 0, l.currency);
    const dates = dateProblem({ availableFrom: l.availableFrom, availableUntil: l.availableUntil, foodDateType: d.foodDateType, foodDate: d.foodDate }, today);
    const delivery = deliveryProblem(l) ?? (await this.nameProblem(db, l));
    const min = `$${(l.minimumOrderMinor / 100).toLocaleString('en-AU')}`;
    return [
      price ? fail('PRICES', 'INVALID_PRICE', price) : pass('PRICES', `Prices, minimum orders and ${min} minimum order value`),
      dates
        ? fail('DATES', 'INVALID_DATES', dates)
        : pass('DATES', d.foodDate ? `${d.foodDateType === 'USE_BY' ? 'Use-by' : 'Best-before'} date is after the availability period` : `Available until ${l.availableUntil ? dayMonth(l.availableUntil) : ''}`),
      delivery ? fail('DELIVERY', 'WRONG_STATUS', delivery) : pass('DELIVERY', 'Freight, storage and buyer region set'),
    ];
  }

  /** A hidden name must not be readable in the seller's own words (R-SM-MKT-04). */
  private async nameProblem(db: PrismaService | Tx, l: ListingRow): Promise<string | null> {
    if (!l.hideSellerName) return null;
    const org = await db.organisation.findUniqueOrThrow({ where: { id: l.organisationId }, select: { name: true, brandName: true } });
    const names = [org.name, org.brandName];
    const d = shownDetails(l);
    if (mentionsName(d.title, names)) return 'The product name shows your business name. Change it, or show your name on the listing.';
    if ([l.loadingNotes, d.conditionNote, d.storageNotes].some((t) => mentionsName(t, [...names, l.site.name]))) return 'Your notes show your business name. Change them, or show your name on the listing.';
    // A link to another website can name the seller, in its address or in the picture's own page.
    if (d.imageUrl && !this.s3.isOwn(d.imageUrl)) return 'The product photo comes from another website and could show who you are. Upload the photo to Saveful, or show your name on the listing.';
    return null;
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  async own(caller: SellMoreCaller, publicId: string): Promise<ListingRow> {
    const l = await this.prisma.sellMoreListing.findFirst({ where: { publicId, organisationId: caller.organisationId }, include: LISTING_INCLUDE });
    if (!l || !this.access.inReach(caller, l.siteId)) throw sellMoreError('NOT_FOUND');
    return l;
  }

  /** One seller action on a published listing, once per Idempotency-Key. */
  private async act(caller: SellMoreCaller, publicId: string, name: string, req: SellMoreRequest, fn: (tx: Tx, after: After, l: ListingRow) => Promise<void>, body: object = {}) {
    this.access.requirePerson(caller, 'SELLER');
    const found = await this.own(caller, publicId);
    await this.tx.once(req, caller.organisationId, `listing.${name}`, { publicId, ...body }, async (tx, after) => {
      await fn(tx, after, await lockStock(tx, this.stock, found.id));
      return publicId;
    });
    return this.get(caller, publicId);
  }

  private assertVersion(l: ListingRow, version: number): void {
    if (l.version !== version) throw sellMoreError('VERSION_CONFLICT', null, { version: l.version });
  }

  private assertOnLot(lot: StockLot, units: number): void {
    const left = availableUnits(lot);
    if (units < 1 || units > left) throw sellMoreError('INSUFFICIENT_STOCK', left > 0 ? `Only ${quantity(left, lot).label} can still be listed.` : 'All of this stock is already listed.', { available: quantity(left, lot) });
  }

  private newTotal(l: ListingRow, q: { format: SellMoreFormatKey; amount: number }): number {
    if (l.status === S.DRAFT) {
      const units = formatUnits(q.format, q.amount, l.lot, availableUnits(l.lot));
      this.assertOnLot(l.lot, units);
      return units;
    }
    const units = formatUnits(q.format, q.amount, l, l.totalUnits);
    const used = l.heldUnits + l.soldUnits + l.withdrawnUnits;
    if (units > l.totalUnits) throw sellMoreError('INVALID_QUANTITY', 'You can lower the quantity here. To sell more, make a new listing.');
    if (units < Math.max(used, 1)) throw sellMoreError('INVALID_QUANTITY', `${quantity(used, l).label} are already sold or reserved.`, { minimum: quantity(used, l) });
    return units;
  }

  private async saveFormats(tx: Tx, l: ListingRow, formats: ListingFormatDto[], terms: ReturnType<typeof listingTerms>): Promise<void> {
    const left = unsold(terms);
    for (const f of formats) {
      const whole = f.format === F.WHOLE_LOT;
      const old = l.formats.find((x) => x.format === f.format);
      if (f.enabled && !whole && !unitsPer(f.format, terms)) throw sellMoreError('PACKAGING_REQUIRED');
      const priceMinor = f.priceMinor ?? old?.priceMinor ?? 0;
      if (f.enabled && priceMinor < 1) throw sellMoreError('INVALID_PRICE', 'Add a price for each way of selling that is on.');
      if (!f.enabled && (l.status !== S.DRAFT || priceMinor < 1)) {
        if (old) await tx.sellMoreListingFormat.delete({ where: { id: old.id } });
        continue;
      }
      const data = {
        enabled: f.enabled,
        priceMinor,
        minQuantity: whole ? 1 : (f.minQuantity ?? old?.minQuantity ?? 1),
        // "Multiples of" is for cartons and single products only (R-SM-LST-04).
        multipleOf: f.format === F.CARTON || f.format === F.UNIT ? (f.multipleOf === undefined ? (old?.multipleOf ?? null) : f.multipleOf) : null,
      };
      // Saving the form with the old price must not confirm it again after a part sale; a new price does (R-SM-LST-05).
      const priced = whole && (!old || old.priceMinor !== priceMinor || !old.enabled) ? { pricedUnits: left, status: SellMoreFormatStatus.ACTIVE } : {};
      await tx.sellMoreListingFormat.upsert({ where: { listingId_format: { listingId: l.id, format: f.format } }, create: { listingId: l.id, format: f.format, ...data, ...priced }, update: { ...data, ...priced } });
    }
  }

  /** Lowering a public listing gives the units back to the lot. */
  private async returnToLot(tx: Tx, l: ListingRow, units: number, userId: number): Promise<void> {
    await tx.stockLot.update({ where: { id: l.lotId }, data: { listedUnits: { decrement: units }, version: { increment: 1 } } });
    await this.stock.releaseFromSource({ type: LISTING_SOURCE, id: l.publicId }, units, { actorUserId: userId }, tx);
  }

  private async allocate(tx: Tx, l: ListingRow, userId: number): Promise<void> {
    try {
      await this.stock.allocate({ productId: l.productId, siteId: l.siteId, pathway: Pathway.SELL_MORE, units: l.totalUnits, source: { type: LISTING_SOURCE, id: l.publicId }, actorUserId: userId }, tx);
    } catch (err) {
      if (errorCodeOf(err) === 'SAVERS_INSUFFICIENT_STOCK') throw sellMoreError('INSUFFICIENT_STOCK', 'Some of this stock is listed or offered somewhere else.');
      throw err;
    }
  }

  /** Public for Sell Again (SM9). */
  instants(site: Site, from: Date | null, until: Date | null) {
    const tz = site.timezone ?? DEFAULT_TIMEZONE;
    return {
      startsAt: from ? instantForLocalTime(tz, from, 0) : null,
      endsAt: until ? instantForLocalTime(tz, new Date(until.getTime() + 86_400_000), 0) : null,
    };
  }

  /** What a buyer is shown is copied at publishing, so later product edits never change a public listing. */
  copies(lot: StockLot & { product: ListingRow['product'] }) {
    const p = lot.product;
    return {
      title: p.name,
      imageUrl: p.imageUrl,
      categoryKey: p.categoryKey,
      storage: p.storage,
      storageNotes: p.storageNotes,
      allergens: p.allergens,
      sku: p.sku,
      netWeightKg: lot.netWeightKg,
      batchNumber: lot.batchNumber,
      foodDateType: lot.foodDateType,
      foodDate: lot.foodDate,
      conditionNote: lot.conditionNote,
      unitsPerCarton: lot.unitsPerCarton,
      cartonsPerPallet: lot.cartonsPerPallet,
    };
  }
}

const pass = (key: CheckKey, text: string): Check => ({ key, ok: true, text, error: null });
const fail = (key: CheckKey, error: SellMoreErrorKey, text: string): Check => ({ key, ok: false, text, error });

const priceNeeded = (l: ListingRow): boolean => l.formats.some((f) => f.format === F.WHOLE_LOT && f.enabled && f.status === SellMoreFormatStatus.PRICE_NEEDED);

/** Midnight after the last day reads as the next day; the last second shows the right date. */
const lastMoment = (endsAt: Date | null): string | null => (endsAt ? new Date(endsAt.getTime() - 1000).toISOString() : null);

function date(value: string): Date {
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || dateOnly(d) !== value) throw sellMoreError('INVALID_DATES');
  return d;
}
