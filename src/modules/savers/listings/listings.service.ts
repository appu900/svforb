import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  FoodType,
  ModuleKey,
  PauseReason,
  Prisma,
  Product,
  ProductKind,
  ProductScope,
  SaversListing,
  SaversListingStatus,
  StockAllocationStatus,
  StockMovementType,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { EnterpriseScopeService } from '../../enterprise/services/enterprise-scope.service';
import { LeftoverHandoffRegistry } from '../../marketplace-core/handoff/leftover-handoff.registry';
import { FeeService } from '../../marketplace-core/fees/fee.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { MarketSettings } from '../../marketplace-core/markets/market.types';
import { estimateBusinessShare } from '../../marketplace-core/money/allocation';
import { roundHalfUp } from '../../marketplace-core/money/round';
import { OutboxService } from '../../outbox/outbox.service';
import { toSiteRef } from '../site-ref';
import { SAVERS_TERMS_VERSION } from '../activation/activation.constants';
import { ActivationService } from '../activation/activation.service';
import { ProductAccessPolicy, ProductCaller } from '../products/product-access';
import { ProductsService } from '../products/products.service';
import { SAVERS_REALTIME, SaversRealtime } from '../realtime/savers-realtime';
import { SaversClock } from '../savers-clock';
import {
  declarationRequired,
  marketNotLive,
  qtyBelowCommitted,
  termsRequired,
  versionConflict,
} from '../savers.errors';
import { StockService } from '../stock/stock.service';
import { effectiveHours } from '../site-settings/effective-hours';
import { allergenOptions, customCategoryFor } from '../taxonomy.constants';
import {
  collectionHoursWarnings,
  DerivedStatus,
  dateOnly,
  derivedStatus,
  isFinal,
  remaining,
  saving,
  statusAtPublish,
  statusAtResume,
  TAB_STATUSES,
  validateFoodDate,
  validateNotOver,
  validatePrices,
  validateQuantity,
  validateWindow,
} from './listing.rules';
import { LISTING_STOCK_SOURCE } from './listings.constants';
import {
  SaversCreateListingDto,
  SaversListingEstimateDto,
  SaversListingListQueryDto,
  SaversPublishListingDto,
  SaversUpdateListingDto,
} from './listings.dto';
import { ListingsQueue } from './listings.queue';

type Tx = Prisma.TransactionClient;

/** R-LST-07 wording, stored with each declaration. */
export const LISTING_DECLARATION_TEXT =
  'I confirm this listing is accurate, the food is safe and stored correctly, and I accept the Saveful Savers Terms & Conditions.';

/** S14a: the recurring rule's declaration (R-LST-07 for every listing the rule publishes in the next 7 days). */
export const RECURRING_DECLARATION_TEXT =
  'I confirm the listings this recurring rule publishes will be accurate, the food will be safe and stored correctly, and I accept the Saveful Savers Terms & Conditions. I will renew this every 7 days.';

/** Who changed a listing (ListingEvent.actorUserId; null for system jobs). */
export interface ListingActor {
  type: 'USER' | 'ADMIN' | 'SYSTEM';
  userId: number | null;
}

/** Work to run once the transaction has committed (socket emits, job scheduling). */
export type AfterCommit = (() => void | Promise<void>)[];

/** Pause reasons in order of strength: a stronger reason replaces a weaker one, never the other way round. */
const PAUSE_STRENGTH: Record<PauseReason, number> = {
  [PauseReason.BUSINESS]: 0,
  [PauseReason.STORE_CLOSED]: 1,
  [PauseReason.MODULE_OFF]: 2,
  [PauseReason.ADMIN_SUSPENDED]: 3,
};

const PAUSABLE: readonly SaversListingStatus[] = [
  SaversListingStatus.LIVE,
  SaversListingStatus.SCHEDULED,
  SaversListingStatus.SOLD_OUT,
];

export const LISTING_EVENT = {
  CREATED: 'CREATED',
  UPDATED: 'UPDATED',
  PUBLISHED: 'PUBLISHED',
  WENT_LIVE: 'WENT_LIVE',
  PAUSED: 'PAUSED',
  RESUMED: 'RESUMED',
  SOLD_OUT: 'SOLD_OUT',
  RESTOCKED: 'RESTOCKED',
  WITHDRAWN: 'WITHDRAWN',
  ENDED: 'ENDED',
  REMOVED: 'REMOVED',
  // S11 B16
  RELISTED: 'RELISTED',
  DONATED: 'DONATED',
  CLOSED: 'CLOSED',
} as const;

/** CONTRACT B.3 B09 row. */
export interface SaversListingRow {
  id: string;
  siteId: number;
  kind: ProductKind;
  name: string;
  imageUrl: string | null;
  categoryKey: string;
  customCategory: string | null;
  referencePriceMinor: number;
  saverPriceMinor: number;
  currency: string;
  quantityTotal: number;
  sold: number;
  reserved: number;
  withdrawn: number;
  remaining: number;
  availableFrom: string;
  collectionStart: string;
  collectionEnd: string;
  status: SaversListingStatus;
  derivedStatus: DerivedStatus;
  pausedReason: PauseReason | null;
  version: number;
  /** S14a: a recurring draft waiting for POST /savers/listings/:id/confirm */
  awaitingConfirmation: boolean;
}

