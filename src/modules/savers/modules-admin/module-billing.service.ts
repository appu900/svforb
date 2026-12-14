import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import {
  AuditArea,
  BillingModel,
  ModuleKey,
  ModulePriceKey,
  Prisma,
  SubscriptionStatus,
} from '@prisma/client';
// eslint-disable-next-line @typescript-eslint/no-require-imports
import Stripe = require('stripe');
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { BillingService } from '../../billing/services/billing.service';
import { StripeService } from '../../billing/services/stripe.service';
import { firstDayOfNextMonth, previewMonthlyFee } from '../../marketplace-core/modules/fee-preview';
import {
  ModuleSwitchActor,
  ModuleSwitchResult,
  ModuleSwitchService,
  PAID_SITE_MODULES,
} from '../../marketplace-core/modules/module-switch.service';
import { LIVE_STATUSES } from '../../subscriptions/subscription.constants';
import { SaversClock } from '../savers-clock';
import { alreadyModuleBilling, ModuleBillingBlock, moduleBillingUnavailable } from '../savers.errors';
import { ModulesViewService } from './modules-view.service';
import { pagination } from '../admin/admin-businesses.service';

/** Advisory-lock namespace for one organisation's module billing (one sync at a time per org). */
const LOCK_NAMESPACE = 5316;
const LOCK_TIMEOUT_MS = 60_000;
const RECONCILE_BATCH = 100;
const PLACEHOLDER = 'none';

export const MODULE_BILLING_AUDIT = {
  OPT_IN: 'billing.modules_opt_in',
  BILLING_CODE_SET: 'site.billing_code_set',
} as const;

/** Names on invoice lines. */
export const MODULE_PRICE_LABEL: Record<ModulePriceKey, string> = {
  MFC: 'Make Food Count',
  CONNECT: 'Saveful Connect',
  MFC_CONNECT: 'Make Food Count + Saveful Connect',
  SELL_MORE: 'Sell More',
};

/** One subscription item: one per site (its module price), Sell More for the org, or a $0 placeholder. */
export interface DesiredItem {
  /** Item identity on the subscription: "site:<id>", "org:SELL_MORE" or "org:none". */
  key: string;
  /** Stripe product identity (ModuleBillingProduct.key): "site:<id>:<priceKey>", "org:<orgId>:SELL_MORE|none". */
  productKey: string;
  siteId: number | null;
  priceKey: ModulePriceKey | null;
  amountMinor: number;
  /** "<Site name> · <Module>" + " · <billingCode>" when set. */
  name: string;
}

interface DesiredState {
  currency: string;
  timezone: string;
  items: DesiredItem[];
  totalMinor: number;
  complete: boolean;
  /** Org has its own price rows; their currency must match the subscription's. */
  priceCurrency: string | null;
  sites: {
    siteId: number;
    name: string | null;
    billingCode: string | null;
    priceKey: ModulePriceKey | null;
    monthlyFeeMinor: number | null;
    modules: { MFC: boolean; CONNECT: boolean; SAVERS: boolean };
  }[];
}

export type SyncMode = 'SWITCH' | 'RECONCILE';

/** Invoice-line name: "<Site> · <Module>" plus " · <billingCode>" when set (S16 task 6). Stripe caps names at 250. */
export function itemName(siteName: string, priceKey: ModulePriceKey, billingCode: string | null): string {
  const parts = [siteName.trim() || 'Site', MODULE_PRICE_LABEL[priceKey]];
  if (billingCode?.trim()) parts.push(billingCode.trim());
  return parts.join(' · ').slice(0, 250);
}

/** Trimmed, ≤ 40 printable characters, or null to clear. */
export function normaliseBillingCode(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const code = raw.trim();
  if (!code) return null;
  if (code.length > 40) throw new BadRequestException('billingCode must be 40 characters or fewer');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(code)) throw new BadRequestException('billingCode cannot contain control characters');
  return code;
}

