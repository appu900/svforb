import { Injectable, NotFoundException } from '@nestjs/common';
import { ConsumerFlagStatus, MarketStatus, OrderPayoutState, OutboxStatus, OutcomePathway, SupportIssueStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { kg3, pct } from '../insights/insights.definitions';
import { InsightsQuery } from '../insights/insights.query';
import { InsightsScopeService, PLATFORM_TIMEZONE } from '../insights/insights-scope';
import { MFC_RECORDED_PATHWAYS } from '../insights/portal/portal-insights.service';
import { SaversAdminCurrencyKpisDto, SaversAdminOverviewDto, SaversAdminOverviewQueryDto } from './admin.dto';

/**
 * PB2a `GET /admin/savers/overview`: marketplace KPIs through the same InsightsQuery as every business screen, with a
 * platform scope, one currency at a time (money is never summed across currencies). Default: every LIVE market.
 */
@Injectable()
export class AdminOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly query: InsightsQuery,
    private readonly scopes: InsightsScopeService,
  ) {}

  async overview(q: SaversAdminOverviewQueryDto): Promise<SaversAdminOverviewDto> {
    const markets = await this.prisma.market.findMany({
      where: q.market ? { code: q.market } : { status: MarketStatus.LIVE },
      select: { code: true, currency: true, timezoneDefault: true },
      orderBy: { code: 'asc' },
    });
    if (q.market && !markets.length) throw new NotFoundException('Market not found');
    const timezone = q.market ? markets[0].timezoneDefault : PLATFORM_TIMEZONE;
    const marketCodes = markets.map((m) => m.code);
    const currencies = [...new Set(markets.map((m) => m.currency))].sort();

    const all = this.scopes.forPlatform({ currency: null, marketCodes, timezone, from: q.from, to: q.to });
    const rows: SaversAdminCurrencyKpisDto[] = [];
    for (const currency of currencies) {
      const scope = { ...all, currency, marketCodes: markets.filter((m) => m.currency === currency).map((m) => m.code) };
      const cohort = await this.query.cohort(scope, 'NONE');
      const sold = cohort.reduce((a, r) => a + r.sold, 0);
      const listed = cohort.reduce((a, r) => a + r.listed, 0);
      const sales = cohort.reduce((a, r) => a + r.salesMinor, 0);
      const [pay, buyers] = await Promise.all([this.query.paymentTotals(scope), this.query.buyers(scope, scope.period, { acrossBusinesses: true })]);
      rows.push({
        currency,
        salesMinor: sales,
        soldUnits: sold,
        listedUnits: listed,
        sellThroughPct: pct(sold, listed),
        uniqueBuyers: buyers.uniqueBuyers,
        orders: pay.orders,
        grossMinor: pay.grossMinor,
        refundsMinor: pay.refundsMinor,
        feesMinor: pay.feesMinor,
        commissionMinor: pay.commissionMinor,
        businessNetMinor: pay.netMinor,
        donatedBySavefulMinor: pay.donatedBySavefulMinor,
        savefulNetMinor: pay.savefulNetMinor,
      });
    }
    const [activity, outcomes, attention] = await Promise.all([
      marketCodes.length ? this.query.listingActivity(all) : Promise.resolve({ businesses: 0, sites: 0, listings: 0, unitsListed: 0 }),
      marketCodes.length ? this.query.outcomes(all) : Promise.resolve(new Map<OutcomePathway, { kg: number }>()),
      this.attention(),
    ]);
    const kg = (p: OutcomePathway) => outcomes.get(p)?.kg ?? 0;
    return {
      period: all.period,
      timezone,
      currencies: rows,
      activity,
      food: {
        soldToCustomersKg: kg3(kg(OutcomePathway.SOLD_TO_CONSUMER)),
        donatedKg: kg3(kg(OutcomePathway.DONATED)),
        mfcRecordedKg: kg3(MFC_RECORDED_PATHWAYS.reduce((a, p) => a + kg(p), 0)),
      },
      attention,
    };
  }

  private async attention() {
    const [issuesForSaveful, openFlags, failedPayouts, deadOutboxEvents, suspendedBusinesses] = await Promise.all([
      this.prisma.supportIssue.count({ where: { status: { in: [SupportIssueStatus.OPEN, SupportIssueStatus.AWAITING_ADMIN] } } }),
      this.prisma.consumerFlag.count({ where: { status: ConsumerFlagStatus.OPEN } }),
      this.prisma.saversOrder.count({ where: { payoutState: OrderPayoutState.FAILED } }),
      this.prisma.outboxEvent.count({ where: { status: OutboxStatus.DEAD } }),
      this.prisma.saversActivation.count({ where: { saversSuspendedAt: { not: null } } }),
    ]);
    return { issuesForSaveful, openFlags, failedPayouts, deadOutboxEvents, suspendedBusinesses };
  }
}
