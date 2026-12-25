import { Injectable, OnModuleInit } from '@nestjs/common';
import { FeeType, MarketStatus, ModuleKey, Prisma, SellMoreMarketSetting } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { FeeRule } from '../../marketplace-core/fees/compute-fee';
import { FeeRuleService } from '../../marketplace-core/fees/fee-rule.service';
import { SellMoreTermsRegistry } from '../../marketplace-core/fees/sell-more-terms.registry';
import { firstDayOfNextMonth } from '../../marketplace-core/modules/fee-preview';
import { SaversClock } from '../../savers/savers-clock';
import { SellMoreException, sellMoreError } from '../sell-more.errors';
import { FeeTerms, commissionTerms } from './fee-terms';

type Tx = Prisma.TransactionClient;

export interface SellMoreMarket {
  id: number;
  code: string;
  name: string;
  currency: string;
  taxName: string;
  taxRateBps: number;
  timezone: string;
  live: boolean;
  settings: SellMoreMarketSetting;
}

/**
 * Sell More settings and fees in force at a moment (SPEC §9). Read from the database each time: money and deadlines
 * depend on them, and they are a few indexed rows.
 */
@Injectable()
export class SellMoreSettingsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fees: FeeRuleService,
    private readonly registry: SellMoreTermsRegistry,
    private readonly clock: SaversClock,
  ) {}

  /** D06/D07 (Savers plan pages) read the terms through this hook. */
  onModuleInit(): void {
    this.registry.register(async (organisationId) => this.terms(organisationId, await this.marketCodeFor(organisationId), this.clock.now()));
  }

  /** The market and its settings at `at`. A market without Sell More settings is SELL_MORE_MARKET_NOT_LIVE. */
  async market(code: string | null, at: Date, db: Tx | PrismaService = this.prisma): Promise<SellMoreMarket> {
    const m = code
      ? await db.market.findUnique({
          where: { code },
          include: { sellMoreSettings: { where: { effectiveFrom: { lte: at } }, orderBy: { effectiveFrom: 'desc' }, take: 1 } },
        })
      : null;
    if (!m?.sellMoreSettings.length) throw sellMoreError('MARKET_NOT_LIVE');
    return {
      id: m.id,
      code: m.code,
      name: m.name,
      currency: m.currency,
      taxName: m.taxName,
      taxRateBps: m.taxRateBps,
      timezone: m.timezoneDefault,
      live: m.status === MarketStatus.LIVE,
      settings: m.sellMoreSettings[0],
    };
  }

  /** The organisation's market: its first site with one (R-MKT-01), else the region's. */
  async marketCodeFor(organisationId: number, db: Tx | PrismaService = this.prisma): Promise<string | null> {
    const site = await db.site.findFirst({
      where: { organisationId, marketCode: { not: null } },
      orderBy: { id: 'asc' },
      select: { marketCode: true },
    });
    if (site) return site.marketCode;
    const org = await db.organisation.findUnique({ where: { id: organisationId }, select: { region: true } });
    return org?.region ?? null;
  }

  /** Commission rule for new orders. No active rate → SELL_MORE_FEE_NOT_SET; never the Savers rate (R-SM-FEE-01). */
  async commission(organisationId: number, marketCode: string, at: Date, db: Tx | PrismaService = this.prisma): Promise<FeeRule> {
    const rule = await this.fees.resolve({ organisationId, module: ModuleKey.SELL_MORE, feeType: FeeType.COMMISSION, marketCode, at }, db);
    if (!rule) throw sellMoreError('FEE_NOT_SET', null, { marketCode });
    return rule;
  }

  /** The monthly fee for the month that starts at `monthStart` (R-SM-FEE-13: changes apply from the next month). */
  async monthlyFee(organisationId: number, marketCode: string, monthStart: Date): Promise<number> {
    const rule = await this.fees.resolve({ organisationId, module: ModuleKey.SELL_MORE, feeType: FeeType.MONTHLY, marketCode, at: monthStart });
    if (!rule) throw sellMoreError('FEE_NOT_SET', null, { marketCode });
    return rule.amountMinor ?? 0;
  }

  async onboardingFee(organisationId: number, marketCode: string, at: Date): Promise<number> {
    const rule = await this.fees.resolve({ organisationId, module: ModuleKey.SELL_MORE, feeType: FeeType.ONBOARDING, marketCode, at });
    return rule?.amountMinor ?? 0;
  }

  async invoicedMonthly(organisationId: number, at: Date, db: Tx | PrismaService = this.prisma): Promise<boolean> {
    const row = await db.sellMoreOrgTerm.findFirst({
      where: { organisationId, effectiveFrom: { lte: at } },
      orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }],
      select: { invoicedMonthly: true },
    });
    return row?.invoicedMonthly ?? false;
  }

  /**
   * What a business is told it will pay. Before launch the rates are not active yet: the seeded values are then shown
   * with `active: false`, and publishing stays blocked. null when the market has no Sell More at all.
   */
  async terms(organisationId: number, marketCode: string | null, at: Date): Promise<{ terms: FeeTerms; active: boolean; startsOn: string } | null> {
    let market: SellMoreMarket;
    try {
      market = await this.market(marketCode, at);
    } catch (err) {
      if (err instanceof SellMoreException) return null;
      throw err;
    }
    const get = async (feeType: FeeType) => {
      const own = await this.fees.resolve({ organisationId, module: ModuleKey.SELL_MORE, feeType, marketCode: market.code, at });
      return { rule: own ?? (await this.fees.inactive(ModuleKey.SELL_MORE, feeType, market.code)), active: own !== null };
    };
    const commission = await get(FeeType.COMMISSION);
    const monthly = await get(FeeType.MONTHLY);
    const onboarding = await get(FeeType.ONBOARDING);
    if (!commission.rule || !monthly.rule) return null;
    return {
      active: commission.active && monthly.active,
      startsOn: firstDayOfNextMonth(at, market.timezone).date,
      terms: {
        commission: commissionTerms(commission.rule),
        monthlyFeeMinor: monthly.rule.amountMinor ?? 0,
        onboardingFeeMinor: onboarding.rule?.amountMinor ?? 0,
        minimumOrderMinor: market.settings.minimumOrderMinor,
        savingLimitPercent: market.settings.savingLimitPercent,
        invoicedMonthly: await this.invoicedMonthly(organisationId, at),
        currency: market.currency,
      },
    };
  }
}
