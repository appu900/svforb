import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  FoodListingType,
  ListingStatus,
  ModuleKey,
  OutcomePathway,
  Prisma,
  SaversListing,
  SaversListingStatus,
  SaversOrderStatus,
  StockMovementType,
  StorageKind,
  WeightBasis,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { EnterpriseScopeService } from '../../enterprise/services/enterprise-scope.service';
import { CreateFoodListingDto } from '../../foodlisting/dto/food.listing.dto';
import { FoodListingService } from '../../foodlisting/services/food.listing.service';
import { ModuleAccessService } from '../../marketplace-core/modules/module-access.service';
import { estimatedWeight, OUTCOME_SOURCE, OutcomeService } from '../../marketplace-core/outcomes/outcome.service';
import { SAVERS_TERMS_VERSION } from '../activation/activation.constants';
import { ActivationService } from '../activation/activation.service';
import { ProductAccessPolicy, ProductCaller } from '../products/product-access';
import { SaversClock } from '../savers-clock';
import {
  connectModuleOff,
  declarationRequired,
  insufficientStock,
  invalidWindow,
  remainingNotEligible,
  termsRequired,
} from '../savers.errors';
import { StockService } from '../stock/stock.service';
import { allergenOptions, SAVERS_CATEGORIES } from '../taxonomy.constants';
import { isFinal, remaining, statusAtPublish, useByInstant, validateFoodDate, validateNotOver } from './listing.rules';
import { LISTING_STOCK_SOURCE } from './listings.constants';
import { SaversCloseListingDto, SaversDonateListingDto, SaversRelistListingDto } from './listings.dto';
import { ListingsQueue } from './listings.queue';
import {
  AfterCommit,
  draftOf,
  eventView,
  LISTING_DECLARATION_TEXT,
  LISTING_EVENT,
  ListingDraft,
  ListingsService,
  runAfter,
  SaversListingDetail,
  toColumns,
} from './listings.service';

type Tx = Prisma.TransactionClient;

/** StockAllocation / StockMovement reference of a donation: the Connect listing it became. */
export const CONNECT_LINK_STOCK_SOURCE = 'SAVERS_CONNECT_LINK';

/** R-CON-01 wording, stored with each donation's declaration. */
export const DONATION_DECLARATION_TEXT =
  'I confirm this food, its quantity and weight, and the collection details are correct, and the food is fresh, safe to eat and not set aside for a paid order.';

/** CONTRACT B.3 `GET /savers/listings/:id/remaining` (B16). */
export interface SaversRemaining {
  remaining: number;
  eligibleForRelist: boolean;
  eligibleForDonate: boolean;
  noShowUnits: number;
}

const CLOSE_PATHWAY: Record<SaversCloseListingDto['outcome'], OutcomePathway> = {
  DISCARDED: OutcomePathway.DISCARDED,
  WITHDRAWN_TO_RETAIL: OutcomePathway.WITHDRAWN_TO_RETAIL,
  OTHER: OutcomePathway.OTHER_UNCONFIRMED,
};

/** Units taken for one B16 action: remaining units first, then confirmed no-show units. */
interface Take {
  fromRemaining: number;
  fromNoShow: number;
}

/**
 * B16 remaining food (SPEC §10.1): what is left on a listing, and the three ways to move it on: relist (R-LST-22),
 * donate through Saveful Connect (R-CON-01/02) and close ("No Longer Available").
 *
 * Remaining units are `quantityTotal − sold − reserved − withdrawn`. No-show units (lines of NO_SHOW orders) join
 * only when the retailer confirms the food is still there and safe (`noShowUnitsConfirmed`); each is used once
 * (`quantityNoShowReleased`). Purchased food that was collected or is awaiting collection is never offered.
 * Moving remaining units adds them to `quantityWithdrawn`, so remaining goes down the same way withdraw does.
 *
 * Outcomes (R-MFC-01): a relist writes none (the new listing's food is still the root's food); a donation is counted
 * when a charity collects it (DonationOutcomeService); close writes one outcome for the units it takes.
 */
