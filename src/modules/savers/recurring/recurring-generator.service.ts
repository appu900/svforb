import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { RecurringListingRule, RecurringOccurrenceStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SAVERS_TERMS_VERSION } from '../activation/activation.constants';
import { ActivationService } from '../activation/activation.service';
import { ListingsService } from '../listings/listings.service';
import { SAVERS_BUSINESS_NOTIFIER, SaversBusinessNotifier } from '../notifications/savers-business-notifier';
import { ProductCaller } from '../products/product-access';
import { SaversClock } from '../savers-clock';
import { occurrenceCreateDto, RecurringRulesService, RecurringTemplate, scheduleOf } from './recurring-rules.service';
import { declarationValid, nextOccurrence, occurrenceTimes } from './recurring.schedule';

/** Rules / occurrences handled per pass; the next run (5 minutes) picks up the rest. */
export const RECURRING_BATCH = 200;
/** A PENDING occurrence, or a draft not yet notified, older than this is retried by the repair pass. */
const REPAIR_AFTER_MS = 2 * 60 * 1000;

/** SAVERS_* code of a refused step, for the occurrence `reason`. */
export function reasonOf(err: unknown): string {
  if (err instanceof HttpException) {
    const body = err.getResponse();
    if (body && typeof body === 'object' && typeof (body as { code?: unknown }).code === 'string') return (body as { code: string }).code;
    return err.getStatus() === 404 ? 'NOT_FOUND' : 'INVALID';
  }
  return 'ERROR';
}

/**
 * Generates recurring listings (S14a, SPEC §5.8) 24 h before each collection window, in the site's timezone. Every
 * step is idempotent and safe to run twice or on two instances at once:
 * 1. claim: the rule row is locked (SKIP LOCKED) and an occurrence (ruleId, date) is inserted (unique), then the rule
 *    moves on to its next date;
 * 2. create: the draft goes through ListingsService.create (same validation and events as a business draft), linked to
 *    the occurrence in the same transaction (PENDING → AWAITING_CONFIRMATION only once);
 * 3. settle: once per occurrence (`notifiedAt` claimed first), auto-publish under the rule's declaration when it is under
 *    7 days old, else push SAVERS_RECURRING_CONFIRM;
 * 4. drafts still unconfirmed when their window ends are deleted (never public) and the occurrence is SKIPPED.
 * A failure on one rule is logged and never stops the sweep.
 */
@Injectable()
export class RecurringGeneratorService {
  private readonly logger = new Logger(RecurringGeneratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly listings: ListingsService,
    private readonly rules: RecurringRulesService,
    private readonly activation: ActivationService,
    private readonly clock: SaversClock,
    @Inject(SAVERS_BUSINESS_NOTIFIER) private readonly notifier: SaversBusinessNotifier,
  ) {}

  /** The 5-minute job. */
  async sweep(): Promise<{ generated: number; skipped: number }> {
    const generated = await this.generateDue();
    await this.repair();
    const skipped = await this.skipUnconfirmed();
    return { generated, skipped };
  }

  /** Claims and creates every due occurrence (generateAt ≤ now). */
  async generateDue(): Promise<number> {
    const now = this.clock.now();
    const due = await this.prisma.recurringListingRule.findMany({
      where: { active: true, deletedAt: null, generateAt: { lte: now } },
      orderBy: { generateAt: 'asc' },
      take: RECURRING_BATCH,
      select: { id: true },
    });
    let generated = 0;
    for (const { id } of due) {
      try {
        // A rule can owe more than one date (the job was down, or the date it had was missed): claim until it is not due.
        for (let i = 0; i < 8; i++) {
          const claimed = await this.claim(id);
          if (claimed.occurrenceId !== null) {
            await this.process(claimed.occurrenceId);
            generated++;
          }
          if (!claimed.stillDue) break;
        }
      } catch (err) {
        this.logger.error(`Recurring rule ${id} not generated: ${(err as Error).message}`);
      }
    }
    return generated;
  }