/**
 * S16 module billing (R-MOD-05..07, client answers Q1–Q3). Reuses the org's existing Stripe subscription: one item per
 * site (its module price) on one monthly invoice, anchored on the 1st (org timezone).
 * - Opt-in only. PLAN organisations are never read or written by anything here (every path checks billingModel).
 * - Switch on (or a dearer price) → Stripe `always_invoice`: the rest of this month is charged now.
 * - Switch off → the site keeps it until the 1st (ModuleSwitchService sets offFrom); the item leaves the subscription
 *   now with no proration, so there is no credit and next month's invoice no longer has it. Re-enabling before the 1st
 *   puts the item back without charging again.
 * - Background reconciles never charge: they only fix the next invoice (proration none) and push name changes.
 * Every sync reads the live Stripe subscription and converges on the desired items, under a per-org advisory lock.
 */
@Injectable()
export class ModuleBillingService implements OnModuleInit {
  private readonly logger = new Logger(ModuleBillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripeService: StripeService,
    private readonly billing: BillingService,
    private readonly view: ModulesViewService,
    private readonly switches: ModuleSwitchService,
    private readonly clock: SaversClock,
  ) {}

  onModuleInit(): void {
    this.billing.registerModuleBillingSync((orgId) => this.sync(orgId, 'SWITCH').then(() => undefined));
    this.switches.registerAfterSwitchHandler((orgId, result) => this.afterSwitch(orgId, result));
  }

  private get stripe(): Stripe {
    return this.stripeService.stripe;
  }

  // ─── Opt-in (task 3) ───────────────────────────────────────────────────────