/** CONTRACT B.3 `GET /savers/listings/:id` (B10). */
export interface SaversListingDetail extends SaversListingRow {
  productId: string | null;
  /** S14a: the recurring rule (public id) that generated this listing */
  recurringRuleId: string | null;
  description: string;
  foodType: FoodType;
  allergens: string[];
  mayContainAllergens: boolean;
  dietary: string[];
  typicalContents: string[];
  storage: string;
  instructions: string | null;
  savingMinor: number;
  savingPct: number;
  maxPerCustomer: number | null;
  batchNumber: string | null;
  foodDateType: string;
  foodDate: string | null;
  foodDateTime: string | null;
  saveAsProduct: boolean;
  publishedAt: string | null;
  endedAt: string | null;
  /** e.g. OUTSIDE_COLLECTION_HOURS (R-LST-03 warns, never blocks) */
  warnings: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SaversListingPage {
  rows: SaversListingRow[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/** The listing fields validated together (create, draft edit, publish). */
export interface ListingDraft {
  kind: ProductKind;
  name: string;
  description: string;
  categoryKey: string;
  customCategory: string | null;
  foodType: FoodType;
  imageUrl: string | null;
  allergens: string[];
  mayContainAllergens: boolean;
  dietary: string[];
  typicalContents: string[];
  storage: SaversListing['storage'];
  instructions: string | null;
  referencePriceMinor: number;
  saverPriceMinor: number;
  quantityTotal: number;
  maxPerCustomer: number | null;
  availableFrom: Date;
  collectionStart: Date;
  collectionEnd: Date;
  foodDateType: SaversListing['foodDateType'];
  foodDate: string | null;
  foodDateTime: string | null;
  batchNumber: string | null;
  saveAsProduct: boolean;
}

export interface SiteContext {
  timezone: string;
  settings: MarketSettings;
  currency: string;
  marketCode: string;
  hours: {
    collectionDays: string[];
    collectionStartTime: string | null;
    collectionEndTime: string | null;
  };
}

/** Fields a published listing may still change (R-LST-30). */
const PUBLISHED_EDITABLE = new Set([
  'saverPriceMinor',
  'quantityTotal',
  'version',
]);

/**
 * Savers listings (SPEC §5.2–§5.7, CONTRACT B.3). Every stock-changing write locks the listing row
 * (`SELECT … FOR UPDATE`) inside one transaction (R-INV-03) and every change writes a ListingEvent (R-LST-34).
 * Lock order is listing → stock balance → stock allocation everywhere.
 */
@Injectable()
export class ListingsService {
  private readonly logger = new Logger(ListingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProductAccessPolicy,
    private readonly activation: ActivationService,
    private readonly markets: MarketSettingsService,
    private readonly fees: FeeService,
    private readonly products: ProductsService,
    private readonly stock: StockService,
    private readonly enterprise: EnterpriseScopeService,
    private readonly outbox: OutboxService,
    private readonly queue: ListingsQueue,
    @Inject(SAVERS_REALTIME) private readonly realtime: SaversRealtime,
    private readonly clock: SaversClock,
    private readonly leftovers: LeftoverHandoffRegistry,
  ) {}

  // ─── Reads ──────────────────────────────────────────────────────────────────

  /** B06A/B06C "You receive about $X" (SPEC §5.3). Pure: no write. */
  async estimate(caller: ProductCaller, dto: SaversListingEstimateDto) {
    await this.access.assertSiteInReach(caller, dto.siteId);
    const market = await this.markets.liveMarketForSite(dto.siteId);
    const now = this.clock.now();
    const { settings } = await this.markets.resolve(market.code, now);
    const { commissionBps } = await this.fees.resolveCommissionBps(
      caller.organisationId,
      ModuleKey.SAVERS,
      market.code,
      now,
    );
    return {
      ...saving(dto.referencePriceMinor, dto.saverPriceMinor),
      estimatedBusinessShareMinor: estimateBusinessShare(
        dto.saverPriceMinor,
        settings,
        commissionBps,
      ),
      commissionBps,
      estimatedFeeMinor: roundHalfUp(
        dto.saverPriceMinor * settings.estimatedFeeBps +
          settings.estimatedFeeFixedMinor * 10_000,
        10_000,
      ),
    };
  }

  async get(
    caller: ProductCaller,
    publicId: string,
  ): Promise<SaversListingDetail> {
    const listing = await this.findVisible(caller, publicId);
    return this.detail(listing);
  }

  async list(
    caller: ProductCaller,
    query: SaversListingListQueryDto,
  ): Promise<SaversListingPage> {
    if (query.siteId !== undefined)
      await this.access.assertSiteInReach(caller, query.siteId);
    const tab = query.tab ?? 'ACTIVE';
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const where: Prisma.SaversListingWhereInput = {
      organisationId: caller.organisationId,
      status: { in: [...TAB_STATUSES[tab]] },
      ...(query.siteId !== undefined
        ? { siteId: query.siteId }
        : caller.reach !== null
          ? { siteId: { in: caller.reach.length ? caller.reach : [0] } }
          : {}),
    };
    const orderBy: Prisma.SaversListingOrderByWithRelationInput[] =
      tab === 'ACTIVE' || tab === 'PAUSED' || tab === 'SOLD_OUT'
        ? [{ collectionEnd: 'asc' }, { id: 'asc' }]
        : tab === 'SCHEDULED'
          ? [{ availableFrom: 'asc' }, { id: 'asc' }]
          : tab === 'ENDED'
            ? [{ collectionEnd: 'desc' }, { id: 'desc' }]
            : [{ updatedAt: 'desc' }, { id: 'desc' }];
    const [total, rows] = await Promise.all([
      this.prisma.saversListing.count({ where }),
      this.prisma.saversListing.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      rows: rows.map(toRow),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    };
  }

  // ─── Draft ──────────────────────────────────────────────────────────────────

  /**
   * Everything create checks, without writing: reach and view-only, the saved product, and the static rules.
   * S14 recurring rules and bulk listing validate through this too.
   */
  async validateCreate(
    caller: ProductCaller,
    dto: SaversCreateListingDto,
  ): Promise<{ product: Product | null; draft: ListingDraft; ctx: SiteContext }> {
    await this.access.assertCanWriteSite(caller, dto.siteId);
    const product = dto.productId
      ? await this.productForSite(caller, dto.productId, dto.siteId)
      : null;
    if (product && product.kind !== dto.kind)
      throw new BadRequestException('kind must match the saved product.');
    if (
      dto.saveAsProduct &&
      product?.scope === ProductScope.ORG &&
      !caller.isHeadOffice
    ) {
      throw new ForbiddenException(
        'Only head office can change shared library products.',
      );
    }

    const now = this.clock.now();
    const draft = draftFrom(dto, product, now);
    const ctx = await this.siteContext(dto.siteId, now);
    this.validateDraft(draft, ctx);
    return { product, draft, ctx };
  }

  /**
   * Creates a DRAFT. `recurring` (S14a) links it to the rule occurrence that generated it, in the same transaction:
   * the occurrence moves PENDING → AWAITING_CONFIRMATION only once, so a second generator run rolls back.
   */
  async create(
    caller: ProductCaller,
    dto: SaversCreateListingDto,
    recurring?: { ruleId: number; occurrenceId: number },
  ): Promise<SaversListingDetail> {
    return this.detail(await this.createRow(caller, dto, recurring));
  }

  /** create() without the response mapping (S14 bulk/recurring use the row). */
  async createRow(
    caller: ProductCaller,
    dto: SaversCreateListingDto,
    recurring?: { ruleId: number; occurrenceId: number },
  ): Promise<SaversListing> {
    const { product, draft, ctx } = await this.validateCreate(caller, dto);
    const snapshot = await this.enterprise.snapshotForSite(dto.siteId);

    return this.prisma.$transaction(async (tx) => {
      const row = await tx.saversListing.create({
        data: {
          ...toColumns(draft),
          organisationId: caller.organisationId,
          siteId: dto.siteId,
          productId: product?.id ?? null,
          currency: ctx.currency,
          createdByUserId: caller.userId,
          recurringRuleId: recurring?.ruleId ?? null,
          ...snapshot,
        },
      });
      const withRoot = await tx.saversListing.update({
        where: { id: row.id },
        data: { rootListingId: row.id },
      });
      if (dto.prefillToken) {
        await this.leftovers.linkDraft(tx, { token: dto.prefillToken, organisationId: caller.organisationId, siteId: dto.siteId, saversListingId: row.id });
      }
      if (recurring) {
        const linked = await tx.recurringListingOccurrence.updateMany({
          where: { id: recurring.occurrenceId, status: 'PENDING', listingId: null },
          data: { status: 'AWAITING_CONFIRMATION', listingId: row.id },
        });
        if (linked.count !== 1) throw new ConflictException('This occurrence already has a listing.');
      }
      await this.event(
        tx,
        row.id,
        LISTING_EVENT.CREATED,
        caller.userId,
        null,
        recurring ? { ...eventView(withRoot), recurringRuleId: recurring.ruleId } : eventView(withRoot),
      );
      return withRoot;
    });
  }

  /** Duplicate any listing into a new draft (SPEC §5.8). Times are copied; edit them before publishing. */
  async duplicate(
    caller: ProductCaller,
    publicId: string,
  ): Promise<SaversListingDetail> {
    const source = await this.findVisible(caller, publicId);
    await this.access.assertCanWriteSite(caller, source.siteId);
    const snapshot = await this.enterprise.snapshotForSite(source.siteId);
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.saversListing.create({
        data: {
          ...toColumns({ ...draftOf(source), saveAsProduct: false }),
          organisationId: source.organisationId,
          siteId: source.siteId,
          productId: source.productId,
          currency: source.currency,
          createdByUserId: caller.userId,
          ...snapshot,
        },
      });
      const withRoot = await tx.saversListing.update({
        where: { id: row.id },
        data: { rootListingId: row.id },
      });
      await this.event(tx, row.id, LISTING_EVENT.CREATED, caller.userId, null, {
        ...eventView(withRoot),
        duplicateOf: source.publicId,
      });
      return withRoot;
    });
    return this.detail(created);
  }

  // ─── Publish ────────────────────────────────────────────────────────────────

  async publish(
    caller: ProductCaller,
    publicId: string,
    dto: SaversPublishListingDto,
  ): Promise<SaversListingDetail> {
    if (dto.declarationAccepted !== true) throw declarationRequired();
    if (dto.termsVersion !== SAVERS_TERMS_VERSION)
      throw termsRequired({ termsVersion: SAVERS_TERMS_VERSION });
    const listing = await this.findVisible(caller, publicId);
    await this.access.assertCanWriteSite(caller, listing.siteId);
    if (listing.status !== SaversListingStatus.DRAFT)
      throw new ConflictException('Only a draft can be published.');
    const published = await this.publishDraft(
      listing,
      caller.userId,
      { userId: caller.userId, kind: 'PUBLISH', termsVersion: dto.termsVersion, acceptedAt: null },
      // R-PRD-01: saved before the listing goes out; a product saved for a publish that then fails is harmless.
      () => (listing.saveAsProduct ? this.saveAsProduct(caller, listing) : Promise.resolve(listing.productId)),
    );
    return this.detail(published);
  }

  /**
   * S14a autoPublish: publishes a recurring draft under the rule's stored declaration (kind RECURRING, by the user who
   * made or renewed it, at that time). Same gate, rules, stock allocation and events as a business publish.
   */
  async publishRecurring(
    listingId: number,
    declaration: { userId: number; termsVersion: string; acceptedAt: Date },
  ): Promise<SaversListing> {
    if (declaration.termsVersion !== SAVERS_TERMS_VERSION)
      throw termsRequired({ termsVersion: SAVERS_TERMS_VERSION });
    const listing = await this.prisma.saversListing.findUniqueOrThrow({ where: { id: listingId } });
    if (listing.status !== SaversListingStatus.DRAFT)
      throw new ConflictException('Only a draft can be published.');
    return this.publishDraft(
      listing,
      declaration.userId,
      { ...declaration, kind: 'RECURRING' },
      () => Promise.resolve(listing.productId),
    );
  }

  /** The publish itself (R-LST-07, R-LST-10, R-LST-20): one place for business publish and recurring auto-publish. */
  private async publishDraft(
    listing: SaversListing,
    actorUserId: number,
    declaration: {
      userId: number;
      kind: 'PUBLISH' | 'RECURRING';
      termsVersion: string;
      /** null = now */
      acceptedAt: Date | null;
    },
    resolveProductId: () => Promise<number | null>,
  ): Promise<SaversListing> {
    await this.activation.assertCanList(listing.organisationId, listing.siteId);

    const now = this.clock.now();
    const ctx = await this.siteContext(listing.siteId, now);
    const draft = draftOf(listing);
    this.validateDraft(draft, ctx);
    validateNotOver(draft, now);

    const productId = await resolveProductId();

    const after: AfterCommit = [];
    const published = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, listing.id);
      if (locked.status !== SaversListingStatus.DRAFT)
        throw new ConflictException('Only a draft can be published.');
      // Before the allocation: units that come from a Sell More lot are freed there first.
      await this.leftovers.publishing(tx, { saversListingId: locked.id, productId, siteId: locked.siteId, quantity: locked.quantityTotal, userId: actorUserId });
      if (productId !== null) {
        await this.stock.allocate(
          {
            productId,
            siteId: locked.siteId,
            pathway: 'SAVERS',
            units: locked.quantityTotal,
            source: { type: LISTING_STOCK_SOURCE, id: locked.publicId },
            actorUserId,
          },
          tx,
        );
        await tx.product.update({
          where: { id: productId },
          data: { lastListedAt: now },
        });
      }
      const status = statusAtPublish(locked.availableFrom, now);
      const updated = await tx.saversListing.update({
        where: { id: locked.id },
        data: {
          status,
          productId,
          publishedAt: now,
          ...(status === SaversListingStatus.LIVE ? { firstLiveAt: now } : {}),
          version: { increment: 1 },
        },
      });
      await tx.$executeRaw`
        UPDATE "savers_listings" l
        SET "location" = COALESCE(
          s."location",
          CASE WHEN s."latitude" IS NOT NULL AND s."longitude" IS NOT NULL
               THEN ST_SetSRID(ST_MakePoint(s."longitude", s."latitude"), 4326)::geography END)
        FROM "sites" s
        WHERE l."id" = ${locked.id} AND s."id" = l."siteId"`;
      await tx.listingDeclaration.create({
        data: {
          listingId: locked.id,
          userId: declaration.userId,
          kind: declaration.kind,
          termsVersion: declaration.termsVersion,
          text: declaration.kind === 'RECURRING' ? RECURRING_DECLARATION_TEXT : LISTING_DECLARATION_TEXT,
          acceptedAt: declaration.acceptedAt ?? now,
        },
      });
      if (locked.recurringRuleId !== null) {
        // S14a: a generated draft published (confirm, normal publish or auto-publish) is no longer awaiting confirmation.
        await tx.recurringListingOccurrence.updateMany({
          where: { listingId: locked.id, status: 'AWAITING_CONFIRMATION' },
          data: { status: 'PUBLISHED' },
        });
      }
      await this.event(
        tx,
        locked.id,
        LISTING_EVENT.PUBLISHED,
        actorUserId,
        { status: locked.status },
        declaration.kind === 'RECURRING' ? { ...eventView(updated), autoPublished: true } : eventView(updated),
      );
      if (status === SaversListingStatus.LIVE)
        await this.publishedEvent(tx, updated, now);
      after.push(() => this.queue.schedule(updated, now));
      this.emitAfter(after, updated);
      return updated;
    });
    await runAfter(after, this.logger);
    return published;
  }

  // ─── Edit (B10 Save Changes) ────────────────────────────────────────────────

  async update(
    caller: ProductCaller,
    publicId: string,
    dto: SaversUpdateListingDto,
  ): Promise<SaversListingDetail> {
    const listing = await this.findVisible(caller, publicId);
    await this.access.assertCanWriteSite(caller, listing.siteId);
    if (isFinal(listing.status))
      throw new ConflictException(
        'This listing has ended and can no longer be changed.',
      );
    const given = Object.keys(dto).filter(
      (k) => (dto as unknown as Record<string, unknown>)[k] !== undefined,
    );

    if (listing.status === SaversListingStatus.DRAFT)
      return this.updateDraft(caller, listing, dto);

    const notEditable = given.filter((k) => !PUBLISHED_EDITABLE.has(k));
    if (notEditable.length) {
      throw new BadRequestException(
        `Only the Saver price and quantity can change once published (${notEditable.join(', ')}).`,
      );
    }
    await this.activation.assertCanList(listing.organisationId, listing.siteId);
    const now = this.clock.now();
    const ctx = await this.siteContext(listing.siteId, now);

    const after: AfterCommit = [];
    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, listing.id);
      if (locked.version !== dto.version)
        throw versionConflict({ version: locked.version });
      if (isFinal(locked.status))
        throw new ConflictException(
          'This listing has ended and can no longer be changed.',
        );

      const saverPriceMinor = dto.saverPriceMinor ?? locked.saverPriceMinor;
      const quantityTotal = dto.quantityTotal ?? locked.quantityTotal;
      validatePrices(
        {
          kind: locked.kind,
          referencePriceMinor: locked.referencePriceMinor,
          saverPriceMinor,
        },
        ctx.settings,
      );
      validateQuantity(quantityTotal);
      const committed =
        locked.quantitySold +
        locked.quantityReserved +
        locked.quantityWithdrawn;
      if (quantityTotal < committed) {
        throw qtyBelowCommitted({
          sold: locked.quantitySold,
          reserved: locked.quantityReserved,
          withdrawn: locked.quantityWithdrawn,
          minimum: committed,
        });
      }

      const delta = quantityTotal - locked.quantityTotal;
      await this.adjustStock(tx, locked, delta, caller.userId);
      const before = remaining(locked);
      const changed = await tx.saversListing.update({
        where: { id: locked.id },
        data: { saverPriceMinor, quantityTotal, version: { increment: 1 } },
      });
      await this.event(
        tx,
        locked.id,
        LISTING_EVENT.UPDATED,
        caller.userId,
        {
          saverPriceMinor: locked.saverPriceMinor,
          quantityTotal: locked.quantityTotal,
        },
        { saverPriceMinor, quantityTotal },
      );
      const final = await this.onRemainingChanged(
        tx,
        changed,
        before,
        remaining(changed),
        after,
      );
      if (final === changed) this.emitAfter(after, changed);
      return final;
    });
    await runAfter(after, this.logger);
    return this.detail(updated);
  }

  private async updateDraft(
    caller: ProductCaller,
    listing: SaversListing,
    dto: SaversUpdateListingDto,
  ): Promise<SaversListingDetail> {
    const now = this.clock.now();
    const { version: _version, ...changes } = dto;
    const draft: ListingDraft = {
      ...draftOf(listing),
      ...definedOnly(changes),
    } as ListingDraft;
    if (dto.availableFrom === null) draft.availableFrom = now;
    if (
      dto.saveAsProduct &&
      listing.productId !== null &&
      !caller.isHeadOffice
    ) {
      const product = await this.prisma.product.findUnique({
        where: { id: listing.productId },
        select: { scope: true },
      });
      if (product?.scope === ProductScope.ORG)
        throw new ForbiddenException(
          'Only head office can change shared library products.',
        );
    }
    const ctx = await this.siteContext(listing.siteId, now);
    this.validateDraft(draft, ctx);

    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, listing.id);
      if (locked.version !== dto.version)
        throw versionConflict({ version: locked.version });
      if (locked.status !== SaversListingStatus.DRAFT)
        throw versionConflict({ version: locked.version });
      const changed = await tx.saversListing.update({
        where: { id: locked.id },
        data: { ...toColumns(draft), version: { increment: 1 } },
      });
      await this.event(
        tx,
        locked.id,
        LISTING_EVENT.UPDATED,
        caller.userId,
        eventView(locked),
        eventView(changed),
      );
      return changed;
    });
    return this.detail(updated);
  }

  // ─── Pause / resume ─────────────────────────────────────────────────────────

  async pauseByCaller(
    caller: ProductCaller,
    publicId: string,
  ): Promise<SaversListingDetail> {
    const listing = await this.findVisible(caller, publicId);
    await this.access.assertCanWriteSite(caller, listing.siteId);
    if (
      !PAUSABLE.includes(listing.status) &&
      listing.status !== SaversListingStatus.PAUSED
    ) {
      throw new ConflictException(
        'Only a live, scheduled or sold-out listing can be paused.',
      );
    }
    return this.detail(
      await this.pause(listing.id, PauseReason.BUSINESS, {
        type: 'USER',
        userId: caller.userId,
      }),
    );
  }

  async resumeByCaller(
    caller: ProductCaller,
    publicId: string,
  ): Promise<SaversListingDetail> {
    const listing = await this.findVisible(caller, publicId);
    await this.access.assertCanWriteSite(caller, listing.siteId);
    if (listing.pausedReason === PauseReason.ADMIN_SUSPENDED) {
      throw new ForbiddenException(
        'Saveful paused this listing. Contact Saveful to resume it.',
      );
    }
    return this.detail(
      await this.resume(listing.id, { type: 'USER', userId: caller.userId }),
    );
  }

  /**
   * Pause (R-LST-31; portal PB2/PB3, module off R-MOD-04, store closure B10.1). Hides the listing from consumers;
   * paid orders stay. Already paused: the stronger reason wins. Returns the listing unchanged when it cannot be paused.
   */
  async pause(
    listingId: number,
    reason: PauseReason,
    actor: ListingActor,
  ): Promise<SaversListing> {
    const after: AfterCommit = [];
    const result = await this.prisma.$transaction(async (tx) =>
      this.pauseLocked(tx, await this.lock(tx, listingId), reason, actor.userId, after),
    );
    await runAfter(after, this.logger);
    return result;
  }

  /** {@link pause} inside the caller's transaction, the listing already locked (S9b store closure). */
  async pauseLocked(
    tx: Tx,
    locked: SaversListing,
    reason: PauseReason,
    actorUserId: number | null,
    after: AfterCommit,
  ): Promise<SaversListing> {
    const repause =
      locked.status === SaversListingStatus.PAUSED &&
      locked.pausedReason !== null &&
      PAUSE_STRENGTH[reason] > PAUSE_STRENGTH[locked.pausedReason];
    if (!PAUSABLE.includes(locked.status) && !repause) return locked;
    const updated = await tx.saversListing.update({
      where: { id: locked.id },
      data: {
        status: SaversListingStatus.PAUSED,
        pausedReason: reason,
        version: { increment: 1 },
      },
    });
    await this.event(
      tx,
      locked.id,
      LISTING_EVENT.PAUSED,
      actorUserId,
      { status: locked.status, pausedReason: locked.pausedReason },
      { status: updated.status, pausedReason: reason },
    );
    this.emitAfter(after, updated);
    return updated;
  }

  /**
   * Admin remove (S9, SPEC §5.4 "admin remove / recall → REMOVED"; portal PB2): takes the listing off sale for good and
   * releases its unsold units (recorded as WITHDRAWN stock movements). Paid orders are not touched here:
   * OrderCancellationService.removeListing cancels them. Already removed → returned unchanged; other final → 409.
   */
  async remove(
    listingId: number,
    reason: string,
    actorUserId: number | null,
    /** PB2: the admin audit row, written in this transaction (so it is never kept for a remove that failed) */
    audit?: (tx: Tx, before: SaversListing, after: SaversListing) => Promise<void>,
  ): Promise<SaversListing> {
    const after: AfterCommit = [];
    const now = this.clock.now();
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, listingId);
      if (locked.status === SaversListingStatus.REMOVED) return locked;
      if (isFinal(locked.status)) throw new ConflictException('This listing has already ended.');
      const units = remaining(locked);
      if (units > 0) await this.releaseStock(tx, locked, units, StockMovementType.WITHDRAWN, actorUserId);
      const changed = await tx.saversListing.update({
        where: { id: locked.id },
        data: {
          quantityWithdrawn: { increment: units },
          status: SaversListingStatus.REMOVED,
          pausedReason: null,
          endedAt: now,
          version: { increment: 1 },
        },
      });
      await this.event(
        tx,
        locked.id,
        LISTING_EVENT.REMOVED,
        actorUserId,
        { status: locked.status, quantityWithdrawn: locked.quantityWithdrawn },
        { status: changed.status, quantityWithdrawn: changed.quantityWithdrawn, units, reason },
      );
      if (audit) await audit(tx, locked, changed);
      this.emitAfter(after, changed);
      return changed;
    });
    await runAfter(after, this.logger);
    return result;
  }

  /**
   * Resume a paused listing (R-LST-31): re-checks R-LST-10, the window (R-LST-03) and the use-by (R-LST-04), then
   * goes back to SCHEDULED, LIVE or SOLD_OUT. The business routes refuse ADMIN_SUSPENDED pauses before calling this.
   */
  async resume(listingId: number, actor: ListingActor): Promise<SaversListing> {
    const current = await this.prisma.saversListing.findUnique({
      where: { id: listingId },
    });
    if (!current) throw new NotFoundException();
    if (current.status !== SaversListingStatus.PAUSED)
      throw new ConflictException('Only a paused listing can be resumed.');
    await this.activation.assertCanList(current.organisationId, current.siteId);
    const now = this.clock.now();
    const ctx = await this.siteContext(current.siteId, now);
    validateNotOver(current, now);
    validateFoodDate(
      {
        foodDateType: current.foodDateType,
        foodDate: dateOnly(current.foodDate),
        foodDateTime: current.foodDateTime,
      },
      current,
      ctx.timezone,
      ctx.settings.dateRules,
    );

    const after: AfterCommit = [];
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, listingId);
      if (locked.status !== SaversListingStatus.PAUSED)
        throw new ConflictException('Only a paused listing can be resumed.');
      const status = statusAtResume(locked, now);
      const firstLive =
        status === SaversListingStatus.LIVE && locked.firstLiveAt === null;
      const updated = await tx.saversListing.update({
        where: { id: locked.id },
        data: {
          status,
          pausedReason: null,
          ...(firstLive ? { firstLiveAt: now } : {}),
          version: { increment: 1 },
        },
      });
      await this.event(
        tx,
        locked.id,
        LISTING_EVENT.RESUMED,
        actor.userId,
        { status: locked.status, pausedReason: locked.pausedReason },
        { status },
      );
      if (firstLive) await this.publishedEvent(tx, updated, now);
      after.push(() => this.queue.schedule(updated, now));
      this.emitAfter(after, updated);
      return updated;
    });
    await runAfter(after, this.logger);
    return result;
  }

  // ─── Withdraw unsold (R-LST-32) ─────────────────────────────────────────────

  /**
   * Takes every unsold, unreserved unit off sale: quantityWithdrawn absorbs them (quantityTotal keeps what was
   * listed, decided in S5), reservations are still honoured. WITHDRAWN when nothing was sold or reserved, else
   * ENDED. Writes a WITHDRAWN StockMovement.
   */
  async withdrawUnsold(
    caller: ProductCaller,
    publicId: string,
  ): Promise<SaversListingDetail> {
    const listing = await this.findVisible(caller, publicId);
    await this.access.assertCanWriteSite(caller, listing.siteId);
    if (isFinal(listing.status))
      throw new ConflictException('This listing has already ended.');
    const now = this.clock.now();

    const after: AfterCommit = [];
    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, listing.id);
      if (isFinal(locked.status))
        throw new ConflictException('This listing has already ended.');
      return this.withdrawLocked(tx, locked, caller.userId, now, after);
    });
    await runAfter(after, this.logger);
    return this.detail(updated);
  }

  /** {@link withdrawUnsold} inside the caller's transaction, the listing locked and not final (S9b store closure). */
  async withdrawLocked(
    tx: Tx,
    locked: SaversListing,
    actorUserId: number | null,
    now: Date,
    after: AfterCommit,
  ): Promise<SaversListing> {
    const units = remaining(locked);
    const anySold = locked.quantitySold + locked.quantityReserved > 0;
    const status = anySold
      ? SaversListingStatus.ENDED
      : SaversListingStatus.WITHDRAWN;
    if (units > 0)
      await this.releaseStock(
        tx,
        locked,
        units,
        StockMovementType.WITHDRAWN,
        actorUserId,
      );
    const changed = await tx.saversListing.update({
      where: { id: locked.id },
      data: {
        quantityWithdrawn: { increment: units },
        status,
        pausedReason: null,
        endedAt: now,
        version: { increment: 1 },
      },
    });
    await this.event(
      tx,
      locked.id,
      LISTING_EVENT.WITHDRAWN,
      actorUserId,
      { status: locked.status, quantityWithdrawn: locked.quantityWithdrawn },
      { status, quantityWithdrawn: changed.quantityWithdrawn, units },
    );
    this.emitAfter(after, changed);
    return changed;
  }

  // ─── Shared helpers for later milestones ────────────────────────────────────

  /**
   * Every stock change calls this inside its transaction (S7 reservation expiry, S9 cancel release, B10 edits).
   * LIVE → SOLD_OUT when nothing is left; SOLD_OUT → LIVE plus outbox `savers.listing.restocked` when units come back
   * (the 0 → >0 case on a live listing). Queues the socket `listing.updated` for after the commit.
   * Returns the listing as it is now.
   */
  async onRemainingChanged(
    tx: Tx,
    listing: SaversListing,
    before: number,
    after: number,
    effects: AfterCommit,
  ): Promise<SaversListing> {
    let current = listing;
    const now = this.clock.now();
    if (listing.status === SaversListingStatus.LIVE && after === 0) {
      current = await tx.saversListing.update({
        where: { id: listing.id },
        data: { status: SaversListingStatus.SOLD_OUT },
      });
      await this.event(
        tx,
        listing.id,
        LISTING_EVENT.SOLD_OUT,
        null,
        { status: listing.status },
        { status: current.status },
      );
    } else if (
      listing.status === SaversListingStatus.SOLD_OUT &&
      before === 0 &&
      after > 0
    ) {
      current = await tx.saversListing.update({
        where: { id: listing.id },
        data: { status: SaversListingStatus.LIVE },
      });
      await this.event(
        tx,
        listing.id,
        LISTING_EVENT.RESTOCKED,
        null,
        { status: listing.status, remaining: before },
        { status: current.status, remaining: after },
      );
      await this.outbox.add(tx, {
        type: 'savers.listing.restocked',
        aggregateType: 'SaversListing',
        aggregateId: current.publicId,
        data: await this.listingEventData(tx, current),
        occurredAt: now,
      });
    }
    if (before !== after || current !== listing)
      this.emitAfter(effects, current);
    return current;
  }

  /** Locks the listing row for this transaction (R-INV-03) and returns it fresh. */
  async lock(tx: Tx, listingId: number): Promise<SaversListing> {
    const rows = await tx.$queryRaw<
      { id: number }[]
    >`SELECT "id" FROM "savers_listings" WHERE "id" = ${listingId} FOR UPDATE`;
    if (!rows.length) throw new NotFoundException();
    return tx.saversListing.findUniqueOrThrow({ where: { id: listingId } });
  }

  /** `savers.listing.published`, once per listing, when it first goes LIVE. */
  async publishedEvent(
    tx: Tx,
    listing: SaversListing,
    now: Date,
  ): Promise<void> {
    await this.outbox.add(tx, {
      type: 'savers.listing.published',
      aggregateType: 'SaversListing',
      aggregateId: listing.publicId,
      data: await this.listingEventData(tx, listing),
      occurredAt: now,
    });
  }

  /** Releases units still allocated to the listing back to "not listed" (withdraw, end). */
  async releaseStock(
    tx: Tx,
    listing: SaversListing,
    units: number,
    type: StockMovementType,
    actorUserId: number | null,
  ): Promise<void> {
    if (units <= 0) return;
    if (listing.productId === null) {
      await tx.stockMovement.create({
        data: {
          siteId: listing.siteId,
          type,
          pathway: 'SAVERS',
          units: -units,
          refType: LISTING_STOCK_SOURCE,
          refId: listing.publicId,
          actorUserId,
        },
      });
      return;
    }
    let left = units;
    for (const allocation of await this.allocations(tx, listing)) {
      if (left === 0) break;
      const take = Math.min(left, allocation.units);
      await this.stock.release(allocation.id, { units: take, actorUserId }, tx);
      left -= take;
    }
  }

  async event(
    tx: Tx,
    listingId: number,
    type: string,
    actorUserId: number | null,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    await tx.listingEvent.create({
      data: {
        listingId,
        type,
        actorUserId,
        before:
          before === null ? Prisma.JsonNull : (before as Prisma.InputJsonValue),
        after:
          after === null ? Prisma.JsonNull : (after as Prisma.InputJsonValue),
      },
    });
  }

  emitAfter(effects: AfterCommit, l: SaversListing): void {
    effects.push(() =>
      this.realtime.listingUpdated({
        siteId: l.siteId,
        listingId: l.publicId,
        sold: l.quantitySold,
        reserved: l.quantityReserved,
        remaining: remaining(l),
        status: l.status,
      }),
    );
  }

  // ─── Internals ──────────────────────────────────────────────────────────────

  /** Public for RemainingService (S11). */
  async detail(l: SaversListing): Promise<SaversListingDetail> {
    const [site, product, rule] = await Promise.all([
      this.prisma.site.findUnique({
        where: { id: l.siteId },
        select: {
          timezone: true,
          collectionDays: true,
          collectionStartTime: true,
          collectionEndTime: true,
          collectionInstructions: true,
          saversDefaults: true,
        },
      }),
      l.productId === null
        ? null
        : this.prisma.product.findUnique({
            where: { id: l.productId },
            select: { publicId: true },
          }),
      l.recurringRuleId === null
        ? null
        : this.prisma.recurringListingRule.findUnique({
            where: { id: l.recurringRuleId },
            select: { publicId: true },
          }),
    ]);
    const timezone =
      site?.timezone ??
      (await this.markets.marketForSite(l.siteId).catch(() => null))
        ?.timezoneDefault ??
      'UTC';
    const warnings = site ? collectionHoursWarnings(l, effectiveHours(site, site.saversDefaults), timezone) : [];
    return {
      ...toRow(l),
      productId: product?.publicId ?? null,
      recurringRuleId: rule?.publicId ?? null,
      description: l.description,
      foodType: l.foodType,
      allergens: l.allergens,
      mayContainAllergens: l.mayContainAllergens,
      dietary: l.dietary,
      typicalContents: l.typicalContents,
      storage: l.storage,
      instructions: l.instructions,
      ...saving(l.referencePriceMinor, l.saverPriceMinor),
      maxPerCustomer: l.maxPerCustomer,
      batchNumber: l.batchNumber,
      foodDateType: l.foodDateType,
      foodDate: dateOnly(l.foodDate),
      foodDateTime: l.foodDateTime,
      saveAsProduct: l.saveAsProduct,
      publishedAt: l.publishedAt?.toISOString() ?? null,
      endedAt: l.endedAt?.toISOString() ?? null,
      warnings,
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
    };
  }

  /** In the caller's organisation and reach, else 404 (R-PERM-01). */
  /** Public for RemainingService (S11). */
  async findVisible(
    caller: ProductCaller,
    publicId: string,
  ): Promise<SaversListing> {
    const listing = await this.prisma.saversListing.findUnique({
      where: { publicId },
    });
    if (!listing || listing.organisationId !== caller.organisationId)
      throw new NotFoundException();
    if (!(await this.access.isSiteInReach(caller, listing.siteId)))
      throw new NotFoundException();
    return listing;
  }

  /** A saved product usable at the site: shared library of this organisation, or this site's own. */
  private async productForSite(
    caller: ProductCaller,
    publicId: string,
    siteId: number,
  ): Promise<Product> {
    const product = await this.prisma.product.findUnique({
      where: { publicId },
    });
    const usable =
      product &&
      product.archivedAt === null &&
      product.organisationId === caller.organisationId &&
      (product.scope === ProductScope.ORG || product.siteId === siteId);
    if (!usable) throw new NotFoundException('Product not found');
    return product;
  }

  /** Public for RemainingService (S11). */
  async siteContext(siteId: number, now: Date): Promise<SiteContext> {
    const market = await this.markets.marketForSite(siteId).catch(() => null);
    if (!market) throw marketNotLive({ siteId });
    const [{ settings }, site] = await Promise.all([
      this.markets.resolve(market.code, now),
      this.prisma.site.findUniqueOrThrow({
        where: { id: siteId },
        select: {
          timezone: true,
          collectionDays: true,
          collectionStartTime: true,
          collectionEndTime: true,
          collectionInstructions: true,
          saversDefaults: true,
        },
      }),
    ]);
    return {
      timezone: site.timezone ?? market.timezoneDefault,
      settings,
      currency: market.currency,
      marketCode: market.code,
      // S14b: the Savers collection hours when saved, else the site's (Connect) hours.
      hours: effectiveHours(site, site.saversDefaults),
    };
  }

  /** Everything that does not depend on "now" (create, draft edit, publish). */
  /** Public for RemainingService (S11). */
  validateDraft(d: ListingDraft, ctx: SiteContext): void {
    if (d.foodType === FoodType.MIXED && d.kind !== ProductKind.BAG) {
      throw new BadRequestException('Mixed contents is only for Saver Bags.');
    }
    if (d.kind === ProductKind.ITEM && d.typicalContents.length) {
      throw new BadRequestException(
        'Typical contents are only for Saver Bags.',
      );
    }
    if (d.allergens.length) {
      const known = new Set(
        allergenOptions(ctx.settings.allergenLabels).map((a) => a.key),
      );
      const unknown = d.allergens.filter((a) => !known.has(a));
      if (unknown.length)
        throw new BadRequestException(
          `Unknown allergens: ${unknown.join(', ')}`,
        );
    }
    if (d.maxPerCustomer !== null && d.maxPerCustomer > d.quantityTotal) {
      throw new BadRequestException(
        'The limit per customer cannot be more than the quantity.',
      );
    }
    validatePrices(d, ctx.settings);
    validateQuantity(d.quantityTotal);
    validateWindow(d);
    validateFoodDate(d, d, ctx.timezone, ctx.settings.dateRules);
  }

  /** R-PRD-01 "Save for future listings": creates a SITE product, or updates the listed one. */
  private async saveAsProduct(
    caller: ProductCaller,
    l: SaversListing,
  ): Promise<number> {
    const fields = {
      name: l.name,
      description: l.description,
      categoryKey: l.categoryKey,
      customCategory: l.customCategory,
      foodType: l.foodType,
      imageUrl: l.imageUrl,
      typicalContents: l.typicalContents,
      allergens: l.allergens,
      mayContainAllergens: l.mayContainAllergens,
      dietary: l.dietary,
      storage: l.storage,
      referencePriceMinor: l.referencePriceMinor,
      saverPriceMinor: l.saverPriceMinor,
    };
    if (l.productId !== null) {
      const existing = await this.prisma.product.findUniqueOrThrow({
        where: { id: l.productId },
        select: { publicId: true },
      });
      await this.products.update(caller, existing.publicId, fields);
      return l.productId;
    }
    const created = await this.products.create(caller, {
      ...fields,
      kind: l.kind,
      scope: ProductScope.SITE,
      siteId: l.siteId,
    });
    const row = await this.prisma.product.findUniqueOrThrow({
      where: { publicId: created.id },
      select: { id: true },
    });
    return row.id;
  }

  /** The listing's ACTIVE stock allocations, newest first. Public for RemainingService (S11). */
  async allocations(tx: Tx, l: SaversListing) {
    return tx.stockAllocation.findMany({
      where: {
        sourceType: LISTING_STOCK_SOURCE,
        sourceId: l.publicId,
        status: StockAllocationStatus.ACTIVE,
      },
      orderBy: { id: 'desc' },
    });
  }

  /** Quantity edit on a published listing: allocate more, or release what is no longer listed. */
  private async adjustStock(
    tx: Tx,
    l: SaversListing,
    delta: number,
    actorUserId: number,
  ): Promise<void> {
    if (delta === 0 || l.productId === null) return;
    if (delta > 0) {
      await this.stock.allocate(
        {
          productId: l.productId,
          siteId: l.siteId,
          pathway: 'SAVERS',
          units: delta,
          source: { type: LISTING_STOCK_SOURCE, id: l.publicId },
          actorUserId,
        },
        tx,
      );
      return;
    }
    await this.releaseStock(
      tx,
      l,
      -delta,
      StockMovementType.ADJUSTED,
      actorUserId,
    );
  }

  /** CONTRACT §F `savers.listing.published` / `restocked` data. */
  private async listingEventData(
    tx: Tx,
    l: SaversListing,
  ): Promise<Record<string, unknown>> {
    // One after the other: a transaction client runs one query at a time (pg).
    const site = await tx.site.findUniqueOrThrow({
      where: { id: l.siteId },
      select: { latitude: true, longitude: true, timezone: true },
    });
    const earlier = await tx.saversListing.count({
      where: {
        organisationId: l.organisationId,
        firstLiveAt: { not: null },
        id: { not: l.id },
      },
    });
    return {
      listingId: l.publicId,
      siteRef: toSiteRef(l.siteId),
      orgId: l.organisationId,
      lat: site.latitude,
      lng: site.longitude,
      categoryKey: l.categoryKey,
      foodType: l.foodType,
      kind: l.kind,
      saverPriceMinor: l.saverPriceMinor,
      referencePriceMinor: l.referencePriceMinor,
      collectionStart: l.collectionStart.toISOString(),
      collectionEnd: l.collectionEnd.toISOString(),
      siteTimezone: site.timezone,
      isRelist: l.relistOfId !== null,
      isNewRetailer: earlier === 0,
    };
  }
}