  /**
   * Locks the due rule, records its next occurrence (once) and moves the rule on. A date whose window has already ended
   * (the job was down) is passed over without an occurrence. Returns the occurrence to process (or null) and whether the
   * rule's next date is already due too.
   */
  async claim(ruleId: number): Promise<{ occurrenceId: number | null; stillDue: boolean }> {
    const now = this.clock.now();
    return this.prisma.$transaction(async (tx) => {
      const [rule] = await tx.$queryRaw<RecurringListingRule[]>`
        SELECT * FROM "recurring_listing_rules"
        WHERE "id" = ${ruleId} AND "active" AND "deletedAt" IS NULL AND "generateAt" <= ${now}
        FOR UPDATE SKIP LOCKED`;
      if (!rule || !rule.nextOccurrenceDate) return { occurrenceId: null, stillDue: false };
      const site = await tx.site.findUniqueOrThrow({ where: { id: rule.siteId }, select: { timezone: true, market: { select: { timezoneDefault: true } } } });
      const schedule = scheduleOf(rule, site.timezone ?? site.market?.timezoneDefault ?? 'UTC');
      const times = occurrenceTimes(schedule, rule.nextOccurrenceDate);
      let occurrenceId: number | null = null;
      if (times.collectionEnd.getTime() > now.getTime()) {
        await tx.recurringListingOccurrence.createMany({
          data: [{ ruleId: rule.id, occurrenceDate: times.occurrenceDate, collectionStart: times.collectionStart, collectionEnd: times.collectionEnd }],
          skipDuplicates: true,
        });
        const occ = await tx.recurringListingOccurrence.findUniqueOrThrow({
          where: { ruleId_occurrenceDate: { ruleId: rule.id, occurrenceDate: times.occurrenceDate } },
          select: { id: true, status: true },
        });
        if (occ.status === RecurringOccurrenceStatus.PENDING) occurrenceId = occ.id;
      }
      const next = nextOccurrence(schedule, now, times.occurrenceDate);
      await tx.recurringListingRule.update({
        where: { id: rule.id },
        data: { nextOccurrenceDate: next?.occurrenceDate ?? null, generateAt: next?.generateAt ?? null },
      });
      return { occurrenceId, stillDue: next !== null && next.generateAt.getTime() <= now.getTime() };
    });
  }

  /** Moves one occurrence on as far as it can go now. Never throws for business reasons (they become `reason`). */
  async process(occurrenceId: number): Promise<void> {
    const now = this.clock.now();
    let occ = await this.prisma.recurringListingOccurrence.findUniqueOrThrow({
      where: { id: occurrenceId },
      include: { rule: { include: { product: { select: { publicId: true } } } } },
    });
    const rule = occ.rule;
    if (occ.status === RecurringOccurrenceStatus.PENDING) {
      if (rule.deletedAt !== null) return this.skip(occ.id, 'RULE_DELETED');
      if (occ.collectionEnd.getTime() <= now.getTime()) return this.skip(occ.id, 'MISSED');
      try {
        // R-LST-10 first: a site that cannot sell (Savers off, payouts not ready…) gets no draft and no push.
        await this.activation.assertCanList(rule.organisationId, rule.siteId);
        const site = await this.listings.siteContext(rule.siteId, now);
        // The window recorded at claim time; availability and food date from the rule as it is now.
        const times = { ...occurrenceTimes(scheduleOf(rule, site.timezone), occ.occurrenceDate), collectionStart: occ.collectionStart, collectionEnd: occ.collectionEnd };
        await this.listings.createRow(
          systemCaller(rule),
          occurrenceCreateDto({ siteId: rule.siteId, kind: rule.kind, template: rule.template as RecurringTemplate }, rule.product?.publicId ?? null, times),
          { ruleId: rule.id, occurrenceId: occ.id },
        );
      } catch (err) {
        const fresh = await this.prisma.recurringListingOccurrence.findUniqueOrThrow({ where: { id: occ.id }, select: { status: true } });
        if (fresh.status === RecurringOccurrenceStatus.PENDING) {
          this.logger.warn(`Recurring occurrence ${occ.id} (rule ${rule.id}) skipped: ${(err as Error).message}`);
          return this.skip(occ.id, reasonOf(err));
        }
        // Another run linked it meanwhile: carry on with that one.
      }
      occ = await this.prisma.recurringListingOccurrence.findUniqueOrThrow({
        where: { id: occurrenceId },
        include: { rule: { include: { product: { select: { publicId: true } } } } },
      });
    }
    if (occ.status !== RecurringOccurrenceStatus.AWAITING_CONFIRMATION || occ.notifiedAt !== null || occ.listingId === null) return;
    // Settle once: whoever sets notifiedAt does the auto-publish or the push.
    const claimed = await this.prisma.recurringListingOccurrence.updateMany({
      where: { id: occ.id, status: RecurringOccurrenceStatus.AWAITING_CONFIRMATION, notifiedAt: null },
      data: { notifiedAt: now },
    });
    if (claimed.count !== 1) return;

    let reason: 'CONFIRM' | 'DECLARATION_EXPIRED' | 'AUTO_PUBLISH_FAILED' = 'CONFIRM';
    let code: string | null = null;
    if (rule.autoPublish) {
      const current =
        declarationValid(rule.declarationRenewedAt, now) && rule.declarationTermsVersion === SAVERS_TERMS_VERSION && rule.declarationUserId !== null;
      if (!current) {
        reason = 'DECLARATION_EXPIRED';
      } else {
        try {
          await this.listings.publishRecurring(occ.listingId, {
            userId: rule.declarationUserId as number,
            termsVersion: rule.declarationTermsVersion as string,
            acceptedAt: rule.declarationRenewedAt as Date,
          });
          return; // publishDraft marked the occurrence PUBLISHED
        } catch (err) {
          reason = 'AUTO_PUBLISH_FAILED';
          code = reasonOf(err);
          this.logger.warn(`Recurring listing ${occ.listingId} not auto-published: ${(err as Error).message}`);
        }
      }
      await this.prisma.recurringListingOccurrence.update({ where: { id: occ.id }, data: { reason: code ?? reason } });
    }
    const listing = await this.prisma.saversListing.findUnique({ where: { id: occ.listingId }, select: { publicId: true, name: true, status: true } });
    if (!listing || listing.status !== 'DRAFT') return;
    const ctx = await this.listings.siteContext(rule.siteId, now).catch(() => null);
    await this.notifier.recurringConfirm({
      organisationId: rule.organisationId,
      siteId: rule.siteId,
      listingId: listing.publicId,
      ruleId: rule.publicId,
      name: listing.name,
      collectionStart: occ.collectionStart,
      timezone: ctx?.timezone ?? 'UTC',
      now,
      reason,
      code,
    });
  }

