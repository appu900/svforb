import { Injectable } from '@nestjs/common';
import { ProductKind } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { divRound, kg3, pct, ratio1 } from './insights.definitions';
import { weeksOf } from './weeks';
import {
  SaversActivityRowDto,
  SaversCategoriesDto,
  SaversCustomersDto,
  SaversDonationsDto,
  SaversInsightsOverviewDto,
  SaversInsightsTypesDto,
  SaversKindTotalsDto,
  SaversPaymentStatus,
  SaversPaymentsDto,
  SaversSalesActivityDto,
  SaversTopSellersDto,
  SaversWeeksDto,
} from './insights.dto';
import { CohortRow, InsightsQuery } from './insights.query';
import { InsightsScope } from './insights-scope';

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
const TOP_SELLERS = 10;

function sum(rows: CohortRow[]): Omit<CohortRow, 'key' | 'name'> {
  return rows.reduce(
    (a, r) => ({
      listed: a.listed + r.listed,
      sold: a.sold + r.sold,
      salesMinor: a.salesMinor + r.salesMinor,
      retailValueSoldMinor: a.retailValueSoldMinor + r.retailValueSoldMinor,
      orders: a.orders + r.orders,
    }),
    { listed: 0, sold: 0, salesMinor: 0, retailValueSoldMinor: 0, orders: 0 },
  );
}

/** Ranked by quantity sold, then sales, then name (stable, so CSV and JSON list the same order). */
function ranked(rows: CohortRow[]): CohortRow[] {
  return rows
    .filter((r) => r.sold > 0)
    .sort((a, b) => b.sold - a.sold || b.salesMinor - a.salesMinor || (a.name ?? '').localeCompare(b.name ?? '') || a.key.localeCompare(b.key));
}

function page(p?: number, size?: number): { page: number; pageSize: number; skip: number } {
  const pageNo = p ?? 1;
  const pageSize = size ?? 25;
  return { page: pageNo, pageSize, skip: (pageNo - 1) * pageSize };
}

const pagination = (pageNo: number, pageSize: number, total: number) => ({
  page: pageNo,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});

/** Builds the CONTRACT B.7 responses from InsightsQuery. Every number comes from the query layer; nothing is recounted here. */
@Injectable()
export class InsightsService {
  constructor(
    private readonly query: InsightsQuery,
    private readonly prisma: PrismaService,
  ) {}

  /** B17 */
  async overview(scope: InsightsScope): Promise<SaversInsightsOverviewDto> {
    // Independent reads, each its own short read-only transaction, so they run side by side. One product-level
    // cohort serves the totals, bags/items and top sellers (product keys start with the kind).
    const [products, buyers, payments, donations, outcomes] = await Promise.all([
      this.query.cohort(scope, 'PRODUCT'),
      this.query.buyers(scope),
      this.query.paymentTotals(scope),
      this.query.donationTotals(scope),
      this.query.outcomeCounts(scope),
    ]);
    const total = sum(products);
    const kind = (k: ProductKind) => sum(products.filter((r) => r.key.startsWith(`${k}:`))).sold;
    return {
      salesMinor: total.salesMinor,
      retailValueSoldMinor: total.retailValueSoldMinor,
      soldUnits: total.sold,
      listedUnits: total.listed,
      sellThroughPct: pct(total.sold, total.listed),
      bagsSold: kind(ProductKind.BAG),
      itemsSold: kind(ProductKind.ITEM),
      topSellers: ranked(products)
        .slice(0, 3)
        .map((r) => r.name ?? ''),
      uniqueBuyers: buyers.uniqueBuyers,
      repeatPct: pct(buyers.repeatBuyers, buyers.uniqueBuyers),
      netEarningsMinor: payments.netMinor,
      donatedKg: kg3(donations.totalKg),
      collectedPct: pct(outcomes.collected, outcomes.collected + outcomes.noShow),
      noShowOrders: outcomes.noShow,
      cancelledOrders: outcomes.cancelled,
    };
  }