export async function runAfter(
  effects: AfterCommit,
  logger: Logger,
): Promise<void> {
  for (const effect of effects) {
    try {
      await effect();
    } catch (err) {
      logger.warn(`After-commit step failed: ${(err as Error).message}`);
    }
  }
}

function toRow(l: SaversListing): SaversListingRow {
  return {
    id: l.publicId,
    siteId: l.siteId,
    kind: l.kind,
    name: l.name,
    imageUrl: l.imageUrl,
    categoryKey: l.categoryKey,
    customCategory: l.customCategory,
    referencePriceMinor: l.referencePriceMinor,
    saverPriceMinor: l.saverPriceMinor,
    currency: l.currency,
    quantityTotal: l.quantityTotal,
    sold: l.quantitySold,
    reserved: l.quantityReserved,
    withdrawn: l.quantityWithdrawn,
    remaining: remaining(l),
    availableFrom: l.availableFrom.toISOString(),
    collectionStart: l.collectionStart.toISOString(),
    collectionEnd: l.collectionEnd.toISOString(),
    status: l.status,
    derivedStatus: derivedStatus(l),
    pausedReason: l.pausedReason,
    version: l.version,
    awaitingConfirmation: l.status === SaversListingStatus.DRAFT && l.recurringRuleId !== null,
  };
}