  /**
   * `confirm` false → a preview (current plan vs module fee from the 1st). `confirm` true → from the 1st of next
   * month the subscription carries one item per site; the plan runs until then and its unused part is credited.
   */
  async switchToModules(
    organisationId: number,
    actor: ModuleSwitchActor,
    opts: { confirm: boolean; reason?: string | null; via: 'SELF' | 'ADMIN' },
  ) {
    const org = await this.prisma.organisation.findUnique({
      where: { id: organisationId },
      select: { id: true, name: true, billingModel: true },
    });
    if (!org) throw new NotFoundException('Organisation not found');
    if (org.billingModel === BillingModel.MODULES) throw alreadyModuleBilling();

    const sub = await this.prisma.orgSubscription.findUnique({
      where: { organisationId },
      include: { plan: { select: { displayName: true } } },
    });
    const block = this.optInBlock(sub);
    if (block) throw moduleBillingUnavailable(block);

    const stripeSub = await this.stripe.subscriptions.retrieve(sub!.stripeSubscriptionId!);
    const now = this.clock.now();
    const desired = await this.desired(organisationId, now);
    const startsAt = firstDayOfNextMonth(now, desired.timezone);
    const subCurrency = (stripeSub.currency ?? 'aud').toLowerCase();

    const currentPlan = {
      name: sub!.plan.displayName,
      currency: subCurrency.toUpperCase(),
      amountMinor: stripeSub.items.data.reduce((sum, i) => sum + (i.price?.unit_amount ?? 0) * (i.quantity ?? 1), 0),
      interval: stripeSub.items.data[0]?.price?.recurring?.interval ?? 'month',
    };
    const preview = {
      billingModel: BillingModel.PLAN,
      startsOn: startsAt.date,
      /** CONTRACT B.8 name for startsOn: the first module invoice. */
      nextInvoiceOn: startsAt.date,
      currency: desired.currency.toUpperCase(),
      currentPlan,
      /** CONTRACT B.8: the plan per month (an annual plan / 12, rounded). */
      currentMonthlyMinor:
        currentPlan.interval === 'year' ? Math.round(currentPlan.amountMinor / 12) : currentPlan.amountMinor,
      /** CONTRACT B.8: the module fee per month from startsOn (= monthlyFeeMinor). */
      newMonthlyMinor: desired.totalMinor,
      sites: desired.sites,
      /** CONTRACT B.8 name for sites. */
      lines: desired.sites,
      monthlyFeeMinor: desired.totalMinor,
      complete: desired.complete,
    };
    if (!opts.confirm) return { type: 'PREVIEW' as const, ...preview };

    const currencyBlock = this.currencyBlock(desired, subCurrency);
    if (currencyBlock) throw moduleBillingUnavailable(currencyBlock);

    return this.withOrgLock(organisationId, async () => {
      // Re-read under the lock: a second confirm racing this one sees MODULES and stops.
      const again = await this.prisma.organisation.findUnique({ where: { id: organisationId }, select: { billingModel: true } });
      if (again?.billingModel === BillingModel.MODULES) throw alreadyModuleBilling();
      const latest = await this.prisma.orgSubscription.findUnique({ where: { organisationId } });
      if (!latest?.stripeSubscriptionId || latest.stripeSubscriptionId !== sub!.stripeSubscriptionId) {
        throw moduleBillingUnavailable('NO_SUBSCRIPTION');
      }

      await this.billing.releasePlanSchedule(organisationId, latest.stripeScheduleId);
      const products = await this.ensureProducts(organisationId, desired.items);
      const scheduleId = await this.createOptInSchedule(organisationId, latest.stripeSubscriptionId, startsAt.at, desired, products);

      const state = await this.view.context(organisationId);
      try {
        await this.prisma.$transaction(async (tx) => {
          // The plan decided MFC/CONNECT until now; write that down so module billing starts from what they have.
          for (const module of PAID_SITE_MODULES) {
            await tx.orgModule.upsert({
              where: { organisationId_module: { organisationId, module } },
              create: { organisationId, module, enabled: state.input.orgModules[module] === true, updatedByUserId: actor.userId },
              update: {},
            });
          }
          await tx.organisation.update({ where: { id: organisationId }, data: { billingModel: BillingModel.MODULES } });
          await tx.orgSubscription.update({
            where: { organisationId },
            data: {
              modulesBillingFrom: startsAt.at,
              stripeScheduleId: scheduleId,
              pendingPlanId: null,
              pendingBillingCycle: null,
              pendingChangeEffectiveAt: null,
            },
          });
          await tx.auditLog.create({
            data: {
              organisationId,
              actorUserId: actor.userId,
              actorName: actor.name,
              actorEmail: actor.email,
              area: AuditArea.MODULES,
              action: MODULE_BILLING_AUDIT.OPT_IN,
              entityType: 'Organisation',
              entityId: organisationId,
              entityLabel: org.name,
              previousValue: { billingModel: BillingModel.PLAN, plan: currentPlan },
              newValue: {
                billingModel: BillingModel.MODULES,
                startsOn: startsAt.date,
                monthlyFeeMinor: desired.totalMinor,
                currency: desired.currency.toUpperCase(),
                via: opts.via,
                reason: opts.reason ?? null,
              },
              summary: `Moved to module billing from ${startsAt.date}${opts.reason ? ` (${opts.reason})` : ''}`,
              ipAddress: actor.ipAddress ?? null,
              userAgent: actor.userAgent ?? null,
            },
          });
        });
      } catch (err) {
        // Nothing local changed: undo the Stripe side so the plan keeps renewing as before.
        await this.stripe.subscriptionSchedules.release(scheduleId).catch((e: Error) =>
          this.logger.error(`Could not release opt-in schedule ${scheduleId} for org=${organisationId}: ${e.message}`),
        );
        throw err;
      }

      this.logger.log(`Module billing opt-in: org=${organisationId} from=${startsAt.date} fee=${desired.totalMinor} via=${opts.via}`);
      return { type: 'SWITCHED' as const, ...preview, billingModel: BillingModel.MODULES };
    });
  }

  private optInBlock(
    sub: { status: SubscriptionStatus; stripeSubscriptionId: string | null } | null,
  ): ModuleBillingBlock | null {
    if (!sub) return 'NO_SUBSCRIPTION';
    if (!sub.stripeSubscriptionId) return 'NOT_CARD_BILLED';
    if (sub.status === SubscriptionStatus.TRIALING) return 'TRIALING';
    if (sub.status === SubscriptionStatus.PAST_DUE) return 'PAST_DUE';
    if (sub.status !== SubscriptionStatus.ACTIVE) return 'NOT_ACTIVE';
    return null;
  }

  private currencyBlock(desired: DesiredState, subCurrency: string): ModuleBillingBlock | null {
    if (desired.priceCurrency && desired.priceCurrency.toLowerCase() !== subCurrency) return 'CURRENCY_MISMATCH';
    // Scope defaults (R-MOD-05) are Australian dollars; another currency needs the org's own prices.
    if (!desired.priceCurrency && subCurrency !== 'aud') return 'PRICES_INCOMPLETE';
    if (!desired.complete) return 'PRICES_INCOMPLETE';
    return null;
  }

