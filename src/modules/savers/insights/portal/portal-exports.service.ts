import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../infra/prisma/prisma.service';
import { csvExport, csvFilename, CsvColumn, CsvFilters } from '../csv';
import { MIN_CUSTOMER_COHORT } from '../insights.definitions';
import { SaversInsightsQueryDto, SaversPaymentStatus, SaversSiteSort } from '../insights.dto';
import { InsightsQuery, ListingExportRow, PaymentRow } from '../insights.query';
import { InsightsService } from '../insights.service';
import { InsightsScope } from '../insights-scope';
import { SaversExportSection, SaversSiteRowDto } from './portal-insights.dto';
import { PortalInsightsService } from './portal-insights.service';

/** Most rows one export holds (a year of a large enterprise's payments fits); the header comment says when cut. */
export const EXPORT_MAX_ROWS = 50_000;
/** Order ids per line lookup (keeps each `IN (…)` list small). */
const LINE_CHUNK = 1_000;

export interface CsvFile {
  filename: string;
  body: string;
}

interface Metric {
  metric: string;
  value: string | number | null;
}

const METRIC_COLUMNS: CsvColumn<Metric>[] = [
  { header: 'metric', value: (r) => r.metric },
  { header: 'value', value: (r) => r.value },
];

function metrics(obj: Record<string, unknown>): Metric[] {
  return Object.entries(obj)
    .filter(([k]) => k !== 'prior')
    .map(([metric, v]) => ({
      metric,
      value: Array.isArray(v) ? v.join('; ') : typeof v === 'number' || typeof v === 'string' ? v : v === null ? null : JSON.stringify(v),
    }));
}

/**
 * PB1 exports (CONTRACT B.7): `GET /savers/insights/:section/export.csv` and `GET /savers/payments/export.csv`.
 * The same InsightsQuery reads as the JSON routes, written by S12's csvExport (UTF-8 BOM, a filter comment line,
 * formula-injection guard), so CSV totals equal JSON totals. R-RPT-10: a customer export with fewer than
 * MIN_CUSTOMER_COHORT buyers withholds every breakdown (only the buyer count is shown).
 */
@Injectable()
export class PortalExportsService {
  constructor(
    private readonly insights: InsightsService,
    private readonly portal: PortalInsightsService,
    private readonly query: InsightsQuery,
    private readonly prisma: PrismaService,
  ) {}

  private filters(scope: InsightsScope, q: SaversInsightsQueryDto, extra: CsvFilters = {}): CsvFilters {
    return {
      from: scope.period.from,
      to: scope.period.to,
      timezone: scope.timezone,
      currency: scope.currency,
      siteId: q.siteId ?? 'all',
      state: q.state,
      categoryKey: q.categoryKey,
      kind: q.kind,
      groupId: q.groupId,
      clusterId: q.clusterId,
      territoryId: q.territoryId,
      ...extra,
    };
  }

  private file(section: string, scope: InsightsScope, body: string): CsvFile {
    return { filename: csvFilename(section, scope.period.from, scope.period.to), body };
  }

  async section(section: SaversExportSection, scope: InsightsScope, q: SaversInsightsQueryDto): Promise<CsvFile> {
    switch (section) {
      case 'overview':
        return this.file(section, scope, csvExport(metrics({ ...(await this.insights.overview(scope)) }), METRIC_COLUMNS, this.filters(scope, q)));
      case 'outcomes':
        return this.file(section, scope, csvExport(metrics({ ...(await this.portal.outcomes(scope)) }), METRIC_COLUMNS, this.filters(scope, q)));
      case 'customers':
        return this.file(section, scope, await this.customers(scope, q));
      case 'sites':
        return this.file(section, scope, await this.sites(scope, q));
      case 'donations':
        return this.file(section, scope, await this.donations(scope, q));
      case 'listings':
        return this.file(section, scope, await this.listings(scope, q));
    }
  }

  private async customers(scope: InsightsScope, q: SaversInsightsQueryDto): Promise<string> {
    const c = await this.insights.customers(scope);
    if (c.uniqueBuyers < MIN_CUSTOMER_COHORT) {
      return csvExport([{ metric: 'uniqueBuyers', value: c.uniqueBuyers }], METRIC_COLUMNS, this.filters(scope, q, { withheld: `fewer than ${MIN_CUSTOMER_COHORT} buyers` }));
    }
    const rows: Metric[] = [
      { metric: 'uniqueBuyers', value: c.uniqueBuyers },
      { metric: 'repeatPct', value: c.repeatPct },
      { metric: 'firstTimeCount', value: c.firstTime.count },
      { metric: 'firstTimePct', value: c.firstTime.pct },
      { metric: 'repeatCount', value: c.repeat.count },
      { metric: 'repeatCountPct', value: c.repeat.pct },
      { metric: 'avgPurchasesPerBuyer', value: c.avgPurchasesPerBuyer },
      { metric: 'avgSpendPerBuyerMinor', value: c.avgSpendPerBuyerMinor },
    ];
    return csvExport(rows, METRIC_COLUMNS, this.filters(scope, q));
  }