/** The create body, with product details filling anything left out. */
export function draftFrom(
  dto: SaversCreateListingDto,
  p: Product | null,
  now: Date,
): ListingDraft {
  const need = <T>(
    value: T | undefined,
    fallback: T | undefined | null,
    field: string,
  ): T => {
    const v = value !== undefined ? value : (fallback ?? undefined);
    if (v === undefined) throw new BadRequestException(`${field} is required`);
    return v;
  };
  if (dto.kind === ProductKind.ITEM && dto.allergens === undefined && !p) {
    throw new BadRequestException(
      'allergens is required for items: list them, or send [] for none.',
    );
  }
  return {
    kind: dto.kind,
    name: need(dto.name, p?.name, 'name'),
    description: need(dto.description, p?.description, 'description'),
    categoryKey: need(dto.categoryKey, p?.categoryKey, 'categoryKey'),
    customCategory: dto.customCategory !== undefined ? dto.customCategory : (p?.customCategory ?? null),
    foodType: need(dto.foodType, p?.foodType, 'foodType'),
    imageUrl: dto.imageUrl !== undefined ? dto.imageUrl : (p?.imageUrl ?? null),
    allergens: [...new Set(dto.allergens ?? p?.allergens ?? [])],
    mayContainAllergens:
      dto.mayContainAllergens ?? p?.mayContainAllergens ?? false,
    dietary: [...new Set(dto.dietary ?? p?.dietary ?? [])],
    typicalContents: dto.typicalContents ?? p?.typicalContents ?? [],
    storage: need(dto.storage, p?.storage, 'storage'),
    instructions: dto.instructions ?? null,
    referencePriceMinor: need(
      dto.referencePriceMinor,
      p?.defaultReferencePriceMinor,
      'referencePriceMinor',
    ),
    saverPriceMinor: need(
      dto.saverPriceMinor,
      p?.defaultSaverPriceMinor,
      'saverPriceMinor',
    ),
    quantityTotal: need(dto.quantityTotal, undefined, 'quantityTotal'),
    maxPerCustomer: dto.maxPerCustomer ?? null,
    availableFrom: dto.availableFrom ?? now,
    collectionStart: need(dto.collectionStart, undefined, 'collectionStart'),
    collectionEnd: need(dto.collectionEnd, undefined, 'collectionEnd'),
    foodDateType: need(dto.foodDateType, undefined, 'foodDateType'),
    foodDate: dto.foodDate ?? null,
    foodDateTime: dto.foodDateTime ?? null,
    batchNumber: dto.batchNumber ? dto.batchNumber : null,
    saveAsProduct: dto.saveAsProduct ?? false,
  };
}