@Injectable()
export class RemainingService {
  private readonly logger = new Logger(RemainingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProductAccessPolicy,
    private readonly listings: ListingsService,
    private readonly activation: ActivationService,
    private readonly stock: StockService,
    private readonly modules: ModuleAccessService,
    private readonly foodListings: FoodListingService,
    private readonly outcomes: OutcomeService,
    private readonly enterprise: EnterpriseScopeService,
    private readonly queue: ListingsQueue,
    private readonly clock: SaversClock,
  ) {}

  // ─── Read ──────────────────────────────────────────────────────────────────

  async remaining(caller: ProductCaller, publicId: string): Promise<SaversRemaining> {
    const listing = await this.listings.findVisible(caller, publicId);
    const now = this.clock.now();
    const left = remaining(listing);
    const noShowUnits = await this.noShowAvailable(this.prisma, listing);
    const any = movable(listing) && left + noShowUnits > 0;
    return {
      remaining: left,
      eligibleForRelist: any && listing.collectionEnd.getTime() <= now.getTime(),
      eligibleForDonate: any && (await this.modules.isEffective(listing.siteId, ModuleKey.CONNECT)),
      noShowUnits,
    };
  }

  // ─── Relist (R-LST-22) ─────────────────────────────────────────────────────

  /**
   * A new listing for food left after the window, created and published in one transaction with a fresh declaration.
   * Food details come from the ended listing; price, quantity, window and food date from the body. The new listing
   * carries `relistOfId` and the chain's root, so reporting counts the root's units once.
   */
  async relist(caller: ProductCaller, publicId: string, dto: SaversRelistListingDto): Promise<SaversListingDetail> {
    if (dto.declarationAccepted !== true) throw declarationRequired();
    if (dto.termsVersion !== SAVERS_TERMS_VERSION) throw termsRequired({ termsVersion: SAVERS_TERMS_VERSION });
    const source = await this.listings.findVisible(caller, publicId);
    await this.access.assertCanWriteSite(caller, source.siteId);
    const now = this.clock.now();
    assertMovable(source);
    if (source.collectionEnd.getTime() > now.getTime()) {
      throw remainingNotEligible('Relist once the collection window has ended.', { collectionEnd: source.collectionEnd.toISOString() });
    }
    await this.activation.assertCanList(source.organisationId, source.siteId);

    const ctx = await this.listings.siteContext(source.siteId, now);
    const draft: ListingDraft = {
      ...draftOf(source),
      referencePriceMinor: dto.referencePriceMinor,
      saverPriceMinor: dto.saverPriceMinor,
      quantityTotal: dto.quantityTotal,
      maxPerCustomer: source.maxPerCustomer === null ? null : Math.min(source.maxPerCustomer, dto.quantityTotal),
      availableFrom: dto.availableFrom ?? now,
      collectionStart: dto.collectionStart,
      collectionEnd: dto.collectionEnd,
      foodDateType: dto.foodDateType,
      foodDate: dto.foodDate ?? null,
      foodDateTime: dto.foodDateTime ?? null,
      saveAsProduct: false,
    };
    this.listings.validateDraft(draft, ctx);
    validateNotOver(draft, now);
    const confirmed = dto.noShowUnitsConfirmed === true;
    this.take(source, await this.noShowAvailable(this.prisma, source), dto.quantityTotal, confirmed);
    const snapshot = await this.enterprise.snapshotForSite(source.siteId);

    const after: AfterCommit = [];
    const created = await this.prisma.$transaction(async (tx) => {
      const locked = await this.listings.lock(tx, source.id);
      assertMovable(locked);
      const noShowTotal = await this.noShowTotal(tx, locked.id);
      const take = this.take(locked, noShowTotal - locked.quantityNoShowReleased, dto.quantityTotal, confirmed);
      await this.freeStock(tx, locked, dto.quantityTotal, noShowTotal, StockMovementType.RELISTED, caller.userId);
      if (locked.productId === null) await this.listings.releaseStock(tx, locked, dto.quantityTotal, StockMovementType.RELISTED, caller.userId);
      const sourceAfter = await this.moveOff(tx, locked, take);

      const status = statusAtPublish(draft.availableFrom, now);
      const row = await tx.saversListing.create({
        data: {
          ...toColumns(draft),
          organisationId: locked.organisationId,
          siteId: locked.siteId,
          productId: locked.productId,
          currency: ctx.currency,
          createdByUserId: caller.userId,
          ...snapshot,
          relistOfId: locked.id,
          rootListingId: locked.rootListingId ?? locked.id,
          status,
          publishedAt: now,
          ...(status === SaversListingStatus.LIVE ? { firstLiveAt: now } : {}),
          version: 1,
        },
      });
      if (row.productId !== null) {
        await this.stock.allocate(
          {
            productId: row.productId,
            siteId: row.siteId,
            pathway: 'SAVERS',
            units: row.quantityTotal,
            source: { type: LISTING_STOCK_SOURCE, id: row.publicId },
            actorUserId: caller.userId,
          },
          tx,
        );
        await tx.product.update({ where: { id: row.productId }, data: { lastListedAt: now } });
      }
      await tx.$executeRaw`
        UPDATE "savers_listings" l
        SET "location" = COALESCE(
          s."location",
          CASE WHEN s."latitude" IS NOT NULL AND s."longitude" IS NOT NULL
               THEN ST_SetSRID(ST_MakePoint(s."longitude", s."latitude"), 4326)::geography END)
        FROM "sites" s
        WHERE l."id" = ${row.id} AND s."id" = l."siteId"`;
      await tx.listingDeclaration.create({
        data: {
          listingId: row.id,
          userId: caller.userId,
          kind: 'RELIST',
          termsVersion: dto.termsVersion,
          text: LISTING_DECLARATION_TEXT,
          acceptedAt: now,
        },
      });
      await this.listings.event(tx, row.id, LISTING_EVENT.CREATED, caller.userId, null, {
        ...eventView(row),
        relistOf: locked.publicId,
      });
      await this.listings.event(tx, row.id, LISTING_EVENT.PUBLISHED, caller.userId, { status: SaversListingStatus.DRAFT }, eventView(row));
      await this.listings.event(tx, locked.id, LISTING_EVENT.RELISTED, caller.userId, quantities(locked), {
        ...quantities(sourceAfter),
        ...take,
        relistedAs: row.publicId,
      });
      if (status === SaversListingStatus.LIVE) await this.listings.publishedEvent(tx, row, now);
      after.push(() => this.queue.schedule(row, now));
      this.listings.emitAfter(after, sourceAfter);
      this.listings.emitAfter(after, row);
      return row;
    });
    await runAfter(after, this.logger);
    return this.listings.detail(created);
  }