  /** Phase 1: the plan as it is, until the 1st. Phase 2: the module items, billing anchored on the 1st. */
  private async createOptInSchedule(
    organisationId: number,
    subscriptionId: string,
    startsAt: Date,
    desired: DesiredState,
    products: Map<string, string>,
  ): Promise<string> {
    const schedule = await this.stripe.subscriptionSchedules.create({ from_subscription: subscriptionId });
    const current = schedule.phases?.[0];
    if (!current) {
      await this.stripe.subscriptionSchedules.release(schedule.id).catch(() => undefined);
      throw new BadRequestException('Your subscription has no current billing period.');
    }
    try {
      await this.stripe.subscriptionSchedules.update(schedule.id, {
        end_behavior: 'release',
        phases: [
          this.planPhase(current, Math.floor(startsAt.getTime() / 1000)),
          this.modulesPhase(organisationId, desired, products),
        ],
      });
    } catch (err) {
      await this.stripe.subscriptionSchedules.release(schedule.id).catch(() => undefined);
      throw err;
    }
    return schedule.id;
  }

  private planPhase(current: Stripe.SubscriptionSchedule.Phase, endDate: number): Stripe.SubscriptionScheduleUpdateParams.Phase {
    return {
      items: current.items.map((item) => ({
        price: typeof item.price === 'string' ? item.price : item.price.id,
        quantity: item.quantity ?? 1,
      })),
      start_date: current.start_date,
      end_date: endDate,
      proration_behavior: 'none',
    };
  }

  private modulesPhase(
    organisationId: number,
    desired: DesiredState,
    products: Map<string, string>,
  ): Stripe.SubscriptionScheduleUpdateParams.Phase {
    return {
      items: desired.items.map((d) => ({
        price_data: {
          currency: desired.currency.toLowerCase(),
          product: products.get(d.productKey)!,
          unit_amount: d.amountMinor,
          recurring: { interval: 'month' },
        },
        quantity: 1,
        metadata: this.itemMetadata(organisationId, d),
      })),
      // New billing period starts on the 1st; the unused part of the plan period is credited.
      billing_cycle_anchor: 'phase_start',
      proration_behavior: 'create_prorations',
      duration: { interval: 'month', interval_count: 1 },
      metadata: { orgId: String(organisationId), billingModel: BillingModel.MODULES },
    };
  }

  // ─── Sync (tasks 4–6) ──────────────────────────────────────────────────────

  private async afterSwitch(organisationId: number, result: ModuleSwitchResult): Promise<{ chargedNowMinor?: number }> {
    if (result.billingModel !== BillingModel.MODULES) return {};
    // A cancelled switch-off was paid for this month already: putting the item back must not charge again.
    const bySite = new Map<number, { cancelled: boolean; other: boolean }>();
    for (const a of result.applied) {
      if (a.siteId === null) continue;
      const s = bySite.get(a.siteId) ?? { cancelled: false, other: false };
      if (a.cancelledSwitchOff) s.cancelled = true;
      else s.other = true;
      bySite.set(a.siteId, s);
    }
    const noCharge = new Set([...bySite].filter(([, s]) => s.cancelled && !s.other).map(([id]) => id));
    const out = await this.sync(organisationId, 'SWITCH', noCharge);
    return { chargedNowMinor: out?.chargedNowMinor ?? 0 };
  }

