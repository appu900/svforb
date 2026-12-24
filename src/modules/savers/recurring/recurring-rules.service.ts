import { createHash } from 'crypto';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { FoodDateType, Prisma, Product, ProductKind, RecurringListingRule, RecurringOccurrenceStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SAVERS_TERMS_VERSION } from '../activation/activation.constants';
import { SaversCreateListingDto, SaversPublishListingDto } from '../listings/listings.dto';
import { ListingsService, SaversListingDetail } from '../listings/listings.service';
import { ProductAccessPolicy, ProductCaller } from '../products/product-access';
import { SaversClock } from '../savers-clock';
import { declarationRequired, idempotencyConflict, termsRequired } from '../savers.errors';
import { SaversCreateRecurringRuleDto, SaversRecurringRuleListQueryDto, SaversUpdateRecurringRuleDto } from './recurring.dto';
import {
  DECLARATION_VALID_MS,
  declarationValid,
  isoToWeekdays,
  nextOccurrence,
  occurrenceTimes,
  OccurrenceTimes,
  RecurringSchedule,
  RecurringWeekday,
  weekdaysToIso,
} from './recurring.schedule';
import { customCategoryFor } from '../taxonomy.constants';

/** The listing fields a rule stores (CONTRACT B.3 create body minus site, times, food date, batch, saveAsProduct). */
export const RECURRING_TEMPLATE_FIELDS = [
  'name',
  'description',
  'categoryKey',
  'customCategory',
  'foodType',
  'imageUrl',
  'allergens',
  'mayContainAllergens',
  'dietary',
  'typicalContents',
  'storage',
  'instructions',
  'referencePriceMinor',
  'saverPriceMinor',
  'quantityTotal',
  'maxPerCustomer',
  'foodDateType',
  'foodDateTime',
] as const;
type TemplateField = (typeof RECURRING_TEMPLATE_FIELDS)[number];
export type RecurringTemplate = Partial<Pick<SaversCreateListingDto, TemplateField>>;

/** CONTRACT B.3 recurring rule (S14a details). */
export interface SaversRecurringRuleView {
  id: string;
  siteId: number;
  siteTimezone: string;
  productId: string | null;
  kind: ProductKind;
  name: string | null;
  description: string | null;
  categoryKey: string | null;
  customCategory: string | null;
  foodType: string | null;
  imageUrl: string | null;
  allergens: string[];
  mayContainAllergens: boolean;
  dietary: string[];
  typicalContents: string[];
  storage: string | null;
  instructions: string | null;
  referencePriceMinor: number | null;
  saverPriceMinor: number | null;
  quantityTotal: number;
  maxPerCustomer: number | null;
  foodDateType: FoodDateType;
  foodDateOffsetDays: number;
  foodDateTime: string | null;
  daysOfWeek: RecurringWeekday[];
  windowStartLocal: string;
  windowEndLocal: string;
  availableFromLocal: string | null;
  autoPublish: boolean;
  declarationRenewedAt: string | null;
  declarationExpiresAt: string | null;
  /** autoPublish is on but the declaration is over 7 days old (or the terms changed): listings wait for confirm */
  autoPublishBlocked: boolean;
  active: boolean;
  nextOccurrence: { date: string; collectionStart: string; collectionEnd: string; generateAt: string } | null;
  lastOccurrence: { date: string; status: RecurringOccurrenceStatus; reason: string | null; listingId: string | null } | null;
  createdAt: string;
  updatedAt: string;
}

type RuleWithProduct = RecurringListingRule & { product: Product | null };

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Canonical JSON (sorted keys) for the Idempotency-Key body hash. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value instanceof Date ? value.toISOString() : value);
}

export const requestHash = (body: unknown) => createHash('sha256').update(canonical(body)).digest('hex');

export function scheduleOf(rule: Pick<RecurringListingRule, 'daysOfWeek' | 'windowStartLocal' | 'windowEndLocal' | 'availableFromLocal' | 'foodDateOffsetDays'>, timezone: string): RecurringSchedule {
  return {
    timezone,
    daysOfWeek: rule.daysOfWeek,
    windowStartLocal: rule.windowStartLocal,
    windowEndLocal: rule.windowEndLocal,
    availableFromLocal: rule.availableFromLocal,
    foodDateOffsetDays: rule.foodDateOffsetDays,
  };
}