  // ─── Donate (R-CON-01/02) ──────────────────────────────────────────────────

  /**
   * Creates a real Saveful Connect listing through FoodListingService.createListing (its own validations, cache,
   * queue and charity notifications), then moves the units off the Savers listing and links the two. If the units
   * were taken meanwhile, the Connect listing is cancelled and the call fails with SAVERS_INSUFFICIENT_STOCK. The
   * Idempotency-Key makes a retry return the same Connect listing.
   */
  async donate(
    caller: ProductCaller,
    user: Jwtpayload,
    publicId: string,
    dto: SaversDonateListingDto,
    idempotencyKey: string,
  ): Promise<{ foodListingId: number }> {
    if (dto.declarationAccepted !== true) throw declarationRequired();
    const listing = await this.listings.findVisible(caller, publicId);
    await this.access.assertCanWriteSite(caller, listing.siteId);
    const connectKey = `savers-donate:${listing.publicId}:${idempotencyKey}`;
    // A retry of a donation that went through returns it, even when no units are left now.
    const earlier = await this.prisma.idempotencyKey.findUnique({ where: { key: connectKey } });
    if (earlier?.userId === user.sub && earlier.resultId !== null) {
      const linked = await this.prisma.saversConnectLink.findUnique({ where: { foodListingId: earlier.resultId } });
      if (linked?.saversListingId === listing.id) return { foodListingId: linked.foodListingId };
    }
    if (!(await this.modules.isEffective(listing.siteId, ModuleKey.CONNECT))) throw connectModuleOff({ module: 'CONNECT' });
    assertMovable(listing);
    const now = this.clock.now();
    if (dto.pickupBy.getTime() <= dto.pickupFrom.getTime()) throw invalidWindow('Pick-up must end after it starts.');
    if (dto.pickupBy.getTime() <= now.getTime()) throw invalidWindow('Pick-up must end in the future.');

    const ctx = await this.listings.siteContext(listing.siteId, now);
    const food = draftOf(listing);
    validateFoodDate(food, { collectionEnd: dto.pickupBy }, ctx.timezone, ctx.settings.dateRules);
    const confirmed = dto.noShowUnitsConfirmed === true;
    this.take(listing, await this.noShowAvailable(this.prisma, listing), dto.units, confirmed);
    const product =
      listing.productId === null
        ? null
        : await this.prisma.product.findUnique({ where: { id: listing.productId }, select: { netWeightKg: true } });
    const weight =
      dto.weightKg !== undefined
        ? new Prisma.Decimal(dto.weightKg)
        : estimatedWeight(product?.netWeightKg ?? null, dto.units);
    if (weight === null || weight.lte(0)) {
      throw new BadRequestException('weightKg is required: this food has no known net weight.');
    }

    const site = await this.prisma.site.findUniqueOrThrow({
      where: { id: listing.siteId },
      select: { address: true, postcode: true, latitude: true, longitude: true },
    });
    if (site.latitude === null || site.longitude === null) {
      throw new BadRequestException('Add the site location before donating through Saveful Connect.');
    }
    const allergenLabel = new Map(allergenOptions(ctx.settings.allergenLabels).map((a) => [a.key, a.label]));
    const kg = Number(weight.toFixed(3));
    const offer: CreateFoodListingDto = {
      siteId: listing.siteId,
      listingType: FoodListingType.HUMAN,
      pickupAddress: site.address,
      pickupPostcode: site.postcode ?? undefined,
      pickupLat: site.latitude,
      pickupLng: site.longitude,
      bestBefore: (food.foodDate === null
        ? dto.pickupBy
        : useByInstant(food.foodDate, food.foodDateTime, ctx.timezone, ctx.settings.dateRules)
      ).toISOString(),
      pickupFromTime: dto.pickupFrom.toISOString(),
      pickupByTime: dto.pickupBy.toISOString(),
      needsRefrigeration: listing.storage === StorageKind.CHILLED,
      needsFreezer: listing.storage === StorageKind.FROZEN,
      needsAmbient: listing.storage === StorageKind.AMBIENT,
      isSafeForDonation: true,
      allergens: listing.allergens.map((a) => allergenLabel.get(a) ?? a),
      collectionNotes: listing.instructions ?? undefined,
      photoUrls: listing.imageUrl ? [listing.imageUrl] : [],
      foodItems: [
        {
          name: listing.name,
          totalQtyKg: kg,
          unit: 'kg',
          category:
            listing.customCategory ??
            SAVERS_CATEGORIES.find((c) => c.key === listing.categoryKey)?.label ??
            listing.categoryKey,
        },
      ],
    };
    const connect = await this.foodListings.createListing(user, offer, undefined, connectKey);
    const foodListingId = connect!.id;

    const outcome = await this.prisma
      .$transaction(async (tx) => {
        const locked = await this.listings.lock(tx, listing.id);
        const linked = await tx.saversConnectLink.findUnique({ where: { foodListingId } });
        if (linked) return { replay: true as const };
        if (connect!.status === ListingStatus.CANCELLED) throw insufficientStock({ listingId: locked.publicId, available: 0 });
        assertMovable(locked);
        const noShowTotal = await this.noShowTotal(tx, locked.id);
        const take = this.take(locked, noShowTotal - locked.quantityNoShowReleased, dto.units, confirmed);
        await this.freeStock(tx, locked, dto.units, noShowTotal, StockMovementType.WITHDRAWN, caller.userId);
        if (locked.productId === null) {
          await this.listings.releaseStock(tx, locked, dto.units, StockMovementType.DONATED, caller.userId);
        } else {
          // Offered to Connect and gone from stock on hand at once (StockMovement DONATED).
          const allocation = await this.stock.allocate(
            {
              productId: locked.productId,
              siteId: locked.siteId,
              pathway: 'CONNECT',
              units: dto.units,
              source: { type: CONNECT_LINK_STOCK_SOURCE, id: String(foodListingId) },
              actorUserId: caller.userId,
            },
            tx,
          );
          await this.stock.consume(allocation.id, { movementType: StockMovementType.DONATED, actorUserId: caller.userId }, tx);
        }
        const updated = await this.moveOff(tx, locked, take);
        await tx.saversConnectLink.create({
          data: { saversListingId: locked.id, foodListingId, units: dto.units, weightKg: weight, createdByUserId: caller.userId },
        });
        await tx.listingDeclaration.create({
          data: {
            listingId: locked.id,
            userId: caller.userId,
            kind: 'DONATE',
            termsVersion: SAVERS_TERMS_VERSION,
            text: DONATION_DECLARATION_TEXT,
            acceptedAt: now,
          },
        });
        await this.listings.event(tx, locked.id, LISTING_EVENT.DONATED, caller.userId, quantities(locked), {
          ...quantities(updated),
          ...take,
          foodListingId,
          weightKg: weight.toFixed(3),
        });
        const effects: AfterCommit = [];
        if (!isFinal(locked.status)) await this.listings.onRemainingChanged(tx, updated, remaining(locked), remaining(updated), effects);
        else this.listings.emitAfter(effects, updated);
        return { replay: false as const, effects };
      })
      .catch(async (err: unknown) => {
        // Never cancel a Connect listing that an earlier request already linked (a failed replay).
        const linked = await this.prisma.saversConnectLink.findUnique({ where: { foodListingId } }).catch(() => null);
        if (!linked) {
          await this.foodListings.cancelListing(user, foodListingId).catch((e: Error) =>
            this.logger.error(`Could not cancel Connect listing ${foodListingId} after a failed donation: ${e.message}`),
          );
        }
        throw err;
      });
    if (!outcome.replay) await runAfter(outcome.effects, this.logger);
    return { foodListingId };
  }