  /**
   * Converges the Stripe subscription on the desired items. SWITCH charges increases now (`always_invoice`);
   * RECONCILE never charges. Returns what changed, or null when the org is not (or not yet) module-billed.
   */
  async sync(
    organisationId: number,
    mode: SyncMode,
    noChargeSiteIds: ReadonlySet<number> = new Set(),
  ): Promise<{ charged: number; changed: number; chargedNowMinor: number } | null> {
    return this.withOrgLock(organisationId, async () => {
      const org = await this.prisma.organisation.findUnique({
        where: { id: organisationId },
        select: { billingModel: true },
      });
      if (org?.billingModel !== BillingModel.MODULES) return null; // PLAN orgs: never touched
      const sub = await this.prisma.orgSubscription.findUnique({ where: { organisationId } });
      if (!sub?.stripeSubscriptionId || !LIVE_STATUSES.includes(sub.status)) {
        this.logger.warn(`Module billing sync skipped: org=${organisationId} has no live subscription`);
        return null;
      }

      const now = this.clock.now();
      const desired = await this.desired(organisationId, now);
      if (!desired.complete) {
        this.logger.warn(`Module billing sync: org=${organisationId} has lines without a price; those are left off`);
      }
      const products = await this.ensureProducts(organisationId, desired.items);

      if (sub.modulesBillingFrom && sub.modulesBillingFrom.getTime() > now.getTime() && sub.stripeScheduleId) {
        // Still on the plan until the 1st: the module items wait in the schedule's next phase.
        const schedule = await this.stripe.subscriptionSchedules.retrieve(sub.stripeScheduleId);
        const current = schedule.phases?.[0];
        if (current?.end_date) {
          await this.stripe.subscriptionSchedules.update(schedule.id, {
            end_behavior: 'release',
            phases: [this.planPhase(current, current.end_date), this.modulesPhase(organisationId, desired, products)],
          });
        }
        return { charged: 0, changed: desired.items.length, chargedNowMinor: 0 };
      }

      if (sub.stripeScheduleId && sub.modulesBillingFrom && sub.modulesBillingFrom.getTime() <= now.getTime()) {
        // The modules phase has started: hand the subscription back so items can be changed directly.
        await this.billing.releasePlanSchedule(organisationId, sub.stripeScheduleId);
      }

      const stripeSub = await this.stripe.subscriptions.retrieve(sub.stripeSubscriptionId);
      const currency = desired.currency.toLowerCase();
      const productToKey = await this.productKeys(organisationId);
      const current = new Map<string, Stripe.SubscriptionItem>();
      const strays: Stripe.SubscriptionItem[] = [];
      for (const item of stripeSub.items.data) {
        const productId = typeof item.price?.product === 'string' ? item.price.product : item.price?.product?.id;
        const key = (productId && productToKey.get(productId)) || item.metadata?.moduleBillingKey;
        if (key && !current.has(key)) current.set(key, item);
        else strays.push(item); // the old plan item, or a duplicate
      }

      const charge: Stripe.SubscriptionUpdateParams.Item[] = [];
      const free: Stripe.SubscriptionUpdateParams.Item[] = [];
      for (const d of desired.items) {
        const cur = current.get(d.key);
        current.delete(d.key);
        const product = products.get(d.productKey)!;
        const curAmount = cur ? (cur.price?.unit_amount ?? 0) * (cur.quantity ?? 1) : 0;
        const same =
          cur &&
          cur.price?.unit_amount === d.amountMinor &&
          (cur.quantity ?? 1) === 1 &&
          (cur.price?.currency ?? '').toLowerCase() === currency &&
          (typeof cur.price?.product === 'string' ? cur.price.product : cur.price?.product?.id) === product;
        if (same) continue;
        const entry: Stripe.SubscriptionUpdateParams.Item = {
          ...(cur ? { id: cur.id } : {}),
          price_data: { currency, product, unit_amount: d.amountMinor, recurring: { interval: 'month' } },
          quantity: 1,
          metadata: this.itemMetadata(organisationId, d),
        };
        const dearer = d.amountMinor > curAmount;
        const chargeable = mode === 'SWITCH' && dearer && !(d.siteId !== null && noChargeSiteIds.has(d.siteId));
        (chargeable ? charge : free).push(entry);
      }
      for (const item of [...current.values(), ...strays]) free.push({ id: item.id, deleted: true });

      // Additions first, so the subscription never has zero items.
      let chargedNowMinor = 0;
      if (charge.length) {
        const updated = await this.stripe.subscriptions.update(sub.stripeSubscriptionId, {
          items: charge,
          proration_behavior: 'always_invoice',
          expand: ['latest_invoice'],
        });
        const invoice = updated.latest_invoice;
        chargedNowMinor = invoice && typeof invoice !== 'string' ? (invoice.amount_due ?? 0) : 0;
      }
      if (free.length) {
        await this.stripe.subscriptions.update(sub.stripeSubscriptionId, {
          items: free,
          proration_behavior: 'none',
        });
      }
      if (charge.length || free.length) {
        this.logger.log(
          `Module billing ${mode.toLowerCase()}: org=${organisationId} charged=${charge.length} changed=${free.length}`,
        );
      }
      return { charged: charge.length, changed: charge.length + free.length, chargedNowMinor };
    });
  }