  private async sites(scope: InsightsScope, q: SaversInsightsQueryDto): Promise<string> {
    const { rows } = await this.portal.sites(scope, (q.sort ?? 'SALES') as SaversSiteSort);
    const columns: CsvColumn<SaversSiteRowDto>[] = [
      { header: 'siteId', value: (r) => r.siteId },
      { header: 'siteName', value: (r) => r.siteName },
      { header: 'state', value: (r) => r.state },
      { header: 'groupName', value: (r) => r.groupName },
      { header: 'clusterName', value: (r) => r.clusterName },
      { header: 'territoryName', value: (r) => r.territoryName },
      { header: 'salesMinor', value: (r) => r.salesMinor },
      { header: 'unitsSold', value: (r) => r.unitsSold },
      { header: 'sellThroughPct', value: (r) => r.sellThroughPct },
      { header: 'collectedPct', value: (r) => r.collectedPct },
      { header: 'foodSavedKg', value: (r) => r.foodSavedKg },
      { header: 'donatedKg', value: (r) => r.donatedKg },
      { header: 'netEarningsMinor', value: (r) => r.netEarningsMinor },
    ];
    return csvExport(rows, columns, this.filters(scope, q, { sort: q.sort ?? 'SALES' }));
  }

  private async donations(scope: InsightsScope, q: SaversInsightsQueryDto): Promise<string> {
    const rows = await this.query.donationRows(scope, { skip: 0, take: EXPORT_MAX_ROWS + 1 });
    const cut = rows.length > EXPORT_MAX_ROWS;
    return csvExport(
      rows.slice(0, EXPORT_MAX_ROWS),
      [
        { header: 'collectedAt', value: (r) => r.collectedAt.toISOString() },
        { header: 'recipientName', value: (r) => r.recipientName },
        { header: 'foodType', value: (r) => r.foodType },
        { header: 'units', value: (r) => r.units },
        { header: 'weightKg', value: (r) => (r.weightKg === null ? null : Math.round(r.weightKg * 1000) / 1000) },
      ],
      this.filters(scope, q, cut ? { truncated: `first ${EXPORT_MAX_ROWS} rows` } : {}),
    );
  }

  private async listings(scope: InsightsScope, q: SaversInsightsQueryDto): Promise<string> {
    const rows = await this.query.listingRows(scope, EXPORT_MAX_ROWS + 1);
    const cut = rows.length > EXPORT_MAX_ROWS;
    const columns: CsvColumn<ListingExportRow>[] = [
      { header: 'listingId', value: (r) => r.listingId },
      { header: 'siteName', value: (r) => r.siteName },
      { header: 'name', value: (r) => r.name },
      { header: 'kind', value: (r) => r.kind },
      { header: 'categoryKey', value: (r) => r.categoryKey },
      { header: 'status', value: (r) => r.status },
      { header: 'collectionStart', value: (r) => r.collectionStart.toISOString() },
      { header: 'collectionEnd', value: (r) => r.collectionEnd.toISOString() },
      { header: 'saverPriceMinor', value: (r) => r.saverPriceMinor },
      { header: 'referencePriceMinor', value: (r) => r.referencePriceMinor },
      { header: 'listed', value: (r) => r.listed },
      { header: 'sold', value: (r) => r.sold },
      { header: 'withdrawn', value: (r) => r.withdrawn },
    ];
    return csvExport(rows.slice(0, EXPORT_MAX_ROWS), columns, this.filters(scope, q, cut ? { truncated: `first ${EXPORT_MAX_ROWS} rows` } : {}));
  }

  /** D02 payments: every row of the period (`status` narrows rows, like the JSON), lines as `name × qty; …`. */
  async payments(scope: InsightsScope, q: SaversInsightsQueryDto & { status?: SaversPaymentStatus }): Promise<CsvFile> {
    const { rows } = await this.query.paymentRows(scope, { status: q.status, skip: 0, take: EXPORT_MAX_ROWS + 1 });
    const cut = rows.length > EXPORT_MAX_ROWS;
    const kept = rows.slice(0, EXPORT_MAX_ROWS);
    const lines = new Map<number, string[]>();
    for (let i = 0; i < kept.length; i += LINE_CHUNK) {
      const ids = kept.slice(i, i + LINE_CHUNK).map((r) => r.id);
      const found = await this.prisma.saversOrderLine.findMany({
        where: { orderId: { in: ids } },
        select: { orderId: true, name: true, quantity: true },
        orderBy: { id: 'asc' },
      });
      for (const l of found) {
        const list = lines.get(l.orderId) ?? [];
        list.push(`${l.name} × ${l.quantity}`);
        lines.set(l.orderId, list);
      }
    }
    const columns: CsvColumn<PaymentRow>[] = [
      { header: 'date', value: (r) => r.date.toISOString() },
      { header: 'reference', value: (r) => r.reference },
      { header: 'shortRef', value: (r) => `#${r.reference.slice(-4)}` },
      { header: 'siteName', value: (r) => r.siteName },
      { header: 'lines', value: (r) => (lines.get(r.id) ?? []).join('; ') },
      { header: 'grossMinor', value: (r) => r.grossMinor },
      { header: 'feeMinor', value: (r) => r.feeMinor },
      { header: 'commissionMinor', value: (r) => r.commissionMinor },
      { header: 'adjustmentsMinor', value: (r) => r.adjustmentsMinor },
      { header: 'netMinor', value: (r) => r.netMinor },
      { header: 'status', value: (r) => r.status },
      { header: 'payoutRef', value: (r) => r.payoutRef },
    ];
    const body = csvExport(kept, columns, this.filters(scope, q, { status: q.status, ...(cut ? { truncated: `first ${EXPORT_MAX_ROWS} rows` } : {}) }));
    return this.file('payments', scope, body);
  }
}