/** The CONTRACT B.3 create body for one occurrence of a rule: the same create path as a business draft. */
export function occurrenceCreateDto(
  rule: { siteId: number; kind: ProductKind; template: RecurringTemplate },
  productPublicId: string | null,
  t: OccurrenceTimes,
): SaversCreateListingDto {
  const tpl = rule.template;
  const dated = tpl.foodDateType !== undefined && tpl.foodDateType !== FoodDateType.NOT_APPLICABLE;
  const dto: SaversCreateListingDto = Object.assign(new SaversCreateListingDto(), {
    ...tpl,
    siteId: rule.siteId,
    kind: rule.kind,
    ...(productPublicId ? { productId: productPublicId } : {}),
    availableFrom: t.availableFrom,
    collectionStart: t.collectionStart,
    collectionEnd: t.collectionEnd,
    foodDate: dated ? t.foodDate : null,
    foodDateTime: tpl.foodDateType === FoodDateType.USE_BY ? (tpl.foodDateTime ?? null) : null,
    saveAsProduct: false,
  });
  return dto;
}

/**
 * Recurring listing rules (S14a, SPEC §5.8, CONTRACT B.3 recurring). Same "Who" as listings: anyone who may list at the
 * site writes; the view-only Enterprise Admin reads (403 SAVERS_VIEW_ONLY on writes); other organisation or out of reach
 * → 404. Rule fields are checked through ListingsService.validateCreate against the next occurrence, so a rule can only
 * hold what a draft could.
 */
@Injectable()
export class RecurringRulesService {
  private readonly logger = new Logger(RecurringRulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProductAccessPolicy,
    private readonly listings: ListingsService,
    private readonly clock: SaversClock,
  ) {}

