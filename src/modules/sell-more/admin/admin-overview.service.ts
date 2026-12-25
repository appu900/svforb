import { Injectable } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { SellMoreBusinessType, SellMoreChargeStatus, SellMoreVerificationStatus } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { csvExport } from '../../savers/insights/csv';
import { SaversClock } from '../../savers/savers-clock';
import { businessTypeLabel } from '../access/describe';
import { money } from '../common/views';
import { SellMoreFeesService } from '../fees/fees.service';
import { addMonths, monthOf } from '../fees/months';
import { RUNNING } from '../listings/listing-lifecycle.service';
import { REPORT_CATEGORIES, SalesScope, categoryLabel, periodOf } from '../reports/report-scope';
import { SellMoreReportsQuery } from '../reports/reports.query';
import { CSV_MAX_ROWS, CsvFile, csvFile, decimal } from '../reports/reports.service';
import { sellMoreError } from '../sell-more.errors';
import { SellMoreAdminOrdersService } from './admin-orders.service';
import { SellMoreAdminBusinessesService } from './admin-businesses.service';

export class AdminOverviewQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @ApiPropertyOptional({ example: '2026-12-31' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @ApiPropertyOptional({ default: 'AU', description: 'One market at a time: money of two currencies is never added up' }) @IsOptional() @IsString() @MaxLength(8) market?: string;
  @ApiPropertyOptional({ enum: REPORT_CATEGORIES }) @IsOptional() @IsIn(REPORT_CATEGORIES) category?: string;
  @ApiPropertyOptional({ enum: SellMoreBusinessType, description: 'Of the seller' }) @IsOptional() @IsEnum(SellMoreBusinessType) businessType?: SellMoreBusinessType;
}

const DEFAULT_MARKET = 'AU';
const TOP = 10;
const PRODUCT = 'Saveful Sell More admin';

/** D11 Sell More marketplace. The same query layer as the sellers' own reports (R-SM-RPT-07). */
@Injectable()
export class SellMoreAdminOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly query: SellMoreReportsQuery,
    private readonly fees: SellMoreFeesService,
    private readonly orders: SellMoreAdminOrdersService,
    private readonly businesses: SellMoreAdminBusinessesService,
    private readonly clock: SaversClock,
  ) {}

  private async scope(q: AdminOverviewQueryDto) {
    const market = await this.prisma.market.findUnique({ where: { code: q.market ?? DEFAULT_MARKET } });
    if (!market) throw sellMoreError('NOT_FOUND');
    const timezone = market.timezoneDefault;
    const s: SalesScope & { period: { from: string; to: string }; prior: { from: Date; to: Date } } = {
      siteIds: null,
      marketCode: market.code,
      category: q.category,
      businessType: q.businessType,
      timezone,
      ...periodOf(q, this.clock.now(), timezone),
    };
    return { s, market };
  }

  async overview(q: AdminOverviewQueryDto) {
    const { s, market } = await this.scope(q);
    const [totals, prior, weeks, categories, buyers, revenue, sellers, checks, topSellers] = await Promise.all([
      this.query.totals(s),
      this.query.totals({ ...s, ...s.prior }),
      this.query.weeks(s),
      this.query.categories(s),
      this.query.buyers(s),
      this.query.revenue(s),
      this.sellers(market.code, q.businessType),
      this.checks(),
      this.topSellers(s, TOP),
    ]);
    return {
      period: s.period,
      timezone: s.timezone,
      market: market.code,
      currency: market.currency,
      salesMinor: totals.salesMinor,
      /** null: nothing was sold in the period before */
      changePercent: prior.salesMinor ? Math.round(((totals.salesMinor - prior.salesMinor) * 100) / prior.salesMinor) : null,
      revenueMinor: revenue.commissionMinor + revenue.feesMinor,
      commissionMinor: revenue.commissionMinor,
      feesMinor: revenue.feesMinor,
      completedOrders: totals.orders,
      partDeliveries: totals.partDeliveries,
      foodSoldKg: totals.foodKg,
      unknownWeightUnits: totals.unknownWeightUnits,
      sellers: sellers.active,
      payingSellers: sellers.paying,
      buyers: buyers.buyers,
      repeatBuyers: buyers.repeat,
      weeks,
      categories: categories.map((c) => ({ key: c.key, label: categoryLabel(c.key), salesMinor: c.salesMinor, percent: totals.salesMinor ? Math.round((c.salesMinor * 100) / totals.salesMinor) : 0 })),
      checks,
      topSellers,
    };
  }

  /** Approved sellers, and how many of them had a monthly fee (paid by commission or by a top-up) in the last closed month. */
  private async sellers(marketCode: string, businessType?: SellMoreBusinessType): Promise<{ active: number; paying: number }> {
    const inMarket = await this.prisma.site.findMany({ where: { marketCode }, distinct: ['organisationId'], select: { organisationId: true } });
    const organisation = {
      id: { in: inMarket.map((s) => s.organisationId) },
      sellMoreProfile: { is: { isSeller: true, sellerApprovedAt: { not: null }, ...(businessType ? { businessType } : {}) } },
      verification: { is: { sellMoreStatus: SellMoreVerificationStatus.APPROVED } },
    };
    const rows = await this.prisma.organisation.findMany({ where: organisation, select: { id: true } });
    const market = await this.prisma.market.findUniqueOrThrow({ where: { code: marketCode }, select: { timezoneDefault: true } });
    const month = addMonths(monthOf(this.clock.now(), market.timezoneDefault), -1);
    const paying = await this.prisma.sellMoreMonthClose.count({ where: { organisationId: { in: rows.map((r) => r.id) }, month, monthlyFeeMinor: { gt: 0 } } });
    return { active: rows.length, paying };
  }

  /** "Health checks": what is wrong right now, whatever period or market is chosen. */
  private async checks() {
    const [approval, disputes, recalls, hidden, failed, stuck] = await Promise.all([
      this.businesses.waiting(),
      this.orders.countCheck('DISPUTES'),
      this.prisma.sellMoreRecall.count({ where: { recipients: { some: { acknowledgedAt: null } } } }),
      this.prisma.sellMoreListing.count({ where: { savingHiddenAt: { not: null }, status: { in: RUNNING } } }),
      this.prisma.sellMoreCharge.count({ where: { status: { in: [SellMoreChargeStatus.RETRYING, SellMoreChargeStatus.FAILED] } } }),
      this.orders.countCheck('STUCK_ORDERS'),
    ]);
    return [
      { key: 'AWAITING_APPROVAL', count: approval },
      { key: 'DISPUTES', count: disputes },
      { key: 'RECALLS', count: recalls },
      { key: 'SAVINGS_HIDDEN', count: hidden },
      { key: 'FAILED_CHARGES', count: failed },
      { key: 'STUCK_ORDERS', count: stuck },
    ];
  }

  private async topSellers(s: SalesScope & { period: { to: string } }, take: number) {
    const rows = await this.query.sellerRows(s, take);
    const orgs = new Map(
      (await this.prisma.organisation.findMany({ where: { id: { in: rows.map((r) => r.sellerId) } }, select: { id: true, name: true, sellMoreProfile: { select: { businessType: true } } } })).map((o) => [o.id, o]),
    );
    const out: { organisationId: number; name: string; businessType: SellMoreBusinessType | null; businessTypeLabel: string; salesMinor: number; orders: number; foodSoldKg: number; commissionMinor: number; monthlyFeeMinor: number; topUpMinor: number; covered: boolean; monthlyFeeLabel: string }[] = [];
    for (const r of rows) {
      const o = orgs.get(r.sellerId);
      const type = o?.sellMoreProfile?.businessType ?? null;
      const f = await this.fees.month(r.sellerId, s.period.to.slice(0, 7), false);
      out.push({
        organisationId: r.sellerId,
        name: o?.name ?? '',
        businessType: type,
        businessTypeLabel: businessTypeLabel(type),
        salesMinor: r.salesMinor,
        orders: r.orders,
        foodSoldKg: r.foodKg,
        commissionMinor: r.commissionMinor,
        monthlyFeeMinor: f.monthlyFeeMinor,
        topUpMinor: f.topUpMinor,
        covered: f.covered,
        monthlyFeeLabel: !f.started ? 'Not started' : f.monthlyFeeMinor === 0 ? '$0 (agreed)' : f.covered ? 'Covered' : `${money(f.topUpMinor, f.currency)} top-up`,
      });
    }
    return out;
  }

  // ─── CSV ─────────────────────────────────────────────────────────────────

  async overviewCsv(q: AdminOverviewQueryDto): Promise<CsvFile> {
    const o = await this.overview(q);
    const amount = (minor: number) => decimal(minor);
    const rows: [string, string, string | number | null][] = [
      ['Totals', 'Marketplace sales', amount(o.salesMinor)],
      ['Totals', 'Saveful revenue', amount(o.revenueMinor)],
      ['Totals', 'Commission', amount(o.commissionMinor)],
      ['Totals', 'Monthly and onboarding fees', amount(o.feesMinor)],
      ['Totals', 'Completed orders', o.completedOrders],
      ['Totals', 'Part deliveries', o.partDeliveries],
      ['Totals', 'Food sold (kg)', o.foodSoldKg],
      ['Totals', 'Sellers', o.sellers],
      ['Totals', 'Sellers paying the monthly fee', o.payingSellers],
      ['Totals', 'Buyers', o.buyers],
      ['Totals', 'Repeat buyers', o.repeatBuyers],
      ...o.weeks.map((w): [string, string, string | null] => ['Sales by week', w.from, amount(w.salesMinor)]),
      ...o.categories.map((c): [string, string, string | null] => ['Sales by category', c.label, amount(c.salesMinor)]),
    ];
    return csvFile('marketplace', o.period, csvExport(rows, [{ header: 'Section', value: (r) => r[0] }, { header: 'Name', value: (r) => r[1] }, { header: 'Value', value: (r) => r[2] }], this.filters(q, o), PRODUCT));
  }

  async topSellersCsv(q: AdminOverviewQueryDto): Promise<CsvFile> {
    const { s, market } = await this.scope(q);
    const rows = await this.topSellers(s, CSV_MAX_ROWS);
    return csvFile(
      'top-sellers',
      s.period,
      csvExport(
        rows,
        [
          { header: 'Seller', value: (r) => r.name },
          { header: 'Type', value: (r) => r.businessTypeLabel },
          { header: 'Sales', value: (r) => decimal(r.salesMinor) },
          { header: 'Orders', value: (r) => r.orders },
          { header: 'Food sold (kg)', value: (r) => r.foodSoldKg },
          { header: 'Commission', value: (r) => decimal(r.commissionMinor) },
          { header: 'Monthly fee', value: (r) => r.monthlyFeeLabel },
          { header: 'Currency', value: () => market.currency },
        ],
        this.filters(q, { period: s.period, market: market.code, currency: market.currency, timezone: s.timezone }),
        PRODUCT,
      ),
    );
  }

  private filters(q: AdminOverviewQueryDto, o: { period: { from: string; to: string }; market: string; currency: string; timezone: string }) {
    return { from: o.period.from, to: o.period.to, market: o.market, currency: o.currency, timezone: o.timezone, category: q.category ? categoryLabel(q.category) : undefined, businessType: q.businessType };
  }
}