  /**
   * What the next invoice should hold: switches in effect, minus paid modules already switched off for the 1st,
   * priced from the 1st of next month (what the renewal charges; a mid-month charge is prorated from the same price).
   */
  async desired(organisationId: number, now: Date): Promise<DesiredState> {
    const ctx = await this.view.context(organisationId);
    const [sites, pendingOff, org, priceRow] = await Promise.all([
      this.prisma.site.findMany({
        where: { organisationId },
        select: { id: true, name: true, organisationName: true, billingCode: true },
      }),
      this.prisma.siteModule.findMany({
        where: { site: { organisationId }, enabled: true, offFrom: { gt: now } },
        select: { siteId: true, module: true },
      }),
      this.prisma.organisation.findUnique({ where: { id: organisationId }, select: { name: true } }),
      this.prisma.modulePrice.findFirst({ where: { organisationId }, orderBy: { id: 'desc' }, select: { currency: true } }),
    ]);
    const siteById = new Map(sites.map((s) => [s.id, s]));
    const off = new Set(pendingOff.map((p) => `${p.siteId}:${p.module}`));
    const input = {
      ...ctx.input,
      sites: ctx.input.sites.map((s) => {
        const modules: Partial<Record<ModuleKey, boolean>> = { ...(s.modules ?? {}) };
        for (const m of PAID_SITE_MODULES) if (off.has(`${s.siteId}:${m}`)) modules[m] = false;
        return { ...s, modules };
      }),
    };
    const from = firstDayOfNextMonth(now, ctx.timezone);
    const preview = previewMonthlyFee(input, now, { pricesAsOf: from.at });

    const items: DesiredItem[] = [];
    for (const line of preview.sites) {
      if (!line.priceKey || !line.monthlyFeeMinor || line.monthlyFeeMinor <= 0) continue;
      const site = siteById.get(line.siteId);
      const siteName = site?.name ?? site?.organisationName ?? `Site ${line.siteId}`;
      items.push({
        key: `site:${line.siteId}`,
        productKey: `site:${line.siteId}:${line.priceKey}`,
        siteId: line.siteId,
        priceKey: line.priceKey,
        amountMinor: line.monthlyFeeMinor,
        name: itemName(siteName, line.priceKey, site?.billingCode ?? null),
      });
    }
    if (preview.sellMore.enabled && preview.sellMore.monthlyFeeMinor && preview.sellMore.monthlyFeeMinor > 0) {
      items.push({
        key: 'org:SELL_MORE',
        productKey: `org:${organisationId}:SELL_MORE`,
        siteId: null,
        priceKey: ModulePriceKey.SELL_MORE,
        amountMinor: preview.sellMore.monthlyFeeMinor,
        name: `${org?.name ?? 'Organisation'} · ${MODULE_PRICE_LABEL.SELL_MORE}`.slice(0, 250),
      });
    }
    if (!items.length) {
      // A subscription cannot have zero items; a $0 line keeps it (and access) alive.
      items.push({
        key: `org:${PLACEHOLDER}`,
        productKey: `org:${organisationId}:${PLACEHOLDER}`,
        siteId: null,
        priceKey: null,
        amountMinor: 0,
        name: `${org?.name ?? 'Organisation'} · No paid modules`.slice(0, 250),
      });
    }

    return {
      currency: ctx.currency,
      timezone: ctx.timezone,
      items,
      totalMinor: preview.totalMinor,
      complete: preview.complete,
      priceCurrency: priceRow?.currency ?? null,
      sites: preview.sites.map((l) => ({
        siteId: l.siteId,
        name: l.name,
        billingCode: siteById.get(l.siteId)?.billingCode ?? null,
        priceKey: l.priceKey,
        monthlyFeeMinor: l.monthlyFeeMinor,
        modules: l.modules,
      })),
    };
  }

