import { Injectable } from '@nestjs/common';
import { OutcomePathway, Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SaversPaymentStatus } from './insights.dto';
import { InsightsPeriod, InsightsScope } from './insights-scope';

/** How cohort totals are grouped (R-RPT-09: every view uses the same cohort and totals as the summary). */
export type CohortGroup = 'NONE' | 'KIND' | 'DOW' | 'WINDOW' | 'PRODUCT' | 'SITE' | 'DAY' | 'WEEK' | 'MONTH' | 'CATEGORY';

export interface CohortRow {
  key: string;
  listed: number;
  sold: number;
  salesMinor: number;
  retailValueSoldMinor: number;
  /** Sold orders with a line in the group */
  orders: number;
  /** PRODUCT: the most recent listing name of the group */
  name: string | null;
}

export interface BuyerTotals {
  uniqueBuyers: number;
  repeatBuyers: number;
  orders: number;
}

export interface PaymentTotals {
  grossMinor: number;
  feesMinor: number;
  commissionMinor: number;
  refundsMinor: number;
  netMinor: number;
  donatedBySavefulMinor: number;
  donationRecipientName: string | null;
  /** What Saveful keeps: commission − donation − fees it absorbed + fees charged back (R-PAY-02/04) */
  savefulNetMinor: number;
  orders: number;
}

export interface OutcomeCounts {
  collected: number;
  noShow: number;
  cancelled: number;
  refunded: number;
  gift: number;
  nominee: number;
  total: number;
}

export interface ListingActivity {
  businesses: number;
  sites: number;
  listings: number;
  unitsListed: number;
}

export interface PurchaserRow {
  consumerRef: string;
  orders: number;
  firstOrderAt: Date;
}

export interface PaymentRow {
  id: number;
  orderId: string;
  reference: string;
  siteName: string;
  siteTimezone: string | null;
  date: Date;
  grossMinor: number;
  feeMinor: number;
  commissionMinor: number;
  commissionBps: number;
  adjustmentsMinor: number;
  netMinor: number;
  donationMinor: number;
  status: SaversPaymentStatus;
  payoutRef: string | null;
}

export interface DonationRow {
  recipientName: string;
  foodType: string;
  units: number;
  weightKg: number | null;
  collectedAt: Date;
}

/** PB1 D03: per-site figures the cohort does not carry (net earnings, collection rate, food saved, donated). */
export interface SiteFigures {
  netMinor: number;
  collected: number;
  noShow: number;
  foodSavedKg: number;
  donatedKg: number;
}

/** PB1 D01 "needs attention": counts in scope, as of now. */
export interface NeedsAttention {
  awaitingCollectionNow: number;
  listingsEndingWithStock: number;
  leftoverNotDonated: number;
  failedPayouts: number;
  issuesToReply: number;
}

/** PB1 D01: a LIVE listing with stock whose window closes within this time is "ending with stock left". */
export const ENDING_SOON_MS = 2 * 60 * 60 * 1000;
/** PB1 D01: an ENDED listing with units left is "food left over, not yet donated" for this long after it ended. */
export const LEFTOVER_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

/** PB1 listings export: one row per root listing in the cohort. */
export interface ListingExportRow {
  listingId: string;
  siteName: string;
  name: string;
  kind: string;
  categoryKey: string;
  status: string;
  collectionStart: Date;
  collectionEnd: Date;
  saverPriceMinor: number;
  referencePriceMinor: number;
  listed: number;
  sold: number;
  withdrawn: number;
}

/** Orders that count as sold (R-RPT-02): paid or later, not cancelled; fully refunded ones are excluded separately. */
const SOLD = Prisma.sql`o."status" IN ('PAID','AWAITING_COLLECTION','COLLECTED','NO_SHOW') AND o."refundState" <> 'FULL'`;

const n = (v: bigint | number | Prisma.Decimal | null | undefined): number => (v === null || v === undefined ? 0 : Number(v));

/**
 * The Savers insights query layer (S12, SPEC §12). Parameterised raw SQL only (`Prisma.sql`), one currency per query,
 * every predicate on indexed columns (organisation, site, collectionStart / occurredAt), the period turned into UTC
 * bounds by Postgres in the scope's timezone (DST-safe), and site-timezone buckets with `AT TIME ZONE`.
 * Read-only; never inside a transaction.
 */
