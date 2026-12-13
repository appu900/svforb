import { Injectable, NotFoundException } from '@nestjs/common';
import { ModuleKey, ModulePriceKey, OrgType } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import {
  firstDayOfNextMonth,
  MonthlyFeePreview,
  PreviewInput,
  PreviewScope,
  previewMonthlyFee,
  resolveModulePrice,
} from '../../marketplace-core/modules/fee-preview';
import { ModuleAccessService } from '../../marketplace-core/modules/module-access.service';
import { EnterpriseScopeService } from '../../enterprise/services/enterprise-scope.service';
import { SaversClock } from '../savers-clock';

const PRICE_KEYS = Object.values(ModulePriceKey);
type SiteModuleKey = typeof ModuleKey.MFC | typeof ModuleKey.CONNECT | typeof ModuleKey.SAVERS;

/** Until S16 every organisation is billed by its plan; the preview is information only (R-MOD-05). */
export const BILLING_MODEL_PLAN = 'PLAN' as const;

/** Used only when an organisation has no timezone, site timezone or market (AU is the launch market). */
export const FALLBACK_TIMEZONE = 'Australia/Melbourne';

export interface PreviewContext {
  organisationId: number;
  scope: PreviewScope;
  timezone: string;
  currency: string;
  input: PreviewInput;
}

/** One site line, as the portal shows it. */
export interface SiteLineView {
  siteId: number;
  name: string | null;
  /** Saveful-set billing code shown on invoice lines (S16). Read-only, null until then. */
  billingCode: string | null;
  modules: Record<SiteModuleKey, boolean>;
  priceKey: ModulePriceKey | null;
  monthlyFeeMinor: number | null;
}

export interface FeeLinesView {
  /** Prices read at this instant (UTC). */
  pricesAsOf: string;
  sites: SiteLineView[];
  sellMore: { enabled: boolean; monthlyFeeMinor: number | null };
  totalMinor: number;
  /** false when a line has no price yet (enterprise before D06 prices are set). */
  complete: boolean;
}

/**
 * Reads switches and prices for one organisation and runs the pure fee preview (S2) over them.
 * Used by GET/PUT /savers/modules (D07) and the admin D06 routes (PB3).
 */
@Injectable()
export class ModulesViewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ModuleAccessService,
    private readonly markets: MarketSettingsService,
    private readonly enterprise: EnterpriseScopeService,
    private readonly clock: SaversClock,
  ) {}

  /** Enterprise plan → ENTERPRISE (prices per org, D06); single-site business → SINGLE; else MULTI. */
  async scopeFor(organisationId: number, organizationType: OrgType): Promise<PreviewScope> {
    if (await this.enterprise.isEnterprise(organisationId)) return 'ENTERPRISE';
    return organizationType === OrgType.BUSINESS_SINGLE ? 'SINGLE' : 'MULTI';
  }

  async context(organisationId: number, siteIds: readonly number[] | null = null): Promise<PreviewContext> {
    const org = await this.prisma.organisation.findUnique({
      where: { id: organisationId },
      select: { id: true, organizationType: true },
    });
    if (!org) throw new NotFoundException('Organisation not found');

    const [scope, tz, state, prices] = await Promise.all([
      this.scopeFor(org.id, org.organizationType),
      this.markets.orgTimezone(org.id),
      this.access.orgState(org.id, siteIds),
      this.prisma.modulePrice.findMany({
        where: { organisationId: org.id },
        orderBy: { id: 'asc' },
        select: { priceKey: true, siteId: true, amountMinor: true, effectiveFrom: true, currency: true },
      }),
    ]);

    const timezone = tz ?? FALLBACK_TIMEZONE;
    const currency = prices.at(-1)?.currency ?? 'AUD';
    return {
      organisationId: org.id,
      scope,
      timezone,
      currency,
      input: {
        scope,
        timezone,
        currency,
        orgModules: state.org,
        sites: state.sites.map((s) => ({ siteId: s.siteId, name: s.name, modules: s.modules })),
        prices,
      },
    };
  }

  /**
   * CONTRACT B.8 view: switches in effect now, priced from `monthlyFeeFrom` (the 1st of next month in the org
   * timezone), because that is when a change made today shows on the fee.
   */
  async modulesView(organisationId: number, siteIds: readonly number[] | null = null) {
    const ctx = await this.context(organisationId, siteIds);
    const now = this.clock.now();
    const from = firstDayOfNextMonth(now, ctx.timezone);
    const preview = previewMonthlyFee(ctx.input, now, { pricesAsOf: from.at });

    const prices = {} as Record<ModulePriceKey, number | null>;
    for (const key of PRICE_KEYS) prices[key] = resolveModulePrice(ctx.scope, ctx.input.prices, key, null, from.at);
    const { sites, sellMore, complete } = this.lines(preview);

    return {
      billingModel: BILLING_MODEL_PLAN,
      scope: ctx.scope,
      currency: ctx.currency,
      timezone: ctx.timezone,
      org: {
        SAVERS: ctx.input.orgModules.SAVERS === true,
        CONNECT: ctx.input.orgModules.CONNECT === true,
        MFC: ctx.input.orgModules.MFC === true,
        SELL_MORE: ctx.input.orgModules.SELL_MORE === true,
      },
      sites,
      sellMore,
      prices,
      monthlyFeeMinor: preview.totalMinor,
      monthlyFeeFrom: preview.monthlyFeeFrom,
      complete,
    };
  }

  /**
   * D06 preview: the same switches priced now ("current") and from the 1st of next month ("next").
   * `asOf` defaults to now.
   */
  async adminPreview(organisationId: number, asOf?: Date) {
    const ctx = await this.context(organisationId);
    const at = asOf ?? this.clock.now();
    const from = firstDayOfNextMonth(at, ctx.timezone);
    const current = previewMonthlyFee(ctx.input, at);
    const next = previewMonthlyFee(ctx.input, at, { pricesAsOf: from.at });
    return {
      scope: ctx.scope,
      currency: ctx.currency,
      timezone: ctx.timezone,
      asOf: at.toISOString(),
      monthlyFeeFrom: from.date,
      current: this.lines(current),
      next: this.lines(next),
      changeMinor: next.totalMinor - current.totalMinor,
    };
  }

  private lines(p: MonthlyFeePreview): FeeLinesView {
    return {
      pricesAsOf: p.pricesAsOf.toISOString(),
      sites: p.sites.map((s) => ({
        siteId: s.siteId,
        name: s.name,
        billingCode: null,
        modules: s.modules,
        priceKey: s.priceKey,
        monthlyFeeMinor: s.monthlyFeeMinor,
      })),
      sellMore: p.sellMore,
      totalMinor: p.totalMinor,
      complete: p.complete,
    };
  }
}
