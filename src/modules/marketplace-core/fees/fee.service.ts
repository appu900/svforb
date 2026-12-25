import { Injectable } from '@nestjs/common';
import { FeeCalc, FeeType, ModuleKey } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { marketNotLive } from '../../savers/savers.errors';
import { MarketSettingsService } from '../markets/market-settings.service';
import { pickEffective } from './compute-fee';

export type CommissionSource = 'ORG_OVERRIDE' | 'FEE_SCHEDULE' | 'MARKET_SETTINGS';

export interface ResolvedCommission {
  commissionBps: number;
  source: CommissionSource;
}

/**
 * Commission for an organisation (R-FEE-01, D06). Order of precedence at `at`:
 *   1. OrgFeeOverride (module, COMMISSION) — enterprise override beats the market,
 *   2. the market's FeeSchedule (module, COMMISSION),
 *   3. the market settings' commissionBps (SPEC §3), so a market without a schedule still works.
 * The value is what an order snapshots (R-MKT-02). A commission must be FLAT_BPS.
 */
@Injectable()
export class FeeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly markets: MarketSettingsService,
  ) {}

  async resolveCommissionBps(
    /** null = the market's own rate, without any organisation's deal */
    organisationId: number | null,
    module: ModuleKey,
    marketCode: string,
    at: Date = new Date(),
  ): Promise<ResolvedCommission> {
    const overrides =
      organisationId === null
        ? []
        : await this.prisma.orgFeeOverride.findMany({
            where: { organisationId, module, feeType: FeeType.COMMISSION, effectiveFrom: { lte: at } },
            orderBy: { effectiveFrom: 'desc' },
            take: 1,
          });
    const override = pickEffective(overrides, at);
    if (override) return { commissionBps: flatBps(override.calc, override.rateBps), source: 'ORG_OVERRIDE' };

    const market = await this.prisma.market.findUnique({ where: { code: marketCode }, select: { id: true } });
    if (!market) throw marketNotLive({ marketCode });

    const schedules = await this.prisma.feeSchedule.findMany({
      where: { module, marketId: market.id, feeType: FeeType.COMMISSION, effectiveFrom: { not: null, lte: at } },
      orderBy: { effectiveFrom: 'desc' },
      take: 1,
    });
    const schedule = pickEffective(schedules, at);
    if (schedule) return { commissionBps: flatBps(schedule.calc, schedule.rateBps), source: 'FEE_SCHEDULE' };

    const { settings } = await this.markets.resolve(marketCode, at);
    return { commissionBps: settings.commissionBps, source: 'MARKET_SETTINGS' };
  }
}

function flatBps(calc: FeeCalc, rateBps: number | null): number {
  if (calc !== FeeCalc.FLAT_BPS || rateBps === null) {
    throw new Error(`Commission must be FLAT_BPS with a rate (got ${calc})`);
  }
  return rateBps;
}
