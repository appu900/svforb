import { Injectable } from '@nestjs/common';
import { Prisma, SellMoreOrderStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { CsvColumn, csvExport } from '../../savers/insights/csv';
import { localDateIn } from '../../savers/insights/insights-scope';
import { SaversClock } from '../../savers/savers-clock';
import { businessTypeLabel } from '../access/describe';
import { SellMoreCaller } from '../access/sell-more-access.service';
import { LISTING_INCLUDE, ListingRow } from '../common/locks';
import { kgNumber, orderedQuantity, quantity, weightKg } from '../common/packaging';
import { pageOf, paged } from '../common/paging';
import { SellMoreFeesService } from '../fees/fees.service';
import { available, statusLabel } from '../listings/listing-rules';
import { SellMoreParties } from '../market/party.service';
import { commissionMinorOf } from '../orders/order-view';
import { orderStatusLabel } from '../orders/order-machine';
import { sellMoreError } from '../sell-more.errors';
import { commissionLabel, commissionRule } from '../settings/fee-terms';
import { SellMoreSettingsService } from '../settings/sell-more-settings.service';
import { SellMoreAttention } from './attention.service';
import { OutcomeKey, SellMoreReportsQuery } from './reports.query';
import { ReportPageDto, ReportQueryDto, ReportScope, SellMoreReportScopes, categoryLabel } from './report-scope';

export type ReportSection = 'listings' | 'orders' | 'buyers' | 'food';
export interface CsvFile {
  filename: string;
  body: string;
}

/** A report nobody can open in a spreadsheet helps nobody: ask for a shorter period instead of cutting it off. */
export const CSV_MAX_ROWS = 50_000;
const EVERYTHING = { skip: 0, take: CSV_MAX_ROWS + 1 };
const PRODUCT = 'Saveful Sell More';

const OUTCOME_LABEL: Record<OutcomeKey, string> = {
  BUSINESSES: 'Sold to businesses',
  SAVERS: 'Sold to the public (Savers)',
  CONNECT: 'Donated (Saveful Connect)',
  RECORDED: 'Recorded (Make Food Count)',
};

const ORDER_INCLUDE = { sellerSite: { select: { name: true, organisationName: true } } } satisfies Prisma.SellMoreOrderInclude;
type OrderRow = Prisma.SellMoreOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

/** Amounts in CSV files are written as 7600.00, with the currency in its own column. */
export const decimal = (minor: number | null): string | null => (minor === null ? null : (minor / 100).toFixed(2));

export function csvFile(name: string, period: { from: string; to: string }, body: string): CsvFile {
  return { filename: `saveful-sell-more-${name}-${period.from}-${period.to}.csv`, body };
}

/** D08 for one seller. */
@Injectable()
export class SellMoreReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: SellMoreReportScopes,
    private readonly query: SellMoreReportsQuery,
    private readonly attention: SellMoreAttention,
    private readonly fees: SellMoreFeesService,
    private readonly settings: SellMoreSettingsService,
    private readonly parties: SellMoreParties,
    private readonly clock: SaversClock,
  ) {}

  async overview(caller: SellMoreCaller, q: ReportQueryDto) {
    const s = await this.scopes.forSeller(caller, q);
    const now = this.clock.now();
    const headOffice = caller.isHeadOffice || caller.viewOnly;
    const [totals, prior, weeks, buyers, sellThroughPercent, outcomes, attention, terms, recent] = await Promise.all([
      this.query.totals(s),
      this.query.totals({ ...s, ...s.prior }),
      this.query.weeks(s),
      this.query.buyers(s),
      this.query.sellThrough(s, now),
      this.query.outcomes(s),
      this.attention.counts(s.sellerId, s.siteIds, headOffice),
      this.settings.terms(s.sellerId, s.billing.market.code, now),
      this.orderRows(s, { skip: 0, take: 5 }),
    ]);
    return {
      period: s.period,
      timezone: s.timezone,
      currency: s.billing.market.currency,
      salesMinor: totals.salesMinor,
      salesChangeMinor: totals.salesMinor - prior.salesMinor,
      commissionMinor: totals.commissionMinor,
      youKeepMinor: totals.salesMinor - totals.commissionMinor,
      commissionLabel: terms ? commissionLabel(commissionRule(terms.terms.commission)) : '',
      ordersCompleted: totals.orders,
      partDeliveries: totals.partDeliveries,
      foodSoldKg: totals.foodKg,
      unknownWeightUnits: totals.unknownWeightUnits,
      sellThroughPercent,
      buyers: buyers.buyers,
      repeatBuyers: buyers.repeat,
      weeks,
      outcomes: outcomes.map((o) => ({ key: o.key, label: OUTCOME_LABEL[o.key], kg: o.kg, unknownWeightUnits: o.unknownWeightUnits })),
      // "Fees this month" is always the current month of the whole business.
      fees: headOffice ? await this.fees.month(s.sellerId, undefined, caller.isHeadOffice && !caller.viewOnly) : null,
      recentOrders: recent.rows,
      attention,
    };
  }

  async section(caller: SellMoreCaller, section: ReportSection, q: ReportPageDto) {
    const s = await this.scopes.forSeller(caller, q);
    const p = pageOf(q);
    const { rows, total, totals } = await this.read(section, s, { skip: p.skip, take: p.take });
    return { ...paged<unknown>(rows, total, p), totals, period: s.period, timezone: s.timezone, currency: s.billing.market.currency };
  }

  private read(section: ReportSection, s: ReportScope, page: { skip: number; take: number }) {
    return { orders: () => this.orderRows(s, page), listings: () => this.listingRows(s, page), buyers: () => this.buyerRows(s, page), food: () => this.foodRows(s, page) }[section]();
  }

  // ─── Rows ────────────────────────────────────────────────────────────────

  private async orderRows(s: ReportScope, page: { skip: number; take: number }) {
    const where = this.query.orderWhere(s);
    const [total, rows, totals] = await Promise.all([
      this.prisma.sellMoreOrder.count({ where }),
      this.prisma.sellMoreOrder.findMany({ where, include: ORDER_INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...page }),
      this.query.totals(s),
    ]);
    const names = await this.parties.load(rows.map((o) => o.buyerOrganisationId));
    return {
      total,
      rows: rows.map((o) => this.orderRow(o, names.get(o.buyerOrganisationId)?.name ?? '')),
      totals: { ordersCompleted: totals.orders, salesMinor: totals.salesMinor, commissionMinor: totals.commissionMinor, youKeepMinor: totals.salesMinor - totals.commissionMinor, foodSoldKg: totals.foodKg },
    };
  }

  /** Goods and quantity are what counts: the accepted part once the delivery is settled. */
  private orderRow(o: OrderRow, buyer: string) {
    const done = o.status === SellMoreOrderStatus.COMPLETED;
    const part = done && (o.notAcceptedUnits ?? 0) > 0;
    const off = ([SellMoreOrderStatus.DECLINED, SellMoreOrderStatus.EXPIRED, SellMoreOrderStatus.CANCELLED, SellMoreOrderStatus.REJECTED] as SellMoreOrderStatus[]).includes(o.status);
    const units = part ? (o.acceptedUnits ?? 0) : o.units;
    return {
      id: o.publicId,
      reference: o.reference,
      buyer,
      title: o.title,
      batchNumber: o.batchNumber,
      siteName: o.sellerSite.name ?? o.sellerSite.organisationName,
      quantity: part ? quantity(units, o) : orderedQuantity(o.format, o.quantity, o.units, o),
      weightKg: kgNumber(weightKg(units, o.netWeightKg)),
      goodsMinor: done ? (o.acceptedMinor ?? 0) : o.goodsMinor,
      commissionMinor: off ? null : commissionMinorOf(o),
      currency: o.currency,
      status: o.status,
      statusLabel: orderStatusLabel(o.status, part),
      createdAt: o.createdAt.toISOString(),
      completedAt: o.completedAt?.toISOString() ?? null,
    };
  }

  private async listingRows(s: ReportScope, page: { skip: number; take: number }) {
    const now = this.clock.now();
    const where = this.query.listingWhere(s, now);
    const [total, rows, sellThroughPercent] = await Promise.all([
      this.prisma.sellMoreListing.count({ where }),
      this.prisma.sellMoreListing.findMany({ where, include: LISTING_INCLUDE, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], ...page }),
      this.query.sellThrough(s, now),
    ]);
    const sales = await this.query.listingSales(s, rows.map((l) => l.id));
    return { total, rows: rows.map((l) => this.listingRow(l, sales.get(l.id))), totals: { listings: total, sellThroughPercent } };
  }

  private listingRow(l: ListingRow, sales: { orders: number; salesMinor: number } | undefined) {
    const needed = l.formats.some((f) => f.enabled && f.status === 'PRICE_NEEDED');
    return {
      id: l.publicId,
      title: l.title,
      batchNumber: l.batchNumber,
      siteName: l.site.name ?? l.site.organisationName,
      categoryKey: l.categoryKey,
      status: l.status,
      statusLabel: statusLabel(l.status, l.pauseReason, needed, l.holds.length > 0),
      listed: quantity(l.totalUnits, l),
      sold: quantity(l.soldUnits, l),
      available: quantity(available(l), l),
      sellThroughPercent: l.totalUnits ? Math.round((l.soldUnits * 100) / l.totalUnits) : null,
      /** Of this period */
      orders: sales?.orders ?? 0,
      salesMinor: sales?.salesMinor ?? 0,
      currency: l.currency,
      publishedAt: l.publishedAt?.toISOString() ?? null,
      endsAt: (l.endedAt ?? l.endsAt)?.toISOString() ?? null,
    };
  }

  private async buyerRows(s: ReportScope, page: { skip: number; take: number }) {
    const counts = await this.query.buyers(s);
    const rows = await this.query.buyerRows(s, page);
    const names = await this.parties.load(rows.map((r) => r.buyerId));
    return {
      total: counts.buyers,
      rows: rows.map((r) => {
        const info = names.get(r.buyerId);
        return {
          id: String(r.buyerId),
          name: info?.name ?? '',
          businessType: info?.businessType ?? null,
          businessTypeLabel: businessTypeLabel(info?.businessType ?? null),
          orders: r.orders,
          salesMinor: r.salesMinor,
          foodKg: r.foodKg,
          repeat: r.repeat,
          lastOrderAt: r.lastOrderAt.toISOString(),
          currency: s.billing.market.currency,
        };
      }),
      totals: { buyers: counts.buyers, repeatBuyers: counts.repeat },
    };
  }

  private async foodRows(s: ReportScope, page: { skip: number; take: number }) {
    const outcomes = await this.query.outcomes(s);
    const rows = await this.query.foodRows(s, page);
    return {
      total: outcomes.reduce((sum, o) => sum + o.rows, 0),
      rows: rows.map((r) => ({
        key: r.key,
        label: OUTCOME_LABEL[r.key],
        at: r.at.toISOString(),
        title: r.title,
        batchNumber: r.batchNumber,
        units: Number(r.units),
        weightKg: r.kg === null ? null : kgNumber(new Prisma.Decimal(r.kg)),
        organisation: r.organisation,
      })),
      totals: {
        outcomes: outcomes.map((o) => ({ key: o.key, label: OUTCOME_LABEL[o.key], kg: o.kg })),
        kg: Number(outcomes.reduce((sum, o) => sum + o.kg, 0).toFixed(3)),
        unknownWeightUnits: outcomes.reduce((sum, o) => sum + o.unknownWeightUnits, 0),
      },
    };
  }

  // ─── CSV ─────────────────────────────────────────────────────────────────

  async csv(caller: SellMoreCaller, section: ReportSection, q: ReportQueryDto): Promise<CsvFile> {
    const s = await this.scopes.forSeller(caller, q);
    const day = (iso: string | null) => (iso ? localDateIn(new Date(iso), s.timezone) : null);
    const filters = { from: s.period.from, to: s.period.to, timezone: s.timezone, siteId: q.siteId, category: q.category ? categoryLabel(q.category) : undefined, buyer: q.buyer, groupId: q.groupId, clusterId: q.clusterId, territoryId: q.territoryId };
    const write = <T>(r: { rows: T[]; total: number }, columns: CsvColumn<T>[]) => {
      if (r.total > CSV_MAX_ROWS) throw sellMoreError('INVALID_DATES', 'There is too much data for one file. Choose a shorter period.');
      return csvFile(section, s.period, csvExport(r.rows, columns, filters, PRODUCT));
    };
    switch (section) {
      case 'orders':
        return write(await this.orderRows(s, EVERYTHING), [
          { header: 'Order', value: (r) => r.reference },
          { header: 'Buyer', value: (r) => r.buyer },
          { header: 'Product', value: (r) => r.title },
          { header: 'Batch', value: (r) => r.batchNumber },
          { header: 'Site', value: (r) => r.siteName },
          { header: 'Quantity', value: (r) => r.quantity.label },
          { header: 'Weight (kg)', value: (r) => r.weightKg },
          { header: 'Goods', value: (r) => decimal(r.goodsMinor) },
          { header: 'Commission', value: (r) => decimal(r.commissionMinor) },
          { header: 'Currency', value: (r) => r.currency },
          { header: 'Status', value: (r) => r.statusLabel },
          { header: 'Ordered', value: (r) => day(r.createdAt) },
          { header: 'Completed', value: (r) => day(r.completedAt) },
        ]);
      case 'listings':
        return write(await this.listingRows(s, EVERYTHING), [
          { header: 'Product', value: (r) => r.title },
          { header: 'Batch', value: (r) => r.batchNumber },
          { header: 'Site', value: (r) => r.siteName },
          { header: 'Status', value: (r) => r.statusLabel },
          { header: 'Listed', value: (r) => r.listed.label },
          { header: 'Listed (products)', value: (r) => r.listed.units },
          { header: 'Sold', value: (r) => r.sold.label },
          { header: 'Sold (products)', value: (r) => r.sold.units },
          { header: 'Sold (%)', value: (r) => r.sellThroughPercent },
          { header: 'Orders completed', value: (r) => r.orders },
          { header: 'Sales', value: (r) => decimal(r.salesMinor) },
          { header: 'Currency', value: (r) => r.currency },
          { header: 'Published', value: (r) => day(r.publishedAt) },
          { header: 'Ends', value: (r) => day(r.endsAt) },
        ]);
      case 'buyers':
        return write(await this.buyerRows(s, EVERYTHING), [
          { header: 'Buyer', value: (r) => r.name },
          { header: 'Type', value: (r) => r.businessTypeLabel },
          { header: 'Orders completed', value: (r) => r.orders },
          { header: 'Sales', value: (r) => decimal(r.salesMinor) },
          { header: 'Currency', value: (r) => r.currency },
          { header: 'Food (kg)', value: (r) => r.foodKg },
          { header: 'Repeat buyer', value: (r) => (r.repeat ? 'Yes' : 'No') },
          { header: 'Last order', value: (r) => day(r.lastOrderAt) },
        ]);
      case 'food':
        return write(await this.foodRows(s, EVERYTHING), [
          { header: 'Date', value: (r) => day(r.at) },
          { header: 'Where it went', value: (r) => r.label },
          { header: 'Product', value: (r) => r.title },
          { header: 'Batch', value: (r) => r.batchNumber },
          { header: 'Products', value: (r) => r.units },
          { header: 'Weight (kg)', value: (r) => r.weightKg },
          { header: 'To', value: (r) => r.organisation },
        ]);
    }
  }
}