  /** B18 (R-RPT-09): every day of the week, or every collection window, of the same cohort. */
  async salesActivity(scope: InsightsScope, view: 'DAY' | 'WINDOW'): Promise<SaversSalesActivityDto> {
    const rows = await this.query.cohort(scope, view === 'DAY' ? 'DOW' : 'WINDOW');
    const total = sum(rows);
    let out: SaversActivityRowDto[];
    if (view === 'DAY') {
      out = DAYS.map((d, i) => {
        const r = rows.find((x) => x.key === String(i + 1));
        const listed = r?.listed ?? 0;
        const sold = r?.sold ?? 0;
        return { key: d, listed, sold, soldPct: pct(sold, listed) };
      });
    } else {
      out = rows
        .map((r) => ({ key: r.key, listed: r.listed, sold: r.sold, soldPct: pct(r.sold, r.listed) }))
        .sort((a, b) => a.key.localeCompare(b.key));
    }
    let best: { key: string; soldPct: number } | null = null;
    for (const r of out) if (r.listed > 0 && (best === null || r.soldPct > best.soldPct)) best = { key: r.key, soldPct: r.soldPct };
    return { listed: total.listed, sold: total.sold, soldPct: pct(total.sold, total.listed), rows: out, best };
  }

  /** B19 */
  async types(scope: InsightsScope): Promise<SaversInsightsTypesDto> {
    const rows = await this.query.cohort(scope, 'KIND');
    const of = (k: ProductKind): SaversKindTotalsDto => {
      const r = rows.find((x) => x.key === k);
      const listed = r?.listed ?? 0;
      const sold = r?.sold ?? 0;
      return { listed, sold, soldPct: pct(sold, listed), salesMinor: r?.salesMinor ?? 0, retailValueSoldMinor: r?.retailValueSoldMinor ?? 0 };
    };
    return { bags: of(ProductKind.BAG), items: of(ProductKind.ITEM) };
  }

  /** SG1, D01 "Sales by week": Monday weeks of the period, also those without sales; the same cohort as the overview. */
  async weeks(scope: InsightsScope): Promise<SaversWeeksDto> {
    const rows = await this.query.cohort(scope, 'WEEK');
    return {
      rows: weeksOf(scope.period.from, scope.period.to).map((week) => {
        const r = rows.find((x) => x.key === week);
        return { week, salesMinor: r?.salesMinor ?? 0, sold: r?.sold ?? 0, listed: r?.listed ?? 0 };
      }),
    };
  }

  /** SG1, D01 "Sell-through by category": categories that were listed, best first. */
  async categories(scope: InsightsScope): Promise<SaversCategoriesDto> {
    const rows = await this.query.cohort(scope, 'CATEGORY');
    return {
      rows: rows
        .filter((r) => r.listed > 0)
        .map((r) => ({ categoryKey: r.key, listed: r.listed, sold: r.sold, soldPct: pct(r.sold, r.listed), salesMinor: r.salesMinor }))
        .sort((a, b) => b.soldPct - a.soldPct || b.sold - a.sold || a.categoryKey.localeCompare(b.categoryKey)),
    };
  }

  /** B20 (one kind) and D01 (undefined = bags and items together): top 10 by quantity sold. */
  async topSellers(scope: InsightsScope, kind: ProductKind | undefined): Promise<SaversTopSellersDto> {
    const rows = await this.query.cohort({ ...scope, kind }, 'PRODUCT');
    return {
      rows: ranked(rows)
        .slice(0, TOP_SELLERS)
        .map((r, i) => ({ rank: i + 1, name: r.name ?? '', kind: r.key.split(':')[0] as ProductKind, sold: r.sold, salesMinor: r.salesMinor, soldPct: pct(r.sold, r.listed) })),
    };
  }