  /** Occurrences a crashed or failed run left half-way (PENDING, or a draft nobody was told about). */
  async repair(): Promise<void> {
    const now = this.clock.now();
    const stale = await this.prisma.recurringListingOccurrence.findMany({
      where: {
        collectionEnd: { gt: now },
        createdAt: { lt: new Date(now.getTime() - REPAIR_AFTER_MS) },
        OR: [{ status: RecurringOccurrenceStatus.PENDING }, { status: RecurringOccurrenceStatus.AWAITING_CONFIRMATION, notifiedAt: null }],
      },
      orderBy: { collectionEnd: 'asc' },
      take: RECURRING_BATCH,
      select: { id: true },
    });
    for (const { id } of stale) {
      try {
        await this.process(id);
      } catch (err) {
        this.logger.error(`Recurring occurrence ${id} not repaired: ${(err as Error).message}`);
      }
    }
  }

  /** "Confirm or skip": a draft not confirmed by the end of its window is removed and the occurrence SKIPPED. */
  async skipUnconfirmed(): Promise<number> {
    const now = this.clock.now();
    const over = await this.prisma.recurringListingOccurrence.findMany({
      where: {
        status: { in: [RecurringOccurrenceStatus.PENDING, RecurringOccurrenceStatus.AWAITING_CONFIRMATION] },
        collectionEnd: { lte: now },
      },
      orderBy: { collectionEnd: 'asc' },
      take: RECURRING_BATCH,
      select: { id: true, status: true },
    });
    let skipped = 0;
    for (const o of over) {
      try {
        await this.rules.dropUnconfirmed(o.id, o.status === RecurringOccurrenceStatus.PENDING ? 'MISSED' : 'NOT_CONFIRMED');
        skipped++;
      } catch (err) {
        this.logger.error(`Recurring occurrence ${o.id} not closed: ${(err as Error).message}`);
      }
    }
    return skipped;
  }

  /** Right after a rule is created or changed: generate now if its next date is already within 24 h. Never throws. */
  async generateRuleNow(rulePublicId: string): Promise<void> {
    try {
      const rule = await this.prisma.recurringListingRule.findUnique({ where: { publicId: rulePublicId }, select: { id: true } });
      if (!rule) return;
      for (let i = 0; i < 8; i++) {
        const claimed = await this.claim(rule.id);
        if (claimed.occurrenceId !== null) await this.process(claimed.occurrenceId);
        if (!claimed.stillDue) break;
      }
    } catch (err) {
      this.logger.warn(`Recurring rule ${rulePublicId} not generated inline (the sweep retries): ${(err as Error).message}`);
    }
  }

  private async skip(occurrenceId: number, reason: string): Promise<void> {
    await this.prisma.recurringListingOccurrence.updateMany({
      where: { id: occurrenceId, status: RecurringOccurrenceStatus.PENDING },
      data: { status: RecurringOccurrenceStatus.SKIPPED, reason },
    });
  }
}

/**
 * The generator acts for the rule's organisation on the rule's own site (validated when the rule was written), as the
 * user who created it (the draft's createdByUserId). Not a head-office caller: it never saves products.
 */
function systemCaller(rule: Pick<RecurringListingRule, 'organisationId' | 'createdByUserId'>): ProductCaller {
  return { userId: rule.createdByUserId, organisationId: rule.organisationId, reach: null, role: null, isHeadOffice: false, viewOnly: false, tokenSiteId: null };
}