  private itemMetadata(organisationId: number, d: DesiredItem): Record<string, string> {
    return {
      moduleBillingKey: d.key,
      orgId: String(organisationId),
      ...(d.siteId !== null ? { siteId: String(d.siteId) } : {}),
      ...(d.priceKey ? { priceKey: d.priceKey } : {}),
    };
  }

  /** One Stripe product per (site, price) so the invoice line carries the site, module and billing code. */
  private async ensureProducts(organisationId: number, items: DesiredItem[]): Promise<Map<string, string>> {
    const keys = items.map((i) => i.productKey);
    const rows = await this.prisma.moduleBillingProduct.findMany({ where: { key: { in: keys } } });
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const out = new Map<string, string>();
    for (const item of items) {
      const row = byKey.get(item.productKey);
      if (row) {
        if (row.name !== item.name) {
          await this.stripe.products.update(row.stripeProductId, { name: item.name });
          await this.prisma.moduleBillingProduct.update({ where: { id: row.id }, data: { name: item.name } });
        }
        out.set(item.productKey, row.stripeProductId);
        continue;
      }
      const product = await this.stripe.products.create({
        name: item.name,
        metadata: { orgId: String(organisationId), moduleBillingProduct: item.productKey },
      });
      try {
        await this.prisma.moduleBillingProduct.create({
          data: { organisationId, key: item.productKey, stripeProductId: product.id, name: item.name },
        });
        out.set(item.productKey, product.id);
      } catch (err) {
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
        const winner = await this.prisma.moduleBillingProduct.findUniqueOrThrow({ where: { key: item.productKey } });
        out.set(item.productKey, winner.stripeProductId);
      }
    }
    return out;
  }

  /** Stripe product id → subscription item key, for every product this org has had. */
  private async productKeys(organisationId: number): Promise<Map<string, string>> {
    const rows = await this.prisma.moduleBillingProduct.findMany({
      where: { organisationId },
      select: { key: true, stripeProductId: true },
    });
    return new Map(
      rows.map((r) => {
        const [scope, id, what] = r.key.split(':');
        return [r.stripeProductId, scope === 'site' ? `site:${id}` : `org:${what}`];
      }),
    );
  }

