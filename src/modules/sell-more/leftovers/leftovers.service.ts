import { HttpException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  FoodDateType, FoodListingType, ListingStatus, ModuleKey, Pathway, Prisma, ProductKind, ProductScope, SellMoreFoodUse, SellMoreFormatKey, SellMoreFormatStatus, SellMoreLeftoverKey, SellMoreLeftoverStatus, SellMoreListingStatus, SellMoreOrderStatus, StockMovementType, StorageKind,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { localDateAt } from '../../connections/connection.schedule';
import { CreateFoodListingDto } from '../../foodlisting/dto/food.listing.dto';
import { FoodListingService } from '../../foodlisting/services/food.listing.service';
import { LeftoverHandoff, LeftoverHandoffRegistry } from '../../marketplace-core/handoff/leftover-handoff.registry';
import { ModuleAccessService } from '../../marketplace-core/modules/module-access.service';
import { OutcomeService } from '../../marketplace-core/outcomes/outcome.service';
import { ActivationService } from '../../savers/activation/activation.service';
import { MAX_LISTING_QUANTITY, useByInstant } from '../../savers/listings/listing.rules';
import { ListingsService } from '../../savers/listings/listings.service';
import { SaversClock } from '../../savers/savers-clock';
import { StockService } from '../../savers/stock/stock.service';
import { allergenOptions, SAVERS_CATEGORIES } from '../../savers/taxonomy.constants';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { SellMoreLive } from '../common/live';
import { ListingRow, lockStock } from '../common/locks';
import { formatUnits, kgNumber, quantity, weightKg } from '../common/packaging';
import { SellMoreRequest } from '../common/sell-more-request';
import { After, SellMoreTx, Tx, idempotencyKeyOf } from '../common/sell-more-tx';
import { dateOnly } from '../common/views';
import { DEFAULT_TIMEZONE } from '../inventory/lots.service';
import { SellMoreListingLifecycle } from '../listings/listing-lifecycle.service';
import { available } from '../listings/listing-rules';
import { LISTING_SOURCE, SellMoreListingsService } from '../listings/listings.service';
import { DISPOSAL_PATHWAY } from '../orders/orders.service';
import { isRecalled } from '../recalls/recalled';
import { sellMoreError } from '../sell-more.errors';
import { SellMoreSettingsService } from '../settings/sell-more-settings.service';
import { LeftoverDonateDto, LeftoverRecordDto, LeftoverToSaversDto, SellAgainDto } from './leftovers.dto';

const K = SellMoreLeftoverKey;
const S = SellMoreListingStatus;
const F = SellMoreFormatKey;
/** FoodOutcome.sourceType of stock the seller recorded; sourceId = the leftover row's public id. */
export const LEFTOVER_OUTCOME = 'SELL_MORE_LEFTOVER';
/** StockAllocation reference of a donation: the Connect listing it became. */
const CONNECT_SOURCE = 'SELL_MORE_CONNECT';
const MAX_SITES = 20;

type Site = { id: number; name: string | null; organisationName: string };

/**
 * M16: what happens to stock that didn't sell (SPEC §10). Units leave the ended listing here and nowhere else, always under
 * the same locks, so the same carton can't be sold again, moved to Savers, donated and recorded.
 */
@Injectable()
export class SellMoreLeftoversService implements OnModuleInit, LeftoverHandoff {
  private readonly logger = new Logger(SellMoreLeftoversService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly listings: SellMoreListingsService,
    private readonly lifecycle: SellMoreListingLifecycle,
    private readonly settings: SellMoreSettingsService,
    private readonly stock: StockService,
    private readonly outcomes: OutcomeService,
    private readonly modules: ModuleAccessService,
    private readonly activation: ActivationService,
    private readonly saversListings: ListingsService,
    private readonly foodListings: FoodListingService,
    private readonly handoff: LeftoverHandoffRegistry,
    private readonly live: SellMoreLive,
    private readonly tx: SellMoreTx,
    private readonly clock: SaversClock,
  ) {}

  onModuleInit(): void {
    this.handoff.register(this);
  }

  // ─── Reading ─────────────────────────────────────────────────────────────

  async view(caller: SellMoreCaller, publicId: string) {
    this.access.requireView(caller, 'SELLER');
    const l = await this.listings.own(caller, publicId);
    this.assertEnded(l);
    const left = available(l);
    const orders = await this.prisma.sellMoreOrder.findMany({
      where: { listingId: l.id, confirmedAt: { not: null }, status: { in: [SellMoreOrderStatus.CANCELLED, SellMoreOrderStatus.COMPLETED, SellMoreOrderStatus.REJECTED] } },
      select: { status: true, units: true, notAcceptedUnits: true },
    });
    const back = orders.reduce((sum, o) => sum + (o.status === SellMoreOrderStatus.CANCELLED ? o.units : (o.notAcceptedUnits ?? 0)), 0);
    const handled = await this.prisma.sellMoreLeftover.findMany({ where: { listingId: l.id, status: SellMoreLeftoverStatus.DONE }, orderBy: { id: 'asc' } });
    const q = (units: number) => quantity(units, l);
    return {
      title: l.title,
      batchNumber: l.batchNumber,
      siteId: l.siteId,
      siteTimezone: l.site.timezone ?? DEFAULT_TIMEZONE,
      endedAt: (l.endedAt ?? l.updatedAt).toISOString(),
      listed: q(l.totalUnits),
      soldAndDelivered: q(l.soldUnits),
      inOpenOrders: q(l.heldUnits),
      cancelledOrReturned: q(back),
      leftOver: q(left),
      weightKg: kgNumber(weightKg(left, l.netWeightKg)),
      unitsPerCarton: l.unitsPerCarton,
      netWeightKg: kgNumber(l.netWeightKg),
      foodDateType: l.foodDateType,
      foodDate: dateOnly(l.foodDate),
      resaleLimits: l.resaleLimits,
      options: await this.options(caller, l, left),
      handled: handled.map((h) => ({ key: h.key, quantity: q(h.units), at: (h.doneAt ?? h.createdAt).toISOString() })),
    };
  }

  private async options(caller: SellMoreCaller, l: ListingRow, left: number) {
    const nothing = left > 0 ? [] : ['Nothing is left.'];
    const stopped = await this.stopped(this.prisma, l);
    const people = l.foodUse === SellMoreFoodUse.NOT_HUMAN;
    const block = [...nothing, ...(stopped ? [stopped] : [])];

    const again = [...block];
    if (!again.length) {
      const blocker = this.access.sellBlocker(await this.access.business(l.organisationId));
      if (blocker) again.push(messageOf(sellMoreError(blocker)));
      else if (l.product.archivedAt) again.push('This product has been archived.');
      else if (l.foodDate && l.foodDate <= this.today(l)) again.push('The date on this stock has passed.');
    }

    const savers = [...block, ...(people ? ['Food that isn’t for people can’t be sold on Saveful Savers.'] : [])];
    let sites: Site[] = [];
    if (!savers.length) {
      const checked = await this.saversSites(caller, l);
      sites = checked.sites;
      if (!sites.length) savers.push(checked.reason);
    }

    const connect = [...block, ...(people ? ['Food that isn’t for people can’t be donated here.'] : [])];
    if (!connect.length) {
      if (!(await this.modules.isEffective(l.siteId, ModuleKey.CONNECT))) connect.push('Saveful Connect is not switched on for this site.');
      else if (l.site.latitude === null || l.site.longitude === null) connect.push('Add the location of this site first.');
    }
    const option = (key: SellMoreLeftoverKey, reasons: string[]) => ({ key, available: reasons.length === 0, reasons });
    return [option(K.SELL_AGAIN, again), { ...option(K.SAVERS, savers), sites: sites.map((s) => ({ id: s.id, name: s.name ?? s.organisationName })) }, option(K.CONNECT, connect), option(K.RECORD, nothing)];
  }

  /** The sites the public could collect from, the stock's own site first. */
  private async saversSites(caller: SellMoreCaller, l: ListingRow): Promise<{ sites: Site[]; reason: string }> {
    if (process.env.SAVERS_ENABLED !== 'true') return { sites: [], reason: 'Saveful Savers isn’t available yet.' };
    const rows = await this.prisma.site.findMany({
      where: { organisationId: l.organisationId, isActive: true, ...(caller.reach === null ? {} : { id: { in: caller.reach } }) },
      select: { id: true, name: true, organisationName: true },
      orderBy: { id: 'asc' },
      take: 200,
    });
    const sorted = [...rows.filter((s) => s.id === l.siteId), ...rows.filter((s) => s.id !== l.siteId)].slice(0, MAX_SITES);
    const results = await Promise.all(sorted.map((s) => this.saversProblem(l.organisationId, s.id)));
    return { sites: sorted.filter((_, i) => results[i] === null), reason: results[0] ?? 'Switch on Saveful Savers for a site first.' };
  }

  /** Savers switched on for the site, its terms accepted and payouts ready; null when it can sell. */
  private async saversProblem(organisationId: number, siteId: number): Promise<string | null> {
    try {
      await this.activation.assertCanList(organisationId, siteId);
      return null;
    } catch (err) {
      if (err instanceof HttpException) return messageOf(err);
      throw err;
    }
  }

  /** Recalled or removed stock can only be recorded. */
  private async stopped(db: PrismaService | Tx, l: ListingRow): Promise<string | null> {
    if (await isRecalled(db, l)) return 'This batch has been recalled. Record what happens to it.';
    return l.status === S.REMOVED ? 'This listing was removed by Saveful. Record what happens to the stock.' : null;
  }

  // ─── Sell Again (R-SM-LEFT-02) ───────────────────────────────────────────

  async sellAgain(caller: SellMoreCaller, publicId: string, dto: SellAgainDto, req: SellMoreRequest) {
    this.access.requirePerson(caller, 'SELLER');
    await this.access.requireSeller(caller.organisationId);
    const found = await this.listings.own(caller, publicId);
    const market = await this.settings.market(found.site.marketCode, this.clock.now());
    const id = await this.tx.once(req, caller.organisationId, 'leftover.sell-again', { publicId, ...dto }, async (tx, after) => {
      const l = await this.lockLeft(tx, found.id);
      await this.assertUsable(tx, l);
      if (l.product.archivedAt) throw sellMoreError('NOT_AVAILABLE', 'This product has been archived.');
      const units = this.unitsOf(dto.quantity, l);
      await this.takeOff(tx, after, l, units, caller.userId, 'SELL_AGAIN');
      const today = this.today(l);
      const until = l.availableUntil && l.availableUntil > today ? l.availableUntil : null;
      const minimumOrderMinor = Math.max(l.minimumOrderMinor, market.settings.minimumOrderMinor);
      const draft = await tx.sellMoreListing.create({
        data: {
          organisationId: l.organisationId,
          siteId: l.siteId,
          productId: l.productId,
          lotId: l.lotId,
          sourceListingId: l.id,
          rootListingId: l.rootListingId ?? l.id,
          marketCode: market.code,
          currency: market.currency,
          ...this.listings.copies({ ...l.lot, product: l.product }),
          state: l.state,
          step: 2,
          foodUse: l.foodUse,
          totalUnits: units,
          buyersCan: l.buyersCan,
          minimumOrderMinor,
          comparisonType: l.comparisonType,
          comparisonFormat: l.comparisonFormat,
          comparisonPriceMinor: l.comparisonPriceMinor,
          // Asked again: the comparison must still be true today.
          genuineConfirmed: false,
          savingHiddenAt: l.savingHiddenAt,
          availableFrom: today,
          availableUntil: until,
          ...this.listings.instants(l.site, today, until),
          pickupDays: l.pickupDays,
          pickupFrom: l.pickupFrom,
          pickupTo: l.pickupTo,
          deliveryMethods: l.deliveryMethods,
          freightPaidBy: l.freightPaidBy,
          loadingNotes: l.loadingNotes,
          buyerStates: l.buyerStates,
          hideSellerName: l.hideSellerName,
          hiddenDescription: l.hiddenDescription,
          resaleLimits: l.resaleLimits,
          createdByUserId: caller.userId,
          formats: {
            create: l.formats
              // A whole-lot price is for one exact quantity.
              .filter((f) => f.format !== F.WHOLE_LOT || units === l.totalUnits)
              .map((f) => ({ format: f.format, enabled: f.enabled, priceMinor: f.priceMinor, minQuantity: f.minQuantity, multipleOf: f.multipleOf, status: SellMoreFormatStatus.ACTIVE, pricedUnits: f.format === F.WHOLE_LOT ? units : null })),
          },
        },
      });
      await this.lifecycle.event(tx, draft.id, 'CREATED', caller.userId, { from: l.publicId });
      await tx.sellMoreLeftover.create({
        data: { listingId: l.id, key: K.SELL_AGAIN, status: SellMoreLeftoverStatus.DONE, units, weightKg: weightKg(units, l.netWeightKg), newListingId: draft.id, createdByUserId: caller.userId, doneAt: this.clock.now() },
      });
      return draft.publicId;
    });
    return this.listings.get(caller, id);
  }

  // ─── Savers (R-SM-LEFT-03) ───────────────────────────────────────────────

  /** Nothing moves yet: the answer fills in the Savers form, and its token ties that draft to this stock. */
  async toSavers(caller: SellMoreCaller, publicId: string, dto: LeftoverToSaversDto, req: SellMoreRequest) {
    this.access.requirePerson(caller, 'SELLER');
    const found = await this.listings.own(caller, publicId);
    await this.access.requireSite(caller, dto.siteId);
    if (!dto.retailLabelsConfirmed) throw sellMoreError('DECLARATION_REQUIRED', 'Confirm that every pack has a full retail label.');
    if (found.resaleLimits.length && !dto.resaleLimitConfirmed) throw sellMoreError('RESALE_LIMIT_REQUIRED', 'This stock was listed with a resale limit. Confirm that it may be sold to the public.', { resaleLimits: found.resaleLimits });
    const problem = process.env.SAVERS_ENABLED === 'true' ? await this.saversProblem(found.organisationId, dto.siteId) : 'Saveful Savers isn’t available yet.';
    const rowId = await this.tx.once(req, caller.organisationId, 'leftover.savers', { publicId, ...dto }, async (tx) => {
      if (problem) throw sellMoreError('NOT_AVAILABLE', problem);
      const l = await this.lockLeft(tx, found.id);
      await this.assertUsable(tx, l);
      this.assertForPeople(l);
      const each = dto.format === 'CARTON' ? l.unitsPerCarton : 1;
      if (!each) throw sellMoreError('PACKAGING_REQUIRED');
      this.assertLeft(l, dto.units);
      if (dto.units % each) throw sellMoreError('INVALID_QUANTITY', `Choose full cartons of ${each}.`);
      if (dto.units / each > MAX_LISTING_QUANTITY) throw sellMoreError('INVALID_QUANTITY', `One Savers listing can have up to ${MAX_LISTING_QUANTITY} items. List the rest separately.`);
      const row = await tx.sellMoreLeftover.create({
        data: { listingId: l.id, key: K.SAVERS, units: dto.units, unitsEach: each, weightKg: weightKg(dto.units, l.netWeightKg), prefillToken: randomUUID(), createdByUserId: caller.userId },
      });
      return row.publicId;
    });
    const row = await this.prisma.sellMoreLeftover.findUniqueOrThrow({ where: { publicId: rowId } });
    const l = await this.listings.own(caller, publicId);
    const single = row.unitsEach === 1;
    // Stock is counted in single products, so a carton is listed without the product; its weight is then not known.
    const product = single && !l.product.archivedAt && (l.product.scope === ProductScope.ORG || l.product.siteId === dto.siteId) ? l.product.publicId : null;
    return {
      prefillToken: row.prefillToken,
      saversListing: {
        kind: ProductKind.ITEM,
        siteId: dto.siteId,
        ...(product ? { productId: product } : {}),
        name: (single ? l.title : `${l.title}, carton of ${row.unitsEach}`).slice(0, 120),
        description: l.product.description ?? l.title,
        categoryKey: l.categoryKey,
        foodType: l.product.foodType,
        imageUrl: l.imageUrl,
        allergens: l.allergens,
        storage: l.storage,
        quantityTotal: row.units / row.unitsEach,
        foodDateType: l.foodDateType,
        foodDate: dateOnly(l.foodDate),
        batchNumber: l.batchNumber,
      },
    };
  }

  async linkDraft(tx: Tx, x: Parameters<LeftoverHandoff['linkDraft']>[1]): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "sell_more_leftovers" WHERE "prefillToken" = ${x.token} FOR UPDATE`;
    const row = await tx.sellMoreLeftover.findUnique({ where: { prefillToken: x.token }, include: { listing: { select: { organisationId: true } } } });
    if (!row || row.listing.organisationId !== x.organisationId) throw sellMoreError('NOT_FOUND', 'This stock can’t be found. Start again from your leftover stock.');
    // The same token again is fine only when its first draft was deleted.
    const earlier = row.saversListingId ? await tx.saversListing.findUnique({ where: { id: row.saversListingId }, select: { id: true } }) : null;
    if (row.status !== SellMoreLeftoverStatus.PENDING || earlier) throw sellMoreError('WRONG_STATUS', 'This stock already has a Savers listing. Open that draft, or start again from your leftover stock.');
    await tx.sellMoreLeftover.update({ where: { id: row.id }, data: { saversListingId: x.saversListingId } });
  }

  async publishing(tx: Tx, x: Parameters<LeftoverHandoff['publishing']>[1]): Promise<void> {
    const row = await tx.sellMoreLeftover.findUnique({ where: { saversListingId: x.saversListingId } });
    if (!row || row.status !== SellMoreLeftoverStatus.PENDING) return;
    const { productId, siteId } = await tx.sellMoreListing.findUniqueOrThrow({ where: { id: row.listingId }, select: { productId: true, siteId: true } });
    // Two sites: their balances are always locked in the same order.
    for (const id of [...new Set([siteId, x.siteId])].sort((a, b) => a - b)) await this.stock.lock(productId, id, tx);
    const l = await this.lockLeft(tx, row.listingId);
    await this.assertUsable(tx, l);
    this.assertForPeople(l);
    const units = x.quantity * row.unitsEach;
    this.assertLeft(l, units);
    await this.takeOff(tx, null, l, units, x.userId, 'SAVERS', true);
    // The same product at the same site stays on the shelf: Savers reserves it next. Anything else leaves this balance.
    const same = x.productId === l.productId;
    if (!same || x.siteId !== l.siteId) {
      const ref = { type: LEFTOVER_OUTCOME, id: row.publicId };
      await this.stock.adjustIfTracked(l.productId, l.siteId, -units, ref, x.userId, tx);
      if (same) await this.stock.adjustIfTracked(l.productId, x.siteId, units, ref, x.userId, tx);
    }
    await tx.sellMoreLeftover.update({ where: { id: row.id }, data: { units, weightKg: weightKg(units, l.netWeightKg), status: SellMoreLeftoverStatus.DONE, doneAt: this.clock.now() } });
  }

  // ─── Donate (R-SM-LEFT-04) ───────────────────────────────────────────────

  /**
   * As a Savers donation: the Connect listing is made first (its own checks and charity messages), then the units move and
   * the two are linked. If the units were taken meanwhile, the Connect listing is cancelled again.
   */
  async donate(caller: SellMoreCaller, user: Jwtpayload, publicId: string, dto: LeftoverDonateDto, req: SellMoreRequest): Promise<{ foodListingId: number }> {
    this.access.requirePerson(caller, 'SELLER');
    const key = `sell-more-donate:${publicId.slice(0, 64)}:${idempotencyKeyOf(req)}`;
    const l = await this.listings.own(caller, publicId);
    const earlier = await this.prisma.idempotencyKey.findUnique({ where: { key } });
    if (earlier?.userId === user.sub && earlier.resultId !== null) {
      const linked = await this.prisma.sellMoreLeftover.findUnique({ where: { foodListingId: earlier.resultId } });
      if (linked?.listingId === l.id) return { foodListingId: earlier.resultId };
    }
    if (!dto.declarationAccepted) throw sellMoreError('DECLARATION_REQUIRED', 'Confirm that the food is safe and the details are right.');
    this.assertEnded(l);
    await this.assertUsable(this.prisma, l);
    this.assertForPeople(l);
    this.assertLeft(l, dto.units);
    if (!(await this.modules.isEffective(l.siteId, ModuleKey.CONNECT))) throw sellMoreError('NOT_AVAILABLE', 'Saveful Connect is not switched on for this site.');
    if (l.site.latitude === null || l.site.longitude === null) throw sellMoreError('NOT_AVAILABLE', 'Add the location of this site first.');
    const now = this.clock.now();
    if (dto.pickupBy <= dto.pickupFrom || dto.pickupBy <= now) throw sellMoreError('INVALID_DATES', 'Pick-up must end after it starts, and in the future.');
    const ctx = await this.saversListings.siteContext(l.siteId, now);
    const foodDate = dateOnly(l.foodDate);
    const goodUntil = foodDate ? useByInstant(foodDate, null, ctx.timezone, ctx.settings.dateRules) : null;
    if (l.foodDateType === FoodDateType.USE_BY && goodUntil && dto.pickupBy > goodUntil) throw sellMoreError('INVALID_DATES', 'Pick-up must end before the use-by date.');

    const label = new Map(allergenOptions(ctx.settings.allergenLabels).map((a) => [a.key, a.label]));
    const offer: CreateFoodListingDto = {
      siteId: l.siteId,
      listingType: FoodListingType.HUMAN,
      pickupAddress: l.site.address,
      pickupPostcode: l.site.postcode ?? undefined,
      pickupLat: l.site.latitude,
      pickupLng: l.site.longitude,
      bestBefore: (goodUntil ?? dto.pickupBy).toISOString(),
      pickupFromTime: dto.pickupFrom.toISOString(),
      pickupByTime: dto.pickupBy.toISOString(),
      needsRefrigeration: l.storage === StorageKind.CHILLED,
      needsFreezer: l.storage === StorageKind.FROZEN,
      needsAmbient: l.storage === StorageKind.AMBIENT,
      isSafeForDonation: true,
      allergens: l.allergens.map((a) => label.get(a) ?? a),
      collectionNotes: l.loadingNotes ?? undefined,
      photoUrls: l.imageUrl ? [l.imageUrl] : [],
      foodItems: [{ name: `${l.title} (${quantity(dto.units, l).label})`, totalQtyKg: dto.weightKg, unit: 'kg', category: SAVERS_CATEGORIES.find((c) => c.key === l.categoryKey)?.label ?? l.categoryKey }],
    };
    const connect = await this.foodListings.createListing(user, offer, undefined, key);
    if (!connect) throw sellMoreError('NOT_AVAILABLE');
    const foodListingId = connect.id;
    try {
      await this.tx.run(async (tx, after) => {
        const locked = await this.lockLeft(tx, l.id);
        if (await tx.sellMoreLeftover.findUnique({ where: { foodListingId } })) return;
        if (connect.status === ListingStatus.CANCELLED) throw sellMoreError('INSUFFICIENT_STOCK', null, { available: quantity(available(locked), locked) });
        await this.assertUsable(tx, locked);
        this.assertLeft(locked, dto.units);
        await this.takeOff(tx, after, locked, dto.units, caller.userId, 'CONNECT', true);
        const offered = await this.stock.allocate({ productId: locked.productId, siteId: locked.siteId, pathway: Pathway.CONNECT, units: dto.units, source: { type: CONNECT_SOURCE, id: String(foodListingId) }, actorUserId: caller.userId }, tx);
        await this.stock.consume(offered.id, { movementType: StockMovementType.DONATED, actorUserId: caller.userId }, tx);
        await tx.sellMoreLeftover.create({
          data: { listingId: locked.id, key: K.CONNECT, status: SellMoreLeftoverStatus.DONE, units: dto.units, weightKg: new Prisma.Decimal(dto.weightKg), foodListingId, createdByUserId: caller.userId, doneAt: this.clock.now() },
        });
      });
    } catch (err) {
      // Never cancel a Connect listing that an earlier request already linked.
      const linked = await this.prisma.sellMoreLeftover.findUnique({ where: { foodListingId } }).catch(() => null);
      if (linked) return { foodListingId };
      await this.foodListings.cancelListing(user, foodListingId).catch((e: Error) => this.logger.error(`Could not cancel Connect listing ${foodListingId} after a failed donation: ${e.message}`));
      throw err;
    }
    return { foodListingId };
  }

  // ─── Record (R-SM-LEFT-05) ───────────────────────────────────────────────

  async record(caller: SellMoreCaller, publicId: string, dto: LeftoverRecordDto, req: SellMoreRequest) {
    this.access.requirePerson(caller, 'SELLER');
    const found = await this.listings.own(caller, publicId);
    await this.tx.once(req, caller.organisationId, 'leftover.record', { publicId, ...dto }, async (tx, after) => {
      const l = await this.lockLeft(tx, found.id);
      const total = dto.entries.reduce((sum, e) => sum + e.units, 0);
      this.assertLeft(l, total);
      await this.takeOff(tx, after, l, total, caller.userId, 'RECORD', true);
      await this.stock.adjustIfTracked(l.productId, l.siteId, -total, { type: LEFTOVER_OUTCOME, id: l.publicId }, caller.userId, tx);
      const now = this.clock.now();
      for (const e of dto.entries) {
        const kg = weightKg(e.units, l.netWeightKg);
        const row = await tx.sellMoreLeftover.create({
          data: { listingId: l.id, key: K.RECORD, status: SellMoreLeftoverStatus.DONE, units: e.units, weightKg: kg, disposal: e.outcome, note: e.note || null, createdByUserId: caller.userId, doneAt: now },
        });
        await this.outcomes.record(tx, {
          module: ModuleKey.SELL_MORE,
          pathway: DISPOSAL_PATHWAY[e.outcome],
          siteId: l.siteId,
          organisationId: l.organisationId,
          source: { type: LEFTOVER_OUTCOME, id: row.publicId },
          listingId: null,
          units: e.units,
          weightKg: kg,
          occurredAt: now,
        });
      }
      return publicId;
    });
    return this.view(caller, publicId);
  }

  // ─── Shared ──────────────────────────────────────────────────────────────

  private async lockLeft(tx: Tx, listingId: number): Promise<ListingRow> {
    const l = await lockStock(tx, this.stock, listingId);
    this.assertEnded(l);
    return l;
  }

  private assertEnded(l: ListingRow): void {
    if (l.status !== S.ENDED && l.status !== S.REMOVED) throw sellMoreError('LEFTOVER_NOT_READY');
  }

  private async assertUsable(db: PrismaService | Tx, l: ListingRow): Promise<void> {
    const reason = await this.stopped(db, l);
    if (reason) throw sellMoreError('NOT_AVAILABLE', reason);
  }

  private assertForPeople(l: ListingRow): void {
    if (l.foodUse === SellMoreFoodUse.NOT_HUMAN) throw sellMoreError('NOT_AVAILABLE', 'This food isn’t for people, so it can only be sold again or recorded.');
  }

  private assertLeft(l: ListingRow, units: number): void {
    const left = available(l);
    if (units < 1 || units > left) throw sellMoreError('INSUFFICIENT_STOCK', left > 0 ? `Only ${quantity(left, l).label} left.` : 'Nothing is left.', { available: quantity(left, l) });
  }

  private unitsOf(value: unknown, l: ListingRow): number {
    const left = available(l);
    let units: number;
    if (typeof value === 'number') units = value;
    else {
      const q = (value ?? {}) as { format?: SellMoreFormatKey; amount?: number };
      if (!q.format || !Object.values(F).includes(q.format) || !Number.isInteger(q.amount) || (q.amount ?? 0) < 1) throw sellMoreError('INVALID_QUANTITY', 'Choose how much to list again.');
      units = formatUnits(q.format, q.amount ?? 0, l, left);
    }
    if (!Number.isInteger(units)) throw sellMoreError('INVALID_QUANTITY');
    this.assertLeft(l, units);
    return units;
  }

  /** Off the ended listing: back to the lot (Sell Again), or gone from it. */
  private async takeOff(tx: Tx, after: After | null, l: ListingRow, units: number, userId: number, key: string, gone = false): Promise<void> {
    await this.stock.releaseFromSource({ type: LISTING_SOURCE, id: l.publicId }, units, { actorUserId: userId }, tx);
    await tx.stockLot.update({ where: { id: l.lotId }, data: { listedUnits: { decrement: units }, ...(gone ? { movedOutUnits: { increment: units } } : {}), version: { increment: 1 } } });
    await tx.sellMoreListing.update({ where: { id: l.id }, data: { withdrawnUnits: { increment: units } } });
    await this.lifecycle.event(tx, l.id, 'LEFTOVER', userId, { key, units });
    after?.(() => this.live.emit(l.organisationId, 'listing.changed', { listingId: l.publicId, status: l.status }));
  }

  private today(l: ListingRow): Date {
    return localDateAt(l.site.timezone ?? DEFAULT_TIMEZONE, this.clock.now());
  }
}

function messageOf(err: HttpException): string {
  const body = err.getResponse();
  const message = typeof body === 'string' ? body : (body as { message?: string | string[] }).message;
  return (Array.isArray(message) ? message[0] : message) ?? err.message;
}