  /** B21 (R-RPT-07, R-RPT-10: aggregates only). */
  async customers(scope: InsightsScope): Promise<SaversCustomersDto> {
    const [buyers, cohort] = await Promise.all([this.query.buyers(scope), this.query.cohort(scope, 'NONE')]);
    const sales = sum(cohort).salesMinor;
    const first = buyers.uniqueBuyers - buyers.repeatBuyers;
    return {
      uniqueBuyers: buyers.uniqueBuyers,
      repeatPct: pct(buyers.repeatBuyers, buyers.uniqueBuyers),
      firstTime: { count: first, pct: pct(first, buyers.uniqueBuyers) },
      repeat: { count: buyers.repeatBuyers, pct: pct(buyers.repeatBuyers, buyers.uniqueBuyers) },
      avgPurchasesPerBuyer: ratio1(buyers.orders, buyers.uniqueBuyers),
      avgSpendPerBuyerMinor: divRound(sales, buyers.uniqueBuyers),
    };
  }

  /** B22 / D02 (R-PAY-06/07). `status` narrows the rows; the totals always cover the whole period. */
  async payments(scope: InsightsScope, q: { status?: SaversPaymentStatus; page?: number; pageSize?: number }): Promise<SaversPaymentsDto> {
    const p = page(q.page, q.pageSize);
    const [totals, { rows, total }] = await Promise.all([
      this.query.paymentTotals(scope),
      this.query.paymentRows(scope, { status: q.status, skip: p.skip, take: p.pageSize }),
    ]);
    const lines = rows.length
      ? await this.prisma.saversOrderLine.findMany({
          where: { orderId: { in: rows.map((r) => r.id) } },
          select: { orderId: true, name: true, quantity: true },
          orderBy: { id: 'asc' },
        })
      : [];
    return {
      netEarningsMinor: totals.netMinor,
      totals: {
        grossMinor: totals.grossMinor,
        feesMinor: totals.feesMinor,
        commissionMinor: totals.commissionMinor,
        refundsMinor: totals.refundsMinor,
        netMinor: totals.netMinor,
      },
      donatedBySavefulMinor: totals.donatedBySavefulMinor,
      donationRecipientName: totals.donationRecipientName,
      rows: rows.map((r) => ({
        orderId: r.orderId,
        shortRef: `#${r.reference.slice(-4)}`,
        reference: r.reference,
        siteName: r.siteName,
        siteTimezone: r.siteTimezone ?? scope.timezone,
        date: r.date.toISOString(),
        lines: lines.filter((l) => l.orderId === r.id).map((l) => ({ name: l.name, quantity: l.quantity })),
        grossMinor: r.grossMinor,
        feeMinor: r.feeMinor,
        commissionMinor: r.commissionMinor,
        commissionBps: r.commissionBps,
        adjustmentsMinor: r.adjustmentsMinor,
        netMinor: r.netMinor,
        status: r.status,
        payoutRef: r.payoutRef,
      })),
      pagination: pagination(p.page, p.pageSize, total),
    };
  }

  /** PB1 `prior=true` on payments: the period's totals only (no rows). */
  async paymentTotals(scope: InsightsScope): Promise<{ netEarningsMinor: number; totals: SaversPaymentsDto['totals']; donatedBySavefulMinor: number }> {
    const t = await this.query.paymentTotals(scope);
    return {
      netEarningsMinor: t.netMinor,
      totals: { grossMinor: t.grossMinor, feesMinor: t.feesMinor, commissionMinor: t.commissionMinor, refundsMinor: t.refundsMinor, netMinor: t.netMinor },
      donatedBySavefulMinor: t.donatedBySavefulMinor,
    };
  }

  /** B23 (R-CON-03): completed Connect donations of Savers food. */
  async donations(scope: InsightsScope, q: { page?: number; pageSize?: number }): Promise<SaversDonationsDto> {
    const totals = await this.query.donationTotals(scope);
    const p = page(q.page, q.pageSize);
    const rows = await this.query.donationRows(scope, { skip: p.skip, take: p.pageSize });
    return {
      totalKg: kg3(totals.totalKg),
      completedCount: totals.completedCount,
      rows: rows.map((r) => ({ ...r, weightKg: r.weightKg === null ? null : kg3(r.weightKg), collectedAt: r.collectedAt.toISOString() })),
      pagination: pagination(p.page, p.pageSize, totals.completedCount),
    };
  }
}