  /** One module-billing change per organisation at a time (Postgres advisory lock held for the call). */
  private async withOrgLock<T>(organisationId: number, fn: () => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE}::int, ${organisationId}::int)`;
        return fn();
      },
      { maxWait: 10_000, timeout: LOCK_TIMEOUT_MS },
    );
  }

  // ─── Jobs ──────────────────────────────────────────────────────────────────

  /** 5-minute sweep: switch-offs due (offFrom ≤ now) become enabled = false. Never throws. */
  async sweepSwitchOffs(): Promise<void> {
    try {
      const n = await this.switches.applyDueSwitchOffs();
      if (n) this.logger.log(`Module switch-offs applied: ${n}`);
    } catch (err) {
      this.logger.error(`Module switch-off sweep failed: ${(err as Error).message}`);
    }
  }

  /**
   * Hourly: every MODULES organisation with a live subscription is reconciled (no charges): the plan schedule is
   * released once the modules phase started, prices from the 1st are pushed before the renewal, names follow billing
   * codes. One org failing never stops the rest. PLAN organisations are not selected.
   */
  async reconcileAll(): Promise<void> {
    if (!this.stripeService.isConfigured) return;
    let cursor = 0;
    for (;;) {
      let batch: { organisationId: number }[];
      try {
        batch = await this.prisma.orgSubscription.findMany({
          where: {
            organisationId: { gt: cursor },
            organisation: { billingModel: BillingModel.MODULES },
            status: { in: [...LIVE_STATUSES] },
            stripeSubscriptionId: { not: null },
          },
          select: { organisationId: true },
          orderBy: { organisationId: 'asc' },
          take: RECONCILE_BATCH,
        });
      } catch (err) {
        this.logger.error(`Module billing reconcile query failed: ${(err as Error).message}`);
        return;
      }
      for (const { organisationId } of batch) {
        try {
          await this.sync(organisationId, 'RECONCILE');
        } catch (err) {
          this.logger.error(`Module billing reconcile failed for org=${organisationId}: ${(err as Error).message}`);
        }
      }
      if (batch.length < RECONCILE_BATCH) return;
      cursor = batch[batch.length - 1].organisationId;
    }
  }

  // ─── Billing code (task 2) ─────────────────────────────────────────────────

  async setBillingCode(siteId: number, raw: string | null, reason: string, actor: ModuleSwitchActor) {
    const billingCode = normaliseBillingCode(raw);
    const site = await this.prisma.site.findUnique({
      where: { id: siteId },
      select: { id: true, organisationId: true, name: true, organisationName: true, billingCode: true },
    });
    if (!site) throw new NotFoundException('Site not found');
    const label = site.name ?? site.organisationName;
    if (site.billingCode !== billingCode) {
      await this.prisma.$transaction(async (tx) => {
        await tx.site.update({ where: { id: siteId }, data: { billingCode } });
        await tx.auditLog.create({
          data: {
            organisationId: site.organisationId,
            actorUserId: actor.userId,
            actorName: actor.name,
            actorEmail: actor.email,
            area: AuditArea.MODULES,
            action: MODULE_BILLING_AUDIT.BILLING_CODE_SET,
            entityType: 'Site',
            entityId: siteId,
            entityLabel: label,
            previousValue: { billingCode: site.billingCode },
            newValue: { billingCode, reason },
            summary: `Billing code for ${label} set to ${billingCode ?? '(none)'} (${reason})`,
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
          },
        });
      });
      // Invoice line names follow (no charge). Errors are logged; the hourly reconcile retries.
      await this.sync(site.organisationId, 'RECONCILE').catch((err: Error) =>
        this.logger.warn(`Billing code saved; invoice names not updated yet for org=${site.organisationId}: ${err.message}`),
      );
    }
    return { siteId, organisationId: site.organisationId, billingCode };
  }

  // ─── Past due (task 7) ─────────────────────────────────────────────────────

  async pastDue(page: number, pageSize: number) {
    const where = { status: SubscriptionStatus.PAST_DUE };
    const [total, subs] = await Promise.all([
      this.prisma.orgSubscription.count({ where }),
      this.prisma.orgSubscription.findMany({
        where,
        select: {
          organisationId: true,
          updatedAt: true,
          organisation: { select: { name: true, billingModel: true } },
          plan: { select: { displayName: true } },
        },
        orderBy: { organisationId: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const orgIds = subs.map((s) => s.organisationId);
    const failed = orgIds.length
      ? await this.prisma.payment.findMany({
          where: { organisationId: { in: orgIds }, status: 'FAILED' },
          orderBy: { createdAt: 'desc' },
          select: { organisationId: true, stripeInvoiceId: true, amountCents: true, currency: true, createdAt: true },
        })
      : [];
    const latest = new Map<number, (typeof failed)[number]>();
    for (const p of failed) if (!latest.has(p.organisationId)) latest.set(p.organisationId, p);
    const invoiceIds = [...latest.values()].map((p) => p.stripeInvoiceId);
    const notices = invoiceIds.length
      ? await this.prisma.billingPaymentNotice.groupBy({
          by: ['stripeInvoiceId'],
          where: { stripeInvoiceId: { in: invoiceIds }, kind: 'PAYMENT_FAILED' },
          _max: { attempt: true },
          _min: { createdAt: true },
        })
      : [];
    const byInvoice = new Map(notices.map((n) => [n.stripeInvoiceId, n]));

    return {
      rows: subs.map((s) => {
        const p = latest.get(s.organisationId);
        const n = p ? byInvoice.get(p.stripeInvoiceId) : undefined;
        return {
          orgId: s.organisationId,
          orgName: s.organisation.name,
          billingModel: s.organisation.billingModel,
          plan: s.plan.displayName,
          stripeInvoiceId: p?.stripeInvoiceId ?? null,
          amountMinor: p?.amountCents ?? null,
          currency: p?.currency ?? null,
          since: (n?._min.createdAt ?? p?.createdAt ?? s.updatedAt).toISOString(),
          attempts: n?._max.attempt ?? (p ? 1 : 0),
        };
      }),
      pagination: pagination(page, pageSize, total),
    };
  }
}