@Injectable()
export class InsightsQuery {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * At most this many insights/analytics reads hold a database connection at once in this process (the pool has 20).
   * Dashboards run several reads in parallel; without a cap a handful of people opening them together could take
   * every connection and make checkout or collection wait. Reads above the cap queue here (first in, first out).
   */
  static readonly MAX_CONCURRENT_READS = 6;
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  private async slot<T>(work: () => Promise<T>): Promise<T> {
    if (this.active >= InsightsQuery.MAX_CONCURRENT_READS) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      return await work();
    } finally {
      const next = this.waiting.shift();
      if (next) next(); // hand the slot straight on (active stays the same)
      else this.active--;
    }
  }

  /**
   * Every insights read runs in its own short read-only transaction with JIT off: these queries finish in well under
   * a second, and Postgres' JIT compile (triggered by the per-buyer subplan's cost estimate) cost more than the query.
   * A batch transaction runs its statements one after another on one connection (no Promise.all on a tx client).
   */
  private async raw<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T> {
    return this.slot(async () => {
      const [, , rows] = await this.prisma.$transaction([
        this.prisma.$executeRaw`SET LOCAL jit = off`,
        this.prisma.$executeRaw`SET LOCAL transaction_read_only = on`,
        this.prisma.$queryRaw<T>(Prisma.sql(strings, ...values)),
      ]);
      return rows;
    });
  }

  // ─── shared fragments ──────────────────────────────────────────────────────

  private bounds(scope: InsightsScope, period: InsightsPeriod = scope.period): { from: Prisma.Sql; to: Prisma.Sql } {
    return {
      from: Prisma.sql`((${period.from}::date)::timestamp AT TIME ZONE ${scope.timezone})`,
      to: Prisma.sql`(((${period.to}::date) + 1)::timestamp AT TIME ZONE ${scope.timezone})`,
    };
  }

  private empty(scope: InsightsScope): boolean {
    return scope.siteIds !== null && scope.siteIds.length === 0;
  }

  /** Organisation, sites, markets and snapshot structure filters for a table alias with those columns. */
  private where(alias: 'o' | 'l', scope: InsightsScope, withCurrency = true): Prisma.Sql[] {
    const a = Prisma.raw(alias);
    const c: Prisma.Sql[] = [];
    if (withCurrency && scope.currency !== null) c.push(Prisma.sql`${a}."currency" = ${scope.currency}`);
    if (scope.organisationId !== null) c.push(Prisma.sql`${a}."organisationId" = ${scope.organisationId}`);
    if (scope.siteIds !== null) c.push(Prisma.sql`${a}."siteId" IN (${Prisma.join(scope.siteIds)})`);
    if (scope.marketCodes !== null) {
      c.push(Prisma.sql`${a}."siteId" IN (SELECT s."id" FROM "sites" s WHERE s."marketCode" IN (${Prisma.join(scope.marketCodes)}))`);
    }
    if (scope.groupId !== undefined) c.push(Prisma.sql`${a}."snapshotGroupId" = ${scope.groupId}`);
    if (scope.clusterId !== undefined) c.push(Prisma.sql`${a}."snapshotClusterId" = ${scope.clusterId}`);
    if (scope.territoryId !== undefined) c.push(Prisma.sql`${a}."snapshotTerritoryId" = ${scope.territoryId}`);
    if (scope.venueTypes) c.push(this.venueFilter(Prisma.sql`${a}."organisationId"`, scope.venueTypes));
    return c;
  }

  private venueFilter(column: Prisma.Sql, venueTypes: string[]): Prisma.Sql {
    return Prisma.sql`${column} IN (SELECT v."id" FROM "organisations" v WHERE v."venueType"::text IN (${Prisma.join(venueTypes)}))`;
  }

  private assertCurrency(scope: InsightsScope): void {
    if (scope.currency === null) throw new Error('Savers money totals need one currency (never summed across currencies)');
  }

  /** kind / categoryKey on a line or listing alias. */
  private lineFilter(alias: string, scope: InsightsScope): Prisma.Sql[] {
    const a = Prisma.raw(alias);
    const c: Prisma.Sql[] = [];
    if (scope.kind) c.push(Prisma.sql`${a}."kind" = ${scope.kind}::"ProductKind"`);
    if (scope.categoryKey) c.push(Prisma.sql`${a}."categoryKey" = ${scope.categoryKey}`);
    if (scope.categoryKeys) c.push(Prisma.sql`${a}."categoryKey" IN (${Prisma.join(scope.categoryKeys)})`);
    return c;
  }

  /** An order has at least one line matching kind / categoryKey (no-op without them). */
  private orderHasMatchingLine(scope: InsightsScope): Prisma.Sql[] {
    const f = this.lineFilter('x', scope);
    if (!f.length) return [];
    return [Prisma.sql`EXISTS (SELECT 1 FROM "savers_order_lines" x WHERE x."orderId" = o."id" AND ${Prisma.join(f, ' AND ')})`];
  }

  private groupKey(group: CohortGroup, alias: string, tz: string): Prisma.Sql {
    const a = Prisma.raw(alias);
    switch (group) {
      case 'NONE':
        return Prisma.sql`'ALL'`;
      case 'KIND':
        return Prisma.sql`${a}."kind"::text`;
      case 'CATEGORY':
        return Prisma.sql`${a}."categoryKey"`;
      case 'SITE':
        return Prisma.sql`${a}."siteId"::text`;
      case 'DOW':
        return Prisma.sql`EXTRACT(ISODOW FROM (${a}."collectionStart" AT TIME ZONE ${tz}))::int::text`;
      case 'WINDOW':
        return Prisma.sql`to_char(${a}."collectionStart" AT TIME ZONE ${tz}, 'HH24:MI') || '-' || to_char(${a}."collectionEnd" AT TIME ZONE ${tz}, 'HH24:MI')`;
      case 'DAY':
        return Prisma.sql`to_char(${a}."collectionStart" AT TIME ZONE ${tz}, 'YYYY-MM-DD')`;
      case 'WEEK':
        return Prisma.sql`to_char(date_trunc('week', ${a}."collectionStart" AT TIME ZONE ${tz}), 'YYYY-MM-DD')`;
      case 'MONTH':
        return Prisma.sql`to_char(${a}."collectionStart" AT TIME ZONE ${tz}, 'YYYY-MM')`;
      case 'PRODUCT':
        return Prisma.sql`${a}."kind"::text || ':' || COALESCE('p' || ${a}."productId"::text, 'n' || lower(btrim(${a}."name")))`;
    }
  }

  // ─── R-RPT-01..05, 09: listed, sold, sales, retail value ────────────────────

  /**
   * `opts.orders` also counts distinct sold orders per group (a sort over every line: only the analytics routes that
   * show order counts ask for it; `orders` is 0 otherwise).
   */
  async cohort(scope: InsightsScope, group: CohortGroup, period: InsightsPeriod = scope.period, opts: { orders?: boolean } = {}): Promise<CohortRow[]> {
    if (this.empty(scope)) return [];
    const { from, to } = this.bounds(scope, period);

    const listingWhere = [
      ...this.where('l', scope),
      ...this.lineFilter('l', scope),
      Prisma.sql`l."publishedAt" IS NOT NULL`,
      // R-RPT-01: root listings only; a relist moves the same food and is not listed again
      Prisma.sql`(l."rootListingId" IS NULL OR l."rootListingId" = l."id")`,
      Prisma.sql`l."collectionStart" >= ${from}`,
      Prisma.sql`l."collectionStart" < ${to}`,
    ];
    const listed = await this.raw<{ k: string; listed: bigint; name: string | null }[]>`
      SELECT ${this.groupKey(group, 'l', scope.timezone)} AS k,
             SUM(l."quantityTotal")::bigint AS listed,
             (array_agg(l."name" ORDER BY l."collectionStart" DESC, l."id" DESC))[1] AS name
      FROM "savers_listings" l
      WHERE ${Prisma.join(listingWhere, ' AND ')}
      GROUP BY 1`;

    const orderWhere = [
      ...this.where('o', scope),
      SOLD,
      Prisma.sql`o."collectionStart" >= ${from}`,
      Prisma.sql`o."collectionStart" < ${to}`,
    ];
    const lineWhere = this.lineFilter('a', scope);
    // Checkout charges exactly Σ price × qty, so an order without refunds sells each line at its value. Refunds are
    // spread over a refunded order's lines in proportion to their value, the rounding remainder on the first line, so
    // an order's lines always add up to exactly gross − refunds (R-RPT-05). Only refunded orders need the windows.
    const cols = Prisma.sql`ln."id" AS line_id, ln."orderId" AS order_id, ln."kind", ln."categoryKey", ln."productId", ln."name", ln."quantity",
               ln."referencePriceMinor"::bigint * ln."quantity" AS retail, so."siteId", so."collectionStart", so."collectionEnd"`;
    const sold = await this.raw<{ k: string; sold: bigint; sales: bigint; retail: bigint; orders: bigint; name: string | null }[]>`
      WITH so AS (
        SELECT o."id", o."siteId", o."grossMinor"::bigint AS gross, o."refundedMinor"::bigint AS refunded,
               o."collectionStart", o."collectionEnd"
        FROM "savers_orders" o
        WHERE ${Prisma.join(orderWhere, ' AND ')}
      ), plain AS (
        SELECT ${cols}, ln."unitPriceMinor"::bigint * ln."quantity" AS share
        FROM "savers_order_lines" ln
        JOIN so ON so."id" = ln."orderId"
        WHERE so.refunded = 0
      ), base AS (
        SELECT ${cols},
               ln."unitPriceMinor"::bigint * ln."quantity" AS value,
               GREATEST(so.gross - so.refunded, 0) AS net_g,
               SUM(ln."unitPriceMinor"::bigint * ln."quantity") OVER (PARTITION BY ln."orderId") AS order_value,
               ROW_NUMBER() OVER (PARTITION BY ln."orderId" ORDER BY ln."id") AS rn
        FROM "savers_order_lines" ln
        JOIN so ON so."id" = ln."orderId"
        WHERE so.refunded > 0
      ), alloc AS (
        SELECT base.*, CASE WHEN order_value > 0 THEN (value * net_g) / order_value ELSE 0 END AS share0
        FROM base
      ), refunded AS (
        SELECT line_id, order_id, "kind", "categoryKey", "productId", "name", "quantity", retail, "siteId", "collectionStart", "collectionEnd",
               share0 + CASE WHEN rn = 1 THEN net_g - SUM(share0) OVER (PARTITION BY order_id) ELSE 0 END AS share
        FROM alloc
      ), a AS (
        SELECT * FROM plain
        UNION ALL
        SELECT * FROM refunded
      )
      SELECT ${this.groupKey(group, 'a', scope.timezone)} AS k,
             SUM(a."quantity")::bigint AS sold,
             SUM(a."share")::bigint AS sales,
             SUM(a."retail")::bigint AS retail,
             ${opts.orders ? Prisma.sql`COUNT(DISTINCT a.order_id)` : Prisma.sql`0`}::bigint AS orders,
             MAX(a."name") AS name
      FROM a
      ${lineWhere.length ? Prisma.sql`WHERE ${Prisma.join(lineWhere, ' AND ')}` : Prisma.empty}
      GROUP BY 1`;

    const rows = new Map<string, CohortRow>();
    const row = (k: string) => {
      let r = rows.get(k);
      if (!r) {
        r = { key: k, listed: 0, sold: 0, salesMinor: 0, retailValueSoldMinor: 0, orders: 0, name: null };
        rows.set(k, r);
      }
      return r;
    };
    for (const l of listed) {
      const r = row(l.k);
      r.listed = n(l.listed);
      r.name = l.name;
    }
    for (const s of sold) {
      const r = row(s.k);
      r.sold = n(s.sold);
      r.salesMinor = n(s.sales);
      r.retailValueSoldMinor = n(s.retail);
      r.orders = n(s.orders);
      r.name ??= s.name;
    }
    return [...rows.values()];
  }

  // ─── R-RPT-07: unique buyers, first-time vs repeat ──────────────────────────

  /**
   * One CTE: each buyer's first qualifying (sold) order in the period, per business; a buyer is a repeat buyer when
   * they had a COLLECTED order at that business before it. Purchasers only: gift recipients and nominees never buy.
   */
  async buyers(
    scope: InsightsScope,
    period: InsightsPeriod = scope.period,
    opts: { acrossBusinesses?: boolean } = {},
  ): Promise<BuyerTotals> {
    if (this.empty(scope)) return { uniqueBuyers: 0, repeatBuyers: 0, orders: 0 };
    const { from, to } = this.bounds(scope, period);
    const where = [
      ...this.where('o', scope),
      SOLD,
      Prisma.sql`o."collectionStart" >= ${from}`,
      Prisma.sql`o."collectionStart" < ${to}`,
      ...this.orderHasMatchingLine(scope),
    ];
    const [r] = await this.raw<{ buyers: bigint; repeat: bigint; orders: bigint }[]>`
      WITH so AS (
        SELECT ${opts.acrossBusinesses ? Prisma.sql`0` : Prisma.sql`o."organisationId"`} AS org, o."purchaserId" AS buyer, o."createdAt"
        FROM "savers_orders" o
        WHERE ${Prisma.join(where, ' AND ')}
      ), b AS (
        SELECT org, buyer, MIN("createdAt") AS first_at, COUNT(*) AS orders
        FROM so
        GROUP BY org, buyer
      )
      SELECT COUNT(*)::bigint AS buyers,
             COALESCE(SUM(orders), 0)::bigint AS orders,
             COUNT(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM "savers_orders" x
               WHERE x."purchaserId" = b.buyer
                 ${opts.acrossBusinesses ? Prisma.empty : Prisma.sql`AND x."organisationId" = b.org`}
                 AND x."status" = 'COLLECTED' AND x."collectedAt" < b.first_at
             ))::bigint AS repeat
      FROM b`;
    return { uniqueBuyers: n(r?.buyers), repeatBuyers: n(r?.repeat), orders: n(r?.orders) };
  }

  // ─── R-RPT-06, R-PAY-06/07: payments ────────────────────────────────────────

  /**
   * Orders whose final outcome is in the period: collected, no-show, or cancelled with a refund. Per order:
   *   g2 = gross − refunds − lost chargebacks (never < 0)
   *   business = the stored business share, else SPEC §8.5 on g2 with the order's fee and commission snapshot
   *   fee = the fee the sale bore (≤ g2; Saveful absorbs the rest, R-PAY-02) + fees charged back for business-caused
   *         refunds (R-PAY-04); commission = g2 − fee borne − business; net = business − charged-back fees.
   * So every row satisfies gross + adjustments − fee − commission = net, and totals are exact sums of rows.
   */
  private paymentsCte(scope: InsightsScope, period: InsightsPeriod): Prisma.Sql {
    const { from, to } = this.bounds(scope, period);
    const where = [
      ...this.where('o', scope),
      // Two index-friendly branches. A collection or no-show happens after collectionStart and at most a day (window
      // ≤ 24 h) plus grace later, so collectionStart is in [from − 7 days, to). A refunded cancellation by its date.
      Prisma.sql`(
        (o."status" IN ('COLLECTED','NO_SHOW')
          AND o."collectionStart" >= ${from} - interval '7 days' AND o."collectionStart" < ${to}
          AND COALESCE(o."collectedAt", o."noShowAt") >= ${from} AND COALESCE(o."collectedAt", o."noShowAt") < ${to})
        OR (o."cancelledAt" >= ${from} AND o."cancelledAt" < ${to}
          AND o."status" IN ('CANCELLED_BY_CONSUMER','CANCELLED_BY_BUSINESS','CANCELLED_BY_ADMIN')
          AND o."refundState" <> 'NONE')
      )`,
      ...this.orderHasMatchingLine(scope),
    ];
    return Prisma.sql`
      WITH pay AS (
        SELECT o."id", o."publicId", o."reference", o."siteId", o."grossMinor"::bigint AS gross,
               o."refundState", o."payoutState", o."donationRecipientName" AS recipient,
               CASE o."status" WHEN 'COLLECTED' THEN o."collectedAt" WHEN 'NO_SHOW' THEN o."noShowAt" ELSE o."cancelledAt" END AS final_at,
               o."refundedMinor"::bigint AS refunded,
               COALESCE(dl.lost, 0)::bigint AS lost,
               COALESCE(bc.charged, 0)::bigint AS charged,
               COALESCE(o."feeMinor", 0)::bigint AS fee0,
               o."businessShareMinor" AS bs, o."donationMinor" AS dm,
               o."commissionBps" AS cbps, o."donationEnabled" AS de, o."donationShareBps" AS dbps
        FROM "savers_orders" o
        -- Disputes and charged-back fees are rare: aggregate them once and join, not a subquery per order.
        LEFT JOIN (SELECT d."orderId", SUM(d."amountMinor") AS lost FROM "disputes" d WHERE d."status" = 'LOST' GROUP BY d."orderId") dl
          ON dl."orderId" = o."id"
        LEFT JOIN (SELECT c."orderId", SUM(c."amountMinor") AS charged FROM "business_charges" c
                   WHERE c."refundId" IS NOT NULL AND c."status" <> 'WAIVED' AND c."orderId" IS NOT NULL GROUP BY c."orderId") bc
          ON bc."orderId" = o."id"
        WHERE ${Prisma.join(where, ' AND ')}
      ), c1 AS (
        SELECT pay.*, GREATEST(gross - refunded - lost, 0) AS g2 FROM pay
      ), c2 AS (
        SELECT c1.*, LEAST(fee0, g2) AS fee_borne,
               COALESCE(bs::bigint, CASE WHEN g2 - fee0 <= 0 THEN 0 ELSE ((g2 - fee0) * (10000 - cbps) + 5000) / 10000 END) AS business
        FROM c1
      ), c3 AS (
        SELECT c2.*, (g2 - fee_borne - business) AS commission
        FROM c2
      ), p AS (
        SELECT c3."id", c3."publicId", c3."reference", c3."siteId", c3.final_at, c3.recipient, c3.cbps,
               c3.gross, c3.fee0, (c3.fee_borne + c3.charged) AS fee, c3.commission,
               (c3.g2 - c3.gross) AS adjustments, (c3.business - c3.charged) AS net,
               COALESCE(c3.dm::bigint, CASE WHEN c3.de AND c3.commission > 0 THEN (c3.commission * c3.dbps + 5000) / 10000 ELSE 0 END) AS donation,
               CASE
                 WHEN c3."refundState" = 'FULL' THEN 'REFUNDED'
                 WHEN c3."payoutState" = 'FAILED' THEN 'FAILED'
                 WHEN c3."refundState" = 'PARTIAL' THEN 'PARTIALLY_REFUNDED'
                 WHEN c3."payoutState" = 'ADJUSTED' OR c3.lost > 0 OR c3.charged > 0 THEN 'ADJUSTED'
                 WHEN c3."payoutState" = 'PAID' THEN 'PAID'
                 ELSE 'PROCESSING'
               END AS status
        FROM c3
      )`;
  }

  async paymentTotals(scope: InsightsScope, period: InsightsPeriod = scope.period): Promise<PaymentTotals> {
    const zero: PaymentTotals = {
      grossMinor: 0,
      feesMinor: 0,
      commissionMinor: 0,
      refundsMinor: 0,
      netMinor: 0,
      donatedBySavefulMinor: 0,
      donationRecipientName: null,
      savefulNetMinor: 0,
      orders: 0,
    };
    this.assertCurrency(scope);
    if (this.empty(scope)) return zero;
    const [r] = await this.raw<
      { gross: bigint; fee: bigint; commission: bigint; refunds: bigint; net: bigint; donation: bigint; saveful: bigint; orders: bigint; recipient: string | null }[]
    >`
      ${this.paymentsCte(scope, period)}
      SELECT COALESCE(SUM(gross), 0)::bigint AS gross, COALESCE(SUM(fee), 0)::bigint AS fee,
             COALESCE(SUM(commission), 0)::bigint AS commission, COALESCE(SUM(-adjustments), 0)::bigint AS refunds,
             COALESCE(SUM(net), 0)::bigint AS net, COALESCE(SUM(donation), 0)::bigint AS donation,
             COALESCE(SUM(gross + adjustments - fee0 - net - donation), 0)::bigint AS saveful,
             COUNT(*)::bigint AS orders,
             (array_agg(recipient ORDER BY final_at DESC, "id" DESC) FILTER (WHERE recipient IS NOT NULL AND donation > 0))[1] AS recipient
      FROM p`;
    if (!r) return zero;
    return {
      grossMinor: n(r.gross),
      feesMinor: n(r.fee),
      commissionMinor: n(r.commission),
      refundsMinor: n(r.refunds),
      netMinor: n(r.net),
      donatedBySavefulMinor: n(r.donation),
      donationRecipientName: r.recipient,
      savefulNetMinor: n(r.saveful),
      orders: n(r.orders),
    };
  }

  async paymentRows(
    scope: InsightsScope,
    opts: { status?: SaversPaymentStatus; skip: number; take: number },
  ): Promise<{ rows: PaymentRow[]; total: number }> {
    this.assertCurrency(scope);
    if (this.empty(scope)) return { rows: [], total: 0 };
    const filter = opts.status ? Prisma.sql`WHERE p.status = ${opts.status}` : Prisma.empty;
    const rows = await this.raw<
      {
        id: number;
        publicId: string;
        reference: string;
        siteName: string | null;
        siteTimezone: string | null;
        cbps: number;
        final_at: Date;
        gross: bigint;
        fee: bigint;
        commission: bigint;
        adjustments: bigint;
        net: bigint;
        donation: bigint;
        status: SaversPaymentStatus;
        payoutRef: string | null;
        total: bigint;
      }[]
    >`
      ${this.paymentsCte(scope, scope.period)}
      SELECT p."id", p."publicId", p."reference", COALESCE(s."name", s."organisationName") AS "siteName", s."timezone" AS "siteTimezone", p.cbps, p.final_at,
             p.gross, p.fee, p.commission, p.adjustments, p.net, p.donation, p.status,
             (SELECT COALESCE(po."providerPayoutId", po."providerTransferId") FROM "payouts" po
              WHERE po."orderId" = p."id" AND po."kind" = 'PAYOUT') AS "payoutRef",
             COUNT(*) OVER () AS total
      FROM p
      JOIN "sites" s ON s."id" = p."siteId"
      ${filter}
      ORDER BY p.final_at DESC, p."id" DESC
      LIMIT ${opts.take} OFFSET ${opts.skip}`;
    let count: { total: bigint } | undefined = rows[0] ? { total: rows[0].total } : undefined;
    if (!rows.length && opts.skip > 0) {
      // Past the last page: the window count is not there, so count once.
      [count] = await this.raw<{ total: bigint }[]>`
        ${this.paymentsCte(scope, scope.period)}
        SELECT COUNT(*)::bigint AS total FROM p ${filter}`;
    }
    return {
      total: n(count?.total),
      rows: rows.map((r) => ({
        id: r.id,
        orderId: r.publicId,
        reference: r.reference,
        siteName: r.siteName ?? '',
        siteTimezone: r.siteTimezone,
        date: r.final_at,
        grossMinor: n(r.gross),
        feeMinor: n(r.fee),
        commissionMinor: n(r.commission),
        commissionBps: r.cbps,
        adjustmentsMinor: n(r.adjustments),
        netMinor: n(r.net),
        donationMinor: n(r.donation),
        status: r.status,
        payoutRef: r.payoutRef,
      })),
    };
  }

  // ─── R-RPT-08 / R-CON-03: outcomes and donations ─────────────────────────────

  private outcomeWhere(scope: InsightsScope, period: InsightsPeriod): Prisma.Sql[] {
    const { from, to } = this.bounds(scope, period);
    const c: Prisma.Sql[] = [
      Prisma.sql`f."module" = 'SAVERS'::"ModuleKey"`,
      Prisma.sql`f."occurredAt" >= ${from}`,
      Prisma.sql`f."occurredAt" < ${to}`,
    ];
    if (scope.organisationId !== null) c.push(Prisma.sql`f."organisationId" = ${scope.organisationId}`);
    if (scope.siteIds !== null) c.push(Prisma.sql`f."siteId" IN (${Prisma.join(scope.siteIds)})`);
    if (scope.marketCodes !== null) {
      c.push(Prisma.sql`f."siteId" IN (SELECT s."id" FROM "sites" s WHERE s."marketCode" IN (${Prisma.join(scope.marketCodes)}))`);
    }
    // Outcomes attach to the root listing (R-MFC-02), whose snapshot says where the food was listed.
    if (scope.groupId !== undefined) c.push(Prisma.sql`l."snapshotGroupId" = ${scope.groupId}`);
    if (scope.clusterId !== undefined) c.push(Prisma.sql`l."snapshotClusterId" = ${scope.clusterId}`);
    if (scope.territoryId !== undefined) c.push(Prisma.sql`l."snapshotTerritoryId" = ${scope.territoryId}`);
    c.push(...this.lineFilter('l', scope));
    return c;
  }

  /** kg and units per pathway (D01 "food by outcome", PB1; food saved = SOLD_TO_CONSUMER kg, no-shows excluded). */
  async outcomes(
    scope: InsightsScope,
    period: InsightsPeriod = scope.period,
  ): Promise<Map<OutcomePathway, { units: number; kg: number; measuredKg: number }>> {
    const out = new Map<OutcomePathway, { units: number; kg: number; measuredKg: number }>();
    if (this.empty(scope)) return out;
    const rows = await this.raw<{ pathway: OutcomePathway; units: bigint; kg: Prisma.Decimal | null; measured: Prisma.Decimal | null }[]>`
      SELECT f."pathway", SUM(f."units")::bigint AS units, SUM(f."weightKg") AS kg,
             SUM(CASE WHEN f."weightBasis" = 'MEASURED' THEN f."weightKg" ELSE 0 END) AS measured
      FROM "food_outcomes" f
      LEFT JOIN "savers_listings" l ON l."id" = f."rootListingId"
      WHERE ${Prisma.join(this.outcomeWhere(scope, period), ' AND ')}
      GROUP BY f."pathway"`;
    for (const r of rows) out.set(r.pathway, { units: n(r.units), kg: n(r.kg), measuredKg: n(r.measured) });
    return out;
  }

  /** Food sold through Sell More (D01 "Sold to businesses"). Its category, group and sites are on the order. */
  async soldToBusinessesKg(scope: InsightsScope, period: InsightsPeriod = scope.period): Promise<number> {
    if (this.empty(scope)) return 0;
    const { from, to } = this.bounds(scope, period);
    const c: Prisma.Sql[] = [Prisma.sql`f."module" = 'SELL_MORE'::"ModuleKey"`, Prisma.sql`f."pathway" = 'SOLD_TO_BUSINESS'::"OutcomePathway"`, Prisma.sql`f."occurredAt" >= ${from}`, Prisma.sql`f."occurredAt" < ${to}`];
    if (scope.organisationId !== null) c.push(Prisma.sql`f."organisationId" = ${scope.organisationId}`);
    if (scope.siteIds !== null) c.push(Prisma.sql`f."siteId" IN (${Prisma.join(scope.siteIds)})`);
    if (scope.groupId !== undefined) c.push(Prisma.sql`o."snapshotGroupId" = ${scope.groupId}`);
    if (scope.clusterId !== undefined) c.push(Prisma.sql`o."snapshotClusterId" = ${scope.clusterId}`);
    if (scope.territoryId !== undefined) c.push(Prisma.sql`o."snapshotTerritoryId" = ${scope.territoryId}`);
    if (scope.categoryKey) c.push(Prisma.sql`o."categoryKey" = ${scope.categoryKey}`);
    const [r] = await this.raw<{ kg: Prisma.Decimal | null }[]>`
      SELECT SUM(f."weightKg") AS kg FROM "food_outcomes" f
      LEFT JOIN "sell_more_orders" o ON o."publicId" = f."sourceId"
      WHERE ${Prisma.join(c, ' AND ')}`;
    return n(r?.kg);
  }

  async donationTotals(scope: InsightsScope, period: InsightsPeriod = scope.period): Promise<{ totalKg: number; completedCount: number }> {
    if (this.empty(scope)) return { totalKg: 0, completedCount: 0 };
    const [r] = await this.raw<{ kg: Prisma.Decimal | null; count: bigint }[]>`
      SELECT SUM(f."weightKg") AS kg, COUNT(*)::bigint AS count
      FROM "food_outcomes" f
      LEFT JOIN "savers_listings" l ON l."id" = f."rootListingId"
      WHERE ${Prisma.join(this.outcomeWhere(scope, period), ' AND ')} AND f."pathway" = 'DONATED'::"OutcomePathway"`;
    return { totalKg: n(r?.kg), completedCount: n(r?.count) };
  }

  async donationRows(scope: InsightsScope, opts: { skip: number; take: number }): Promise<DonationRow[]> {
    if (this.empty(scope)) return [];
    const rows = await this.raw<
      { recipient: string | null; category: string | null; units: number; kg: Prisma.Decimal | null; at: Date }[]
    >`
      SELECT r."name" AS recipient, l."categoryKey" AS category, f."units", f."weightKg" AS kg, f."occurredAt" AS at
      FROM "food_outcomes" f
      LEFT JOIN "savers_listings" l ON l."id" = f."rootListingId"
      LEFT JOIN "organisations" r ON r."id" = f."recipientOrganisationId"
      WHERE ${Prisma.join(this.outcomeWhere(scope, scope.period), ' AND ')} AND f."pathway" = 'DONATED'::"OutcomePathway"
      ORDER BY f."occurredAt" DESC, f."id" DESC
      LIMIT ${opts.take} OFFSET ${opts.skip}`;
    return rows.map((r) => ({
      recipientName: r.recipient ?? 'Saveful Connect charity',
      foodType: r.category ?? 'OTHER',
      units: r.units,
      weightKg: r.kg === null ? null : Number(r.kg),
      collectedAt: r.at,
    }));
  }

  // ─── S13 platform analytics (CONTRACT §D) ──────────────────────────────────

  /** Orders whose final outcome is in the period, by outcome (counts; every currency when scope.currency is null). */
  async outcomeCounts(scope: InsightsScope, period: InsightsPeriod = scope.period): Promise<OutcomeCounts> {
    const zero: OutcomeCounts = { collected: 0, noShow: 0, cancelled: 0, refunded: 0, gift: 0, nominee: 0, total: 0 };
    if (this.empty(scope)) return zero;
    const { from, to } = this.bounds(scope, period);
    const where = [
      ...this.where('o', scope),
      Prisma.sql`(
        (o."status" IN ('COLLECTED','NO_SHOW')
          AND o."collectionStart" >= ${from} - interval '7 days' AND o."collectionStart" < ${to}
          AND COALESCE(o."collectedAt", o."noShowAt") >= ${from} AND COALESCE(o."collectedAt", o."noShowAt") < ${to})
        OR (o."cancelledAt" >= ${from} AND o."cancelledAt" < ${to}
          AND o."status" IN ('CANCELLED_BY_CONSUMER','CANCELLED_BY_BUSINESS','CANCELLED_BY_ADMIN'))
      )`,
      ...this.orderHasMatchingLine(scope),
    ];
    const [r] = await this.raw<Record<keyof OutcomeCounts, bigint>[]>`
      SELECT COUNT(*) FILTER (WHERE o."status" = 'COLLECTED')::bigint AS collected,
             COUNT(*) FILTER (WHERE o."status" = 'NO_SHOW')::bigint AS "noShow",
             COUNT(*) FILTER (WHERE o."status" IN ('CANCELLED_BY_CONSUMER','CANCELLED_BY_BUSINESS','CANCELLED_BY_ADMIN'))::bigint AS cancelled,
             COUNT(*) FILTER (WHERE o."refundState" <> 'NONE')::bigint AS refunded,
             COUNT(*) FILTER (WHERE o."fulfilmentType" = 'GIFT')::bigint AS gift,
             COUNT(*) FILTER (WHERE o."fulfilmentType" = 'NOMINATED_COLLECTOR')::bigint AS nominee,
             COUNT(*)::bigint AS total
      FROM "savers_orders" o
      WHERE ${Prisma.join(where, ' AND ')}`;
    if (!r) return zero;
    return {
      collected: n(r.collected),
      noShow: n(r.noShow),
      cancelled: n(r.cancelled),
      refunded: n(r.refunded),
      gift: n(r.gift),
      nominee: n(r.nominee),
      total: n(r.total),
    };
  }

  private listingCohortWhere(scope: InsightsScope, period: InsightsPeriod): Prisma.Sql[] {
    const { from, to } = this.bounds(scope, period);
    return [
      ...this.where('l', scope),
      ...this.lineFilter('l', scope),
      Prisma.sql`l."publishedAt" IS NOT NULL`,
      Prisma.sql`(l."rootListingId" IS NULL OR l."rootListingId" = l."id")`,
      Prisma.sql`l."collectionStart" >= ${from}`,
      Prisma.sql`l."collectionStart" < ${to}`,
    ];
  }

  /** Businesses and sites with at least one listing in the cohort, listings and units listed (R-RPT-01 cohort). */
  async listingActivity(scope: InsightsScope, period: InsightsPeriod = scope.period): Promise<ListingActivity> {
    if (this.empty(scope)) return { businesses: 0, sites: 0, listings: 0, unitsListed: 0 };
    const [r] = await this.raw<{ businesses: bigint; sites: bigint; listings: bigint; units: bigint | null }[]>`
      SELECT COUNT(DISTINCT l."organisationId")::bigint AS businesses, COUNT(DISTINCT l."siteId")::bigint AS sites,
             COUNT(*)::bigint AS listings, SUM(l."quantityTotal")::bigint AS units
      FROM "savers_listings" l
      WHERE ${Prisma.join(this.listingCohortWhere(scope, period), ' AND ')}`;
    return { businesses: n(r?.businesses), sites: n(r?.sites), listings: n(r?.listings), unitsListed: n(r?.units) };
  }

  /** Businesses active (listing) in both periods, in `period` only, and which of them also donate / tried MFC. */
  async businessActivity(
    scope: InsightsScope,
    period: InsightsPeriod,
    previous: InsightsPeriod,
  ): Promise<{ active: number; activeBefore: number; retained: number; alsoDonating: number; trialledMfc: number }> {
    if (this.empty(scope)) return { active: 0, activeBefore: 0, retained: 0, alsoDonating: 0, trialledMfc: 0 };
    const { from, to } = this.bounds(scope, period);
    const [r] = await this.raw<{ active: bigint; before: bigint; retained: bigint; donating: bigint; mfc: bigint }[]>`
      WITH now_ AS (
        SELECT DISTINCT l."organisationId" AS org FROM "savers_listings" l
        WHERE ${Prisma.join(this.listingCohortWhere(scope, period), ' AND ')}
      ), before_ AS (
        SELECT DISTINCT l."organisationId" AS org FROM "savers_listings" l
        WHERE ${Prisma.join(this.listingCohortWhere(scope, previous), ' AND ')}
      )
      SELECT (SELECT COUNT(*) FROM now_)::bigint AS active,
             (SELECT COUNT(*) FROM before_)::bigint AS before,
             (SELECT COUNT(*) FROM now_ JOIN before_ USING (org))::bigint AS retained,
             (SELECT COUNT(*) FROM now_ WHERE EXISTS (
                SELECT 1 FROM "food_listings" fl WHERE fl."organisationId" = now_.org
                  AND fl."createdAt" >= ${from} AND fl."createdAt" < ${to}))::bigint AS donating,
             (SELECT COUNT(*) FROM now_ WHERE EXISTS (
                SELECT 1 FROM "food_records" fr WHERE fr."organisationId" = now_.org AND fr."recordedAt" < ${to}))::bigint AS mfc`;
    return {
      active: n(r?.active),
      activeBefore: n(r?.before),
      retained: n(r?.retained),
      alsoDonating: n(r?.donating),
      trialledMfc: n(r?.mfc),
    };
  }

  /**
   * Purchasers with a sold order in the period (R-RPT-12 joins): `consumerRef`, sold orders in the period, and the
   * first Savers order they ever paid for. Anonymised consumers are left out. Ordered by consumerRef (stable pages).
   */
  async purchasers(scope: InsightsScope, opts: { skip: number; take: number }): Promise<{ rows: PurchaserRow[]; total: number }> {
    if (this.empty(scope)) return { rows: [], total: 0 };
    const { from, to } = this.bounds(scope, scope.period);
    const where = [
      ...this.where('o', scope),
      SOLD,
      Prisma.sql`o."collectionStart" >= ${from}`,
      Prisma.sql`o."collectionStart" < ${to}`,
      ...this.orderHasMatchingLine(scope),
    ];
    const rows = await this.raw<{ ref: string; orders: bigint; first: Date; total: bigint }[]>`
      WITH b AS (
        SELECT o."purchaserId" AS buyer, COUNT(*) AS orders
        FROM "savers_orders" o
        WHERE ${Prisma.join(where, ' AND ')}
        GROUP BY o."purchaserId"
      )
      SELECT c."consumerRef" AS ref, b.orders::bigint AS orders,
             (SELECT MIN(x."createdAt") FROM "savers_orders" x
              WHERE x."purchaserId" = b.buyer
                AND x."status" IN ('PAID','AWAITING_COLLECTION','COLLECTED','NO_SHOW','CANCELLED_BY_CONSUMER','CANCELLED_BY_BUSINESS','CANCELLED_BY_ADMIN')) AS first,
             COUNT(*) OVER () AS total
      FROM b
      JOIN "consumers" c ON c."id" = b.buyer AND c."anonymisedAt" IS NULL
      ORDER BY c."consumerRef"
      LIMIT ${opts.take} OFFSET ${opts.skip}`;
    let total = rows[0] ? n(rows[0].total) : 0;
    if (!rows.length && opts.skip > 0) {
      const [c] = await this.raw<{ total: bigint }[]>`
        SELECT COUNT(DISTINCT o."purchaserId")::bigint AS total
        FROM "savers_orders" o
        JOIN "consumers" c ON c."id" = o."purchaserId" AND c."anonymisedAt" IS NULL
        WHERE ${Prisma.join(where, ' AND ')}`;
      total = n(c?.total);
    }
    return { rows: rows.map((r) => ({ consumerRef: r.ref, orders: n(r.orders), firstOrderAt: r.first })), total };
  }

  // ─── PB1 portal D-tabs (additive: the methods above are unchanged) ─────────

  /**
   * D03 per-site figures, each with the same definition as the totals: net earnings from the payments CTE (final
   * outcome in the period), collection rate over collected + no-show orders whose outcome is in the period, food
   * saved (SOLD_TO_CONSUMER kg) and donated kg from the outcome ledger.
   */
  async siteFigures(scope: InsightsScope, period: InsightsPeriod = scope.period): Promise<Map<number, SiteFigures>> {
    const out = new Map<number, SiteFigures>();
    if (this.empty(scope)) return out;
    this.assertCurrency(scope);
    const row = (siteId: number) => {
      let r = out.get(siteId);
      if (!r) {
        r = { netMinor: 0, collected: 0, noShow: 0, foodSavedKg: 0, donatedKg: 0 };
        out.set(siteId, r);
      }
      return r;
    };
    const net = await this.raw<{ siteId: number; net: bigint }[]>`
      ${this.paymentsCte(scope, period)}
      SELECT p."siteId", COALESCE(SUM(p.net), 0)::bigint AS net FROM p GROUP BY p."siteId"`;
    for (const r of net) row(r.siteId).netMinor = n(r.net);

    const { from, to } = this.bounds(scope, period);
    const collectionWhere = [
      ...this.where('o', scope),
      Prisma.sql`o."status" IN ('COLLECTED','NO_SHOW')`,
      Prisma.sql`o."collectionStart" >= ${from} - interval '7 days' AND o."collectionStart" < ${to}`,
      Prisma.sql`COALESCE(o."collectedAt", o."noShowAt") >= ${from} AND COALESCE(o."collectedAt", o."noShowAt") < ${to}`,
      ...this.orderHasMatchingLine(scope),
    ];
    const collection = await this.raw<{ siteId: number; collected: bigint; noShow: bigint }[]>`
      SELECT o."siteId",
             COUNT(*) FILTER (WHERE o."status" = 'COLLECTED')::bigint AS collected,
             COUNT(*) FILTER (WHERE o."status" = 'NO_SHOW')::bigint AS "noShow"
      FROM "savers_orders" o
      WHERE ${Prisma.join(collectionWhere, ' AND ')}
      GROUP BY o."siteId"`;
    for (const r of collection) {
      row(r.siteId).collected = n(r.collected);
      row(r.siteId).noShow = n(r.noShow);
    }

    const food = await this.raw<{ siteId: number; saved: Prisma.Decimal | null; donated: Prisma.Decimal | null }[]>`
      SELECT f."siteId",
             SUM(f."weightKg") FILTER (WHERE f."pathway" = 'SOLD_TO_CONSUMER'::"OutcomePathway") AS saved,
             SUM(f."weightKg") FILTER (WHERE f."pathway" = 'DONATED'::"OutcomePathway") AS donated
      FROM "food_outcomes" f
      LEFT JOIN "savers_listings" l ON l."id" = f."rootListingId"
      WHERE ${Prisma.join(this.outcomeWhere(scope, period), ' AND ')}
        AND f."pathway" IN ('SOLD_TO_CONSUMER'::"OutcomePathway", 'DONATED'::"OutcomePathway")
      GROUP BY f."siteId"`;
    for (const r of food) {
      row(r.siteId).foodSavedKg = n(r.saved);
      row(r.siteId).donatedKg = n(r.donated);
    }
    return out;
  }

  /**
   * D01 "needs attention", as of `now` (instants, so every site's own timezone is respected): orders in their
   * collection window and not collected yet; LIVE listings with stock whose window closes within ENDING_SOON_MS;
   * ENDED listings (last LEFTOVER_LOOKBACK_MS) with units left that were not moved on (B16); orders whose payout
   * failed; customer issues waiting for the business (OPEN or AWAITING_BUSINESS). Counts only, every currency.
   */
  async needsAttention(scope: InsightsScope, now: Date): Promise<NeedsAttention> {
    const zero: NeedsAttention = { awaitingCollectionNow: 0, listingsEndingWithStock: 0, leftoverNotDonated: 0, failedPayouts: 0, issuesToReply: 0 };
    if (this.empty(scope)) return zero;
    const o = [...this.where('o', scope, false), ...this.orderHasMatchingLine(scope)];
    const l = [...this.where('l', scope, false), ...this.lineFilter('l', scope)];
    const left = Prisma.sql`(l."quantityTotal" - l."quantitySold" - l."quantityReserved" - l."quantityWithdrawn") > 0`;
    const and = (c: Prisma.Sql[]) => (c.length ? Prisma.sql`AND ${Prisma.join(c, ' AND ')}` : Prisma.empty);
    const soon = new Date(now.getTime() + ENDING_SOON_MS);
    const since = new Date(now.getTime() - LEFTOVER_LOOKBACK_MS);
    const [r] = await this.raw<Record<keyof NeedsAttention, bigint>[]>`
      SELECT
        (SELECT COUNT(*) FROM "savers_orders" o
          WHERE o."status" IN ('PAID','AWAITING_COLLECTION') AND o."collectionEnd" > ${now} AND o."collectionStart" <= ${now} ${and(o)}
        )::bigint AS "awaitingCollectionNow",
        (SELECT COUNT(*) FROM "savers_listings" l
          WHERE l."status" = 'LIVE' AND l."collectionEnd" > ${now} AND l."collectionEnd" <= ${soon} AND ${left} ${and(l)}
        )::bigint AS "listingsEndingWithStock",
        (SELECT COUNT(*) FROM "savers_listings" l
          WHERE l."status" = 'ENDED' AND l."collectionEnd" > ${since} AND l."collectionEnd" <= ${now} AND ${left} ${and(l)}
        )::bigint AS "leftoverNotDonated",
        (SELECT COUNT(*) FROM "savers_orders" o WHERE o."payoutState" = 'FAILED' ${and(o)})::bigint AS "failedPayouts",
        (SELECT COUNT(*) FROM "support_issues" i JOIN "savers_orders" o ON o."id" = i."orderId"
          WHERE i."status" IN ('OPEN','AWAITING_BUSINESS') ${and(o)}
        )::bigint AS "issuesToReply"`;
    if (!r) return zero;
    return {
      awaitingCollectionNow: n(r.awaitingCollectionNow),
      listingsEndingWithStock: n(r.listingsEndingWithStock),
      leftoverNotDonated: n(r.leftoverNotDonated),
      failedPayouts: n(r.failedPayouts),
      issuesToReply: n(r.issuesToReply),
    };
  }

  /**
   * Listings export: root listings of the cohort (R-RPT-01), newest window first, at most `limit`. `sold` is the
   * listing's own sold counter (units on PAID-or-later orders, refunds and cancellations put back).
   */
  async listingRows(scope: InsightsScope, limit: number): Promise<ListingExportRow[]> {
    if (this.empty(scope)) return [];
    const rows = await this.raw<
      {
        publicId: string;
        siteName: string | null;
        name: string;
        kind: string;
        categoryKey: string;
        status: string;
        collectionStart: Date;
        collectionEnd: Date;
        saverPriceMinor: number;
        referencePriceMinor: number;
        quantityTotal: number;
        quantitySold: number;
        quantityWithdrawn: number;
      }[]
    >`
      SELECT l."publicId", COALESCE(s."name", s."organisationName") AS "siteName", l."name", l."kind"::text AS kind,
             l."categoryKey", l."status"::text AS status, l."collectionStart", l."collectionEnd",
             l."saverPriceMinor", l."referencePriceMinor", l."quantityTotal", l."quantitySold", l."quantityWithdrawn"
      FROM "savers_listings" l
      JOIN "sites" s ON s."id" = l."siteId"
      WHERE ${Prisma.join(this.listingCohortWhere(scope, scope.period), ' AND ')}
      ORDER BY l."collectionStart" DESC, l."id" DESC
      LIMIT ${limit}`;
    return rows.map((r) => ({
      listingId: r.publicId,
      siteName: r.siteName ?? '',
      name: r.name,
      kind: r.kind,
      categoryKey: r.categoryKey,
      status: r.status,
      collectionStart: r.collectionStart,
      collectionEnd: r.collectionEnd,
      saverPriceMinor: r.saverPriceMinor,
      referencePriceMinor: r.referencePriceMinor,
      listed: r.quantityTotal,
      sold: r.quantitySold,
      withdrawn: r.quantityWithdrawn,
    }));
  }
}
