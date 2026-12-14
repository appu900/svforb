import { BadRequestException, Injectable } from '@nestjs/common';
import { MarketStatus, SaversActivationStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { SaversClock } from '../savers-clock';
import { CsvColumn, csvExport } from './csv';
import {
  AnalyticsSection,
  SaversAnalyticsBusinessesDto,
  SaversAnalyticsKpisDto,
  SaversAnalyticsMarketRowDto,
  SaversAnalyticsOutcomesDto,
  SaversAnalyticsPurchasersDto,
  SaversAnalyticsQueryDto,
  SaversAnalyticsSeriesRowDto,
} from './analytics.dto';
import { InsightsQuery } from './insights.query';
import { InsightsPeriod, InsightsScope, InsightsScopeService, PLATFORM_TIMEZONE, resolvePeriod } from './insights-scope';

interface MarketRow {
  code: string;
  currency: string;
  timezoneDefault: string;
  status: MarketStatus;
}

interface Resolved {
  markets: MarketRow[];
  /** null = no market filter (every market) */
  marketCodes: string[] | null;
  currencies: string[];
  timezone: string;
  period: InsightsPeriod;
  priorPeriod: InsightsPeriod;
}

/** One decimal, half up; 0 when there is nothing to divide by (admin analytics show 2.5 %, not 3 %). */
function pct1(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.floor((part * 1000) / whole + 0.5) / 10;
}

const DAY_MS = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Every bucket key in the period, so a chart gets zeros instead of gaps. */
export function bucketsOf(period: InsightsPeriod, granularity: 'day' | 'week' | 'month'): string[] {
  const start = Date.parse(`${period.from}T00:00:00Z`);
  const end = Date.parse(`${period.to}T00:00:00Z`);
  const out: string[] = [];
  if (granularity === 'month') {
    const d = new Date(start);
    let y = d.getUTCFullYear();
    let m = d.getUTCMonth();
    const last = period.to.slice(0, 7);
    for (;;) {
      const key = `${y}-${String(m + 1).padStart(2, '0')}`;
      out.push(key);
      if (key >= last) break;
      m++;
      if (m === 12) {
        m = 0;
        y++;
      }
    }
    return out;
  }
  let t = start;
  if (granularity === 'week') t -= ((new Date(start).getUTCDay() + 6) % 7) * DAY_MS; // back to Monday
  for (; t <= end; t += (granularity === 'week' ? 7 : 1) * DAY_MS) out.push(isoDay(t));
  return out;
}

/**
 * CONTRACT §D: Savers analytics for saveful-india-web D04 (S13 task 6), on the same InsightsQuery layer as B17–B23, so
 * a figure here equals the same figure in the business app for the same orders. Platform scope (every organisation);
 * money only per currency, never summed across currencies; counts are global. No consumer PII except `consumerRef`
 * in `purchasers` (india-web joins it to Mongo).
 */
@Injectable()
export class SaversAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly query: InsightsQuery,
    private readonly scopes: InsightsScopeService,
    private readonly marketSettings: MarketSettingsService,
    private readonly clock: SaversClock,
  ) {}

  private async resolve(q: SaversAnalyticsQueryDto): Promise<Resolved> {
    const all = await this.prisma.market.findMany({
      select: { code: true, currency: true, timezoneDefault: true, status: true },
      orderBy: { code: 'asc' },
    });
    let markets: MarketRow[];
    if (q.markets?.length) {
      markets = all.filter((m) => q.markets!.includes(m.code));
      const unknown = q.markets.filter((c) => !all.some((m) => m.code === c));
      if (unknown.length) throw new BadRequestException(`Unknown market: ${unknown.join(', ')}`);
    } else {
      markets = all.filter((m) => m.status !== MarketStatus.NOT_SET_UP);
    }
    // R-RPT-12: platform buckets in Australia/Melbourne unless one market is chosen.
    const timezone = q.markets?.length === 1 && markets[0] ? markets[0].timezoneDefault : PLATFORM_TIMEZONE;
    const { period, priorPeriod } = resolvePeriod(q, this.clock.now(), timezone);
    return {
      markets,
      marketCodes: q.markets?.length ? markets.map((m) => m.code) : null,
      currencies: [...new Set(markets.map((m) => m.currency))].sort(),
      timezone,
      period,
      priorPeriod,
    };
  }

  private scope(r: Resolved, q: SaversAnalyticsQueryDto, currency: string | null, over: Partial<InsightsScope> = {}): InsightsScope {
    return {
      ...this.scopes.forPlatform({
        currency,
        marketCodes: r.marketCodes,
        timezone: r.timezone,
        from: r.period.from,
        to: r.period.to,
        categoryKeys: q.categories,
        venueTypes: q.businessTypes,
      }),
      ...over,
    };
  }

  /** Organisations in the filters that started (registered) or finished (activated) Savers activation. */
  private async registered(r: Resolved, q: SaversAnalyticsQueryDto, activatedOnly: boolean): Promise<number> {
    const end = new Date(Date.parse(`${r.period.to}T00:00:00Z`) + 2 * DAY_MS); // generous: any tz, inclusive `to`
    return this.prisma.saversActivation.count({
      where: {
        ...(activatedOnly
          ? { status: SaversActivationStatus.ACTIVE, activatedAt: { lt: end } }
          : { status: { not: SaversActivationStatus.NOT_STARTED }, createdAt: { lt: end } }),
        organisation: {
          ...(q.businessTypes?.length ? { venueType: { in: q.businessTypes as never[] } } : {}),
          ...(r.marketCodes ? { sites: { some: { marketCode: { in: r.marketCodes } } } } : {}),
        },
      },
    });
  }

  async kpis(q: SaversAnalyticsQueryDto): Promise<SaversAnalyticsKpisDto> {
    const r = await this.resolve(q);
    const perCurrency: SaversAnalyticsKpisDto['perCurrency'] = [];
    for (const currency of r.currencies) {
      const scope = this.scope(r, q, currency);
      const [now, before, pay] = await Promise.all([
        this.query.cohort(scope, 'NONE'),
        this.query.cohort(scope, 'NONE', r.priorPeriod),
        this.query.paymentTotals(scope),
      ]);
      const sales = now[0]?.salesMinor ?? 0;
      const prior = before[0]?.salesMinor ?? 0;
      perCurrency.push({
        currency,
        marketplaceSalesMinor: sales,
        salesChangePct: prior > 0 ? Math.round(((sales - prior) * 1000) / prior) / 10 : null,
        savefulNetRevenueMinor: pay.savefulNetMinor,
        donatedMinor: pay.donatedBySavefulMinor,
      });
    }
    const any = this.scope(r, q, null);
    const [outcomes, activity, buyers, registered] = await Promise.all([
      this.query.outcomeCounts(any),
      this.query.listingActivity(any),
      this.query.buyers(any, any.period, { acrossBusinesses: true }),
      this.registered(r, q, false),
    ]);
    return {
      perCurrency,
      completedOrders: outcomes.collected,
      activeBusinesses: activity.businesses,
      registeredBusinesses: registered,
      purchasingUsers: buyers.uniqueBuyers,
      repeatPurchasingPct: pct1(buyers.repeatBuyers, buyers.uniqueBuyers),
    };
  }

  async salesSeries(q: SaversAnalyticsQueryDto): Promise<SaversAnalyticsSeriesRowDto[]> {
    const r = await this.resolve(q);
    const granularity = q.granularity ?? 'day';
    const group = granularity === 'day' ? 'DAY' : granularity === 'week' ? 'WEEK' : 'MONTH';
    const keys = bucketsOf(r.period, granularity);
    const out: SaversAnalyticsSeriesRowDto[] = [];
    for (const currency of r.currencies) {
      const rows = await this.query.cohort(this.scope(r, q, currency), group, undefined, { orders: true });
      for (const bucket of keys) {
        const row = rows.find((x) => x.key === bucket);
        out.push({ bucket, currency, salesMinor: row?.salesMinor ?? 0, orders: row?.orders ?? 0 });
      }
    }
    return out.sort((a, b) => a.bucket.localeCompare(b.bucket) || a.currency.localeCompare(b.currency));
  }

  async orderOutcomes(q: SaversAnalyticsQueryDto): Promise<SaversAnalyticsOutcomesDto> {
    const r = await this.resolve(q);
    const c = await this.query.outcomeCounts(this.scope(r, q, null));
    return {
      collected: c.collected,
      noShow: c.noShow,
      cancelled: c.cancelled,
      refunded: c.refunded,
      giftPct: pct1(c.gift, c.total),
      nomineePct: pct1(c.nominee, c.total),
    };
  }

  async byMarket(q: SaversAnalyticsQueryDto): Promise<SaversAnalyticsMarketRowDto[]> {
    const r = await this.resolve(q);
    const out: SaversAnalyticsMarketRowDto[] = [];
    for (const m of r.markets) {
      // Each market in its own currency and timezone.
      const { period } = resolvePeriod({ from: r.period.from, to: r.period.to }, this.clock.now(), m.timezoneDefault);
      const scope = this.scope(r, q, m.currency, { marketCodes: [m.code], timezone: m.timezoneDefault, period });
      const [cohort, activity, pay, outcomes] = await Promise.all([
        this.query.cohort(scope, 'NONE', undefined, { orders: true }),
        this.query.listingActivity(scope),
        this.query.paymentTotals(scope),
        this.query.outcomeCounts(scope),
      ]);
      let commissionBps: number | null = null;
      try {
        commissionBps = (await this.marketSettings.resolve(m.code, this.clock.now())).settings.commissionBps;
      } catch {
        commissionBps = null; // market without settings yet
      }
      out.push({
        market: m.code,
        currency: m.currency,
        businesses: activity.businesses,
        salesMinor: cohort[0]?.salesMinor ?? 0,
        orders: cohort[0]?.orders ?? 0,
        commissionBps,
        donatedMinor: pay.donatedBySavefulMinor,
        refundRatePct: pct1(outcomes.refunded, outcomes.total),
        noShowRatePct: pct1(outcomes.noShow, outcomes.collected + outcomes.noShow),
        status: m.status,
      });
    }
    return out;
  }

  async businesses(q: SaversAnalyticsQueryDto): Promise<SaversAnalyticsBusinessesDto> {
    const r = await this.resolve(q);
    const any = this.scope(r, q, null);
    const [activity, cohort, biz, registered, activated] = await Promise.all([
      this.query.listingActivity(any),
      this.query.cohort(any, 'NONE'),
      this.query.businessActivity(any, r.period, r.priorPeriod),
      this.registered(r, q, false),
      this.registered(r, q, true),
    ]);
    const days = Math.round((Date.parse(r.period.to) - Date.parse(r.period.from)) / DAY_MS) + 1;
    const listed = cohort[0]?.listed ?? 0;
    const sold = cohort[0]?.sold ?? 0;
    return {
      registered,
      activated,
      activeListingBusinesses: activity.businesses,
      activeListingSites: activity.sites,
      listingsPerActiveSitePerWeek: activity.sites > 0 ? Math.round((activity.listings * 7 * 10) / (activity.sites * days)) / 10 : 0,
      unitsListed: activity.unitsListed,
      sellThroughPct: pct1(sold, listed),
      retainedPct: pct1(biz.retained, biz.activeBefore),
      businessesAlsoDonating: biz.alsoDonating,
      trialledMfc: biz.trialledMfc,
    };
  }

  async purchasers(q: SaversAnalyticsQueryDto): Promise<SaversAnalyticsPurchasersDto> {
    const r = await this.resolve(q);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 100;
    const { rows, total } = await this.query.purchasers(this.scope(r, q, null), { skip: (page - 1) * pageSize, take: pageSize });
    return {
      rows: rows.map((x) => ({ consumerRef: x.consumerRef, orders: x.orders, firstOrderAt: x.firstOrderAt.toISOString() })),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  /** `GET …/export.csv?section=`: the same numbers as the JSON (purchasers: every page, up to 100,000 rows). */
  async exportCsv(section: AnalyticsSection, q: SaversAnalyticsQueryDto): Promise<{ csv: string; period: InsightsPeriod }> {
    const r = await this.resolve(q);
    const filters = {
      section,
      from: r.period.from,
      to: r.period.to,
      markets: q.markets?.join(' '),
      businessTypes: q.businessTypes?.join(' '),
      categories: q.categories?.join(' '),
      granularity: section === 'sales-series' ? (q.granularity ?? 'day') : undefined,
      timezone: r.timezone,
    };
    const kv = <T extends object>(obj: T): { key: string; value: string | number | null }[] =>
      Object.entries(obj).map(([key, value]) => ({ key, value: value as string | number | null }));
    const kvCols: CsvColumn<{ key: string; value: string | number | null }>[] = [
      { header: 'metric', value: (x) => x.key },
      { header: 'value', value: (x) => x.value },
    ];
    let csv: string;
    switch (section) {
      case 'kpis': {
        const k = await this.kpis(q);
        const rows = [
          ...k.perCurrency.flatMap((c) =>
            kv({
              [`${c.currency}.marketplaceSalesMinor`]: c.marketplaceSalesMinor,
              [`${c.currency}.salesChangePct`]: c.salesChangePct,
              [`${c.currency}.savefulNetRevenueMinor`]: c.savefulNetRevenueMinor,
              [`${c.currency}.donatedMinor`]: c.donatedMinor,
            }),
          ),
          ...kv({
            completedOrders: k.completedOrders,
            activeBusinesses: k.activeBusinesses,
            registeredBusinesses: k.registeredBusinesses,
            purchasingUsers: k.purchasingUsers,
            repeatPurchasingPct: k.repeatPurchasingPct,
          }),
        ];
        csv = csvExport(rows, kvCols, filters);
        break;
      }
      case 'sales-series':
        csv = csvExport(await this.salesSeries(q), [
          { header: 'bucket', value: (x) => x.bucket },
          { header: 'currency', value: (x) => x.currency },
          { header: 'salesMinor', value: (x) => x.salesMinor },
          { header: 'orders', value: (x) => x.orders },
        ], filters);
        break;
      case 'order-outcomes':
        csv = csvExport(kv(await this.orderOutcomes(q)), kvCols, filters);
        break;
      case 'by-market':
        csv = csvExport(await this.byMarket(q), [
          { header: 'market', value: (x) => x.market },
          { header: 'currency', value: (x) => x.currency },
          { header: 'businesses', value: (x) => x.businesses },
          { header: 'salesMinor', value: (x) => x.salesMinor },
          { header: 'orders', value: (x) => x.orders },
          { header: 'commissionBps', value: (x) => x.commissionBps },
          { header: 'donatedMinor', value: (x) => x.donatedMinor },
          { header: 'refundRatePct', value: (x) => x.refundRatePct },
          { header: 'noShowRatePct', value: (x) => x.noShowRatePct },
          { header: 'status', value: (x) => x.status },
        ], filters);
        break;
      case 'businesses':
        csv = csvExport(kv(await this.businesses(q)), kvCols, filters);
        break;
      case 'purchasers': {
        const rows: { consumerRef: string; orders: number; firstOrderAt: string }[] = [];
        for (let page = 1; page <= 200; page++) {
          const res = await this.purchasers({ ...q, page, pageSize: 500 });
          rows.push(...res.rows);
          if (page >= res.pagination.totalPages) break;
        }
        csv = csvExport(rows, [
          { header: 'consumerRef', value: (x) => x.consumerRef },
          { header: 'orders', value: (x) => x.orders },
          { header: 'firstOrderAt', value: (x) => x.firstOrderAt },
        ], filters);
        break;
      }
    }
    return { csv, period: r.period };
  }
}