  async list(caller: ProductCaller, query: SaversRecurringRuleListQueryDto) {
    if (query.siteId !== undefined) await this.access.assertSiteInReach(caller, query.siteId);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const where: Prisma.RecurringListingRuleWhereInput = {
      organisationId: caller.organisationId,
      deletedAt: null,
      ...(query.siteId !== undefined
        ? { siteId: query.siteId }
        : caller.reach !== null
          ? { siteId: { in: caller.reach.length ? caller.reach : [0] } }
          : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.recurringListingRule.count({ where }),
      this.prisma.recurringListingRule.findMany({
        where,
        include: { product: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      rows: await this.views(rows),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async get(caller: ProductCaller, publicId: string): Promise<SaversRecurringRuleView> {
    return (await this.views([await this.findVisible(caller, publicId)]))[0];
  }

  async create(caller: ProductCaller, dto: SaversCreateRecurringRuleDto, idempotencyKey: string | null): Promise<SaversRecurringRuleView> {
    await this.access.assertCanWriteSite(caller, dto.siteId);
    const hash = idempotencyKey ? requestHash(dto) : null;
    if (idempotencyKey) {
      const earlier = await this.replay(caller, idempotencyKey, hash as string);
      if (earlier) return earlier;
    }
    const now = this.clock.now();
    const template = templateOf(dto);
    const fields = {
      daysOfWeek: weekdaysToIso(dto.daysOfWeek),
      windowStartLocal: dto.windowStartLocal,
      windowEndLocal: dto.windowEndLocal,
      availableFromLocal: dto.availableFromLocal ?? null,
      foodDateOffsetDays: dto.foodDateOffsetDays ?? 0,
    };
    const declaration = this.declarationFrom(caller, dto, now);
    const autoPublish = dto.autoPublish ?? false;
    if (autoPublish && !declaration) throw declarationRequired();
    const active = dto.active ?? true;

    const { productId, next } = await this.validate(caller, { siteId: dto.siteId, kind: dto.kind, productPublicId: dto.productId ?? null, template, ...fields }, now, null);
    let rule: RecurringListingRule;
    try {
      rule = await this.prisma.recurringListingRule.create({
        data: {
          organisationId: caller.organisationId,
          siteId: dto.siteId,
          productId,
          kind: dto.kind,
          template: template as Prisma.InputJsonValue,
          ...fields,
          autoPublish,
          active,
          nextOccurrenceDate: active ? (next?.occurrenceDate ?? null) : null,
          generateAt: active ? (next?.generateAt ?? null) : null,
          ...(declaration ?? {}),
          idempotencyKey,
          requestHash: hash,
          createdByUserId: caller.userId,
        },
      });
    } catch (err) {
      // Two requests with the same key at once: the loser returns the winner's rule.
      if (idempotencyKey && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const earlier = await this.replay(caller, idempotencyKey, hash as string);
        if (earlier) return earlier;
      }
      throw err;
    }
    return this.get(caller, rule.publicId);
  }

  async update(caller: ProductCaller, publicId: string, dto: SaversUpdateRecurringRuleDto): Promise<SaversRecurringRuleView> {
    const rule = await this.findVisible(caller, publicId);
    await this.access.assertCanWriteSite(caller, rule.siteId);
    const now = this.clock.now();
    const template: RecurringTemplate = { ...(rule.template as RecurringTemplate), ...templateOf(dto) };
    const fields = {
      daysOfWeek: dto.daysOfWeek !== undefined ? weekdaysToIso(dto.daysOfWeek) : rule.daysOfWeek,
      windowStartLocal: dto.windowStartLocal ?? rule.windowStartLocal,
      windowEndLocal: dto.windowEndLocal ?? rule.windowEndLocal,
      availableFromLocal: dto.availableFromLocal !== undefined ? dto.availableFromLocal : rule.availableFromLocal,
      foodDateOffsetDays: dto.foodDateOffsetDays ?? rule.foodDateOffsetDays,
    };
    const renewed = this.declarationFrom(caller, dto, now);
    const autoPublish = dto.autoPublish ?? rule.autoPublish;
    const declarationOk = renewed !== null || (declarationValid(rule.declarationRenewedAt, now) && rule.declarationTermsVersion === SAVERS_TERMS_VERSION);
    // Turning auto-publish on needs a current declaration; keeping it on with a lapsed one is allowed (it is then blocked).
    if (autoPublish && !rule.autoPublish && !declarationOk) throw declarationRequired();
    const active = dto.active ?? rule.active;

    // Dates already generated keep their listing; the next one is the first date after them.
    const latest = await this.prisma.recurringListingOccurrence.findFirst({
      where: { ruleId: rule.id },
      orderBy: { occurrenceDate: 'desc' },
      select: { occurrenceDate: true },
    });
    const { next } = await this.validate(
      caller,
      { siteId: rule.siteId, kind: rule.kind, productPublicId: rule.product?.publicId ?? null, template, ...fields },
      now,
      latest?.occurrenceDate ?? null,
    );
    await this.prisma.recurringListingRule.update({
      where: { id: rule.id },
      data: {
        template: template as Prisma.InputJsonValue,
        ...fields,
        autoPublish,
        active,
        nextOccurrenceDate: active ? (next?.occurrenceDate ?? null) : null,
        generateAt: active ? (next?.generateAt ?? null) : null,
        ...(renewed ?? {}),
      },
    });
    return this.get(caller, rule.publicId);
  }

  /**
   * DELETE: the rule stops generating and leaves the list; drafts still waiting for confirmation are removed (they were
   * never public). Listings already published stay as they are.
   */
  async remove(caller: ProductCaller, publicId: string): Promise<void> {
    const rule = await this.findVisible(caller, publicId);
    await this.access.assertCanWriteSite(caller, rule.siteId);
    await this.prisma.recurringListingRule.update({
      where: { id: rule.id },
      data: { active: false, deletedAt: this.clock.now(), nextOccurrenceDate: null, generateAt: null },
    });
    const waiting = await this.prisma.recurringListingOccurrence.findMany({
      where: { ruleId: rule.id, status: { in: [RecurringOccurrenceStatus.PENDING, RecurringOccurrenceStatus.AWAITING_CONFIRMATION] } },
      select: { id: true },
    });
    for (const o of waiting) await this.dropUnconfirmed(o.id, 'RULE_DELETED');
  }

  /**
   * POST /savers/listings/:id/confirm: publish a recurring draft (same rules, gate and declaration as publish). Anything
   * else (not generated by a rule, or no longer a draft) → 409.
   */
  async confirm(caller: ProductCaller, listingPublicId: string, dto: SaversPublishListingDto): Promise<SaversListingDetail> {
    const listing = await this.listings.findVisible(caller, listingPublicId);
    if (listing.recurringRuleId === null || listing.status !== 'DRAFT') {
      throw new ConflictException('Only a recurring listing waiting for confirmation can be confirmed.');
    }
    return this.listings.publish(caller, listingPublicId, dto);
  }

  /**
   * Ends an occurrence that was not confirmed (window over, or rule deleted): its draft is deleted when still a draft
   * (locked, so a confirm in flight wins or loses cleanly); a listing that was published meanwhile is kept.
   */
  async dropUnconfirmed(occurrenceId: number, reason: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const [occ] = await tx.$queryRaw<{ id: number; listingId: number | null; status: RecurringOccurrenceStatus }[]>`
        SELECT "id", "listingId", "status" FROM "recurring_listing_occurrences" WHERE "id" = ${occurrenceId} FOR UPDATE`;
      if (!occ || (occ.status !== RecurringOccurrenceStatus.PENDING && occ.status !== RecurringOccurrenceStatus.AWAITING_CONFIRMATION)) return;
      if (occ.listingId !== null) {
        const listing = await this.listings.lock(tx, occ.listingId);
        if (listing.status !== 'DRAFT') {
          await tx.recurringListingOccurrence.update({ where: { id: occ.id }, data: { status: RecurringOccurrenceStatus.PUBLISHED } });
          return;
        }
        await tx.saversListing.delete({ where: { id: listing.id } });
      }
      await tx.recurringListingOccurrence.update({ where: { id: occ.id }, data: { status: RecurringOccurrenceStatus.SKIPPED, reason } });
    });
  }

  // ─── Internals ──────────────────────────────────────────────────────────────

  private async findVisible(caller: ProductCaller, publicId: string): Promise<RuleWithProduct> {
    const rule = await this.prisma.recurringListingRule.findUnique({ where: { publicId }, include: { product: true } });
    if (!rule || rule.deletedAt !== null || rule.organisationId !== caller.organisationId) throw new NotFoundException();
    if (!(await this.access.isSiteInReach(caller, rule.siteId))) throw new NotFoundException();
    return rule;
  }

  private async replay(caller: ProductCaller, key: string, hash: string): Promise<SaversRecurringRuleView | null> {
    const earlier = await this.prisma.recurringListingRule.findUnique({
      where: { organisationId_idempotencyKey: { organisationId: caller.organisationId, idempotencyKey: key } },
      include: { product: true },
    });
    if (!earlier) return null;
    if (earlier.requestHash !== hash) throw idempotencyConflict();
    return (await this.views([earlier]))[0];
  }

  /** A declaration sent with the request (renews it for 7 days), or null. */
  private declarationFrom(
    caller: ProductCaller,
    dto: { declarationAccepted?: boolean; termsVersion?: string },
    now: Date,
  ): { declarationRenewedAt: Date; declarationUserId: number; declarationTermsVersion: string } | null {
    if (dto.declarationAccepted === undefined) return null;
    if (dto.declarationAccepted !== true) throw declarationRequired();
    if (dto.termsVersion !== SAVERS_TERMS_VERSION) throw termsRequired({ termsVersion: SAVERS_TERMS_VERSION });
    return { declarationRenewedAt: now, declarationUserId: caller.userId, declarationTermsVersion: dto.termsVersion };
  }

  /**
   * The rule as the next occurrence's draft must pass create's checks (prices, quantity, window, use-by, allergens,
   * product). Returns the product id and the next occurrence (after `generatedThrough`, the last date generated).
   */
  private async validate(
    caller: ProductCaller,
    r: {
      siteId: number;
      kind: ProductKind;
      productPublicId: string | null;
      template: RecurringTemplate;
      daysOfWeek: number[];
      windowStartLocal: string;
      windowEndLocal: string;
      availableFromLocal: string | null;
      foodDateOffsetDays: number;
    },
    now: Date,
    generatedThrough: Date | null,
  ): Promise<{ productId: number | null; next: OccurrenceTimes | null }> {
    if (r.template.quantityTotal === undefined) throw new BadRequestException('quantityTotal is required');
    if (r.template.foodDateType === undefined) throw new BadRequestException('foodDateType is required');
    if (r.template.foodDateTime && r.template.foodDateType !== FoodDateType.USE_BY) {
      throw new BadRequestException('foodDateTime is only for a use-by date.');
    }
    const ctx = await this.listings.siteContext(r.siteId, now);
    const schedule = scheduleOf(r, ctx.timezone);
    const next = nextOccurrence(schedule, now, generatedThrough);
    if (!next) throw new BadRequestException('Choose at least one day.');
    const { product } = await this.listings.validateCreate(caller, occurrenceCreateDto(r, r.productPublicId, next));
    return { productId: product?.id ?? null, next };
  }

  private async views(rules: RuleWithProduct[]): Promise<SaversRecurringRuleView[]> {
    if (!rules.length) return [];
    const now = this.clock.now();
    const ids = rules.map((r) => r.id);
    const siteIds = [...new Set(rules.map((r) => r.siteId))];
    const [sites, last] = await Promise.all([
      this.prisma.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, timezone: true, market: { select: { timezoneDefault: true } } } }),
      this.prisma.$queryRaw<{ ruleId: number; occurrenceDate: Date; status: RecurringOccurrenceStatus; reason: string | null; listingPublicId: string | null }[]>`
        SELECT DISTINCT ON (o."ruleId") o."ruleId", o."occurrenceDate", o."status", o."reason", l."publicId" AS "listingPublicId"
        FROM "recurring_listing_occurrences" o
        LEFT JOIN "savers_listings" l ON l."id" = o."listingId"
        WHERE o."ruleId" IN (${Prisma.join(ids)})
        ORDER BY o."ruleId", o."occurrenceDate" DESC`,
    ]);
    const tzOf = new Map(sites.map((s) => [s.id, s.timezone ?? s.market?.timezoneDefault ?? 'UTC']));
    const lastOf = new Map(last.map((l) => [l.ruleId, l]));
    return rules.map((rule) => {
      const tpl = rule.template as RecurringTemplate;
      const p = rule.product;
      const timezone = tzOf.get(rule.siteId) ?? 'UTC';
      const pick = <T>(v: T | undefined, fallback: T | null | undefined): T | null => (v !== undefined ? v : (fallback ?? null));
      const declarationCurrent = declarationValid(rule.declarationRenewedAt, now) && rule.declarationTermsVersion === SAVERS_TERMS_VERSION;
      const lastOcc = lastOf.get(rule.id);
      const next = rule.active && rule.nextOccurrenceDate ? occurrenceTimes(scheduleOf(rule, timezone), rule.nextOccurrenceDate) : null;
      return {
        id: rule.publicId,
        siteId: rule.siteId,
        siteTimezone: timezone,
        productId: p?.publicId ?? null,
        kind: rule.kind,
        name: pick(tpl.name, p?.name),
        description: pick(tpl.description, p?.description),
        categoryKey: pick(tpl.categoryKey, p?.categoryKey),
        customCategory: customCategoryFor(
          pick(tpl.categoryKey, p?.categoryKey) ?? '',
          pick(tpl.customCategory, p?.customCategory),
        ),
        foodType: pick(tpl.foodType, p?.foodType),
        imageUrl: pick(tpl.imageUrl, p?.imageUrl),
        allergens: tpl.allergens ?? p?.allergens ?? [],
        mayContainAllergens: tpl.mayContainAllergens ?? p?.mayContainAllergens ?? false,
        dietary: tpl.dietary ?? p?.dietary ?? [],
        typicalContents: tpl.typicalContents ?? p?.typicalContents ?? [],
        storage: pick(tpl.storage, p?.storage),
        instructions: tpl.instructions ?? null,
        referencePriceMinor: pick(tpl.referencePriceMinor, p?.defaultReferencePriceMinor),
        saverPriceMinor: pick(tpl.saverPriceMinor, p?.defaultSaverPriceMinor),
        quantityTotal: tpl.quantityTotal as number,
        maxPerCustomer: tpl.maxPerCustomer ?? null,
        foodDateType: tpl.foodDateType as FoodDateType,
        foodDateOffsetDays: rule.foodDateOffsetDays,
        foodDateTime: tpl.foodDateTime ?? null,
        daysOfWeek: isoToWeekdays(rule.daysOfWeek),
        windowStartLocal: rule.windowStartLocal,
        windowEndLocal: rule.windowEndLocal,
        availableFromLocal: rule.availableFromLocal,
        autoPublish: rule.autoPublish,
        declarationRenewedAt: rule.declarationRenewedAt?.toISOString() ?? null,
        declarationExpiresAt: rule.declarationRenewedAt ? new Date(rule.declarationRenewedAt.getTime() + DECLARATION_VALID_MS).toISOString() : null,
        autoPublishBlocked: rule.autoPublish && !declarationCurrent,
        active: rule.active,
        nextOccurrence: next
          ? { date: ymd(next.occurrenceDate), collectionStart: next.collectionStart.toISOString(), collectionEnd: next.collectionEnd.toISOString(), generateAt: next.generateAt.toISOString() }
          : null,
        lastOccurrence: lastOcc
          ? { date: ymd(lastOcc.occurrenceDate), status: lastOcc.status, reason: lastOcc.reason, listingId: lastOcc.listingPublicId }
          : null,
        createdAt: rule.createdAt.toISOString(),
        updatedAt: rule.updatedAt.toISOString(),
      };
    });
  }
}

function templateOf(dto: Partial<Record<TemplateField, unknown>>): RecurringTemplate {
  const out: Record<string, unknown> = {};
  for (const f of RECURRING_TEMPLATE_FIELDS) if (dto[f] !== undefined) out[f] = dto[f];
  return out as RecurringTemplate;
}