export function draftOf(l: SaversListing): ListingDraft {
  return {
    kind: l.kind,
    name: l.name,
    description: l.description,
    categoryKey: l.categoryKey,
    customCategory: l.customCategory,
    foodType: l.foodType,
    imageUrl: l.imageUrl,
    allergens: l.allergens,
    mayContainAllergens: l.mayContainAllergens,
    dietary: l.dietary,
    typicalContents: l.typicalContents,
    storage: l.storage,
    instructions: l.instructions,
    referencePriceMinor: l.referencePriceMinor,
    saverPriceMinor: l.saverPriceMinor,
    quantityTotal: l.quantityTotal,
    maxPerCustomer: l.maxPerCustomer,
    availableFrom: l.availableFrom,
    collectionStart: l.collectionStart,
    collectionEnd: l.collectionEnd,
    foodDateType: l.foodDateType,
    foodDate: dateOnly(l.foodDate),
    foodDateTime: l.foodDateTime,
    batchNumber: l.batchNumber,
    saveAsProduct: l.saveAsProduct,
  };
}

export function toColumns(d: ListingDraft) {
  return {
    ...d,
    customCategory: customCategoryFor(d.categoryKey, d.customCategory),
    foodDate: d.foodDate ? new Date(`${d.foodDate}T00:00:00Z`) : null,
  };
}

function definedOnly<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

/** What ListingEvent keeps of a listing (no derived values). */
export function eventView(l: SaversListing): Record<string, unknown> {
  return {
    status: l.status,
    name: l.name,
    saverPriceMinor: l.saverPriceMinor,
    referencePriceMinor: l.referencePriceMinor,
    quantityTotal: l.quantityTotal,
    availableFrom: l.availableFrom.toISOString(),
    collectionStart: l.collectionStart.toISOString(),
    collectionEnd: l.collectionEnd.toISOString(),
    foodDateType: l.foodDateType,
    foodDate: dateOnly(l.foodDate),
    foodDateTime: l.foodDateTime,
  };
}