  // ─── Close ("No Longer Available") ─────────────────────────────────────────

  /**
   * Takes every remaining unit (and confirmed no-show units) off the listing, ends it if it is still open, and records
   * one outcome for them: DISCARDED, WITHDRAWN_TO_RETAIL, or OTHER_UNCONFIRMED for OTHER. Units go back to "not listed".
   */
  async close(caller: ProductCaller, publicId: string, dto: SaversCloseListingDto): Promise<SaversListingDetail> {
    const listing = await this.listings.findVisible(caller, publicId);
    await this.access.assertCanWriteSite(caller, listing.siteId);
    assertMovable(listing);
    const now = this.clock.now();
    const confirmed = dto.noShowUnitsConfirmed === true;

    const after: AfterCommit = [];
    const closed = await this.prisma.$transaction(async (tx) => {
      const locked = await this.listings.lock(tx, listing.id);
      assertMovable(locked);
      const noShowTotal = await this.noShowTotal(tx, locked.id);
      const noShow = confirmed ? noShowTotal - locked.quantityNoShowReleased : 0;
      const units = remaining(locked) + noShow;
      if (units === 0) throw insufficientStock({ listingId: locked.publicId, available: 0 });
      const take = this.take(locked, noShowTotal - locked.quantityNoShowReleased, units, confirmed);
      await this.freeStock(tx, locked, units, noShowTotal, StockMovementType.WITHDRAWN, caller.userId);
      if (locked.productId === null) await this.listings.releaseStock(tx, locked, units, StockMovementType.WITHDRAWN, caller.userId);
      let updated = await this.moveOff(tx, locked, take);
      if (!isFinal(locked.status)) {
        const anySold = updated.quantitySold + updated.quantityReserved > 0;
        updated = await tx.saversListing.update({
          where: { id: locked.id },
          data: {
            status: anySold ? SaversListingStatus.ENDED : SaversListingStatus.WITHDRAWN,
            pausedReason: null,
            endedAt: now,
          },
        });
      }
      const event = await tx.listingEvent.create({
        data: {
          listingId: locked.id,
          type: LISTING_EVENT.CLOSED,
          actorUserId: caller.userId,
          before: { ...quantities(locked), status: locked.status },
          after: { ...quantities(updated), status: updated.status, ...take, outcome: dto.outcome, note: dto.note ?? null },
        },
      });
      const product =
        locked.productId === null
          ? null
          : await tx.product.findUnique({ where: { id: locked.productId }, select: { netWeightKg: true } });
      const weightKg = estimatedWeight(product?.netWeightKg ?? null, units);
      await this.outcomes.record(tx, {
        module: ModuleKey.SAVERS,
        pathway: CLOSE_PATHWAY[dto.outcome],
        siteId: locked.siteId,
        organisationId: locked.organisationId,
        source: { type: OUTCOME_SOURCE.LISTING_CLOSE, id: String(event.id) },
        listingId: locked.id,
        units,
        weightKg,
        weightBasis: weightKg === null ? WeightBasis.UNKNOWN : WeightBasis.ESTIMATED,
        occurredAt: now,
      });
      this.listings.emitAfter(after, updated);
      return updated;
    });
    await runAfter(after, this.logger);
    return this.listings.detail(closed);
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  /** Splits `units` into remaining and (when confirmed) no-show units, or 409 SAVERS_INSUFFICIENT_STOCK. */
  private take(l: SaversListing, noShowAvailable: number, units: number, confirmed: boolean): Take {
    const left = remaining(l);
    const available = left + (confirmed ? noShowAvailable : 0);
    if (units > available || available === 0) throw insufficientStock({ listingId: l.publicId, available });
    const fromRemaining = Math.min(units, left);
    return { fromRemaining, fromNoShow: units - fromRemaining };
  }

  /** Remaining units count as withdrawn; no-show units as released, so neither can be moved twice. */
  private moveOff(tx: Tx, l: SaversListing, take: Take): Promise<SaversListing> {
    return tx.saversListing.update({
      where: { id: l.id },
      data: {
        quantityWithdrawn: { increment: take.fromRemaining },
        quantityNoShowReleased: { increment: take.fromNoShow },
        version: { increment: 1 },
      },
    });
  }

  /**
   * Product listings: gives back to "not listed" the units the listing's allocation still holds for this move.
   * The allocation keeps what was sold and is not a no-show, plus reservations; anything above that is free here.
   * Units the listing already gave back (at end or withdraw) are in stock on hand already and need nothing.
   */
  private async freeStock(
    tx: Tx,
    l: SaversListing,
    units: number,
    noShowTotal: number,
    type: StockMovementType,
    actorUserId: number,
  ): Promise<void> {
    if (l.productId === null) return;
    const allocations = await this.listings.allocations(tx, l);
    const held = allocations.reduce((sum, a) => sum + a.units, 0);
    // Collected units already left the allocation (consumed at collection), so they are not held any more.
    const consumed = await tx.stockAllocation.aggregate({
      where: { sourceType: LISTING_STOCK_SOURCE, sourceId: l.publicId },
      _sum: { consumedUnits: true },
    });
    const keep = l.quantitySold - (consumed._sum.consumedUnits ?? 0) - noShowTotal + l.quantityReserved;
    let left = Math.min(units, Math.max(0, held - keep));
    for (const allocation of allocations) {
      if (left === 0) break;
      const n = Math.min(left, allocation.units);
      await this.stock.release(allocation.id, { units: n, actorUserId, movementType: type }, tx);
      left -= n;
    }
  }

  /** Units on this listing's NO_SHOW orders, ever. */
  private async noShowTotal(db: Tx | PrismaService, listingId: number): Promise<number> {
    const agg = await db.saversOrderLine.aggregate({
      where: { listingId, order: { status: SaversOrderStatus.NO_SHOW } },
      _sum: { quantity: true },
    });
    return agg._sum.quantity ?? 0;
  }

  private async noShowAvailable(db: Tx | PrismaService, l: SaversListing): Promise<number> {
    return Math.max(0, (await this.noShowTotal(db, l.id)) - l.quantityNoShowReleased);
  }
}

/** Drafts were never offered and removed listings were taken down by Saveful: nothing to move on. */
function movable(l: SaversListing): boolean {
  return l.status !== SaversListingStatus.DRAFT && l.status !== SaversListingStatus.REMOVED;
}

function assertMovable(l: SaversListing): void {
  if (!movable(l)) {
    throw remainingNotEligible(
      l.status === SaversListingStatus.DRAFT ? 'This listing was never published.' : 'This listing was removed by Saveful.',
      { status: l.status },
    );
  }
}

function quantities(l: SaversListing) {
  return {
    quantityWithdrawn: l.quantityWithdrawn,
    quantityNoShowReleased: l.quantityNoShowReleased,
    remaining: remaining(l),
  };
}
