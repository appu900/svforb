import { Injectable } from '@nestjs/common';
import { OutcomePathway, Prisma, SellMoreOrderStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { MFC_RECORDED_PATHWAYS } from '../../savers/insights/portal/portal-insights.service';
import { LEFTOVER_OUTCOME } from '../leftovers/leftovers.service';
import { NOT_FOR_EATING, SalesScope, addDays, categoryWhere } from './report-scope';

const n = (v: bigint | number | Prisma.Decimal | null | undefined): number => (v === null || v === undefined ? 0 : Number(v));
const kg = (v: Prisma.Decimal | null | undefined): number => Number(n(v).toFixed(3));
const and = (c: Prisma.Sql[]): Prisma.Sql => Prisma.join(c, ' AND ');

export interface SalesTotals {
  salesMinor: number;
  commissionMinor: number;
  orders: number;
  partDeliveries: number;
  foodKg: number;
  unknownWeightUnits: number;
  savedMinor: number;
}
export interface BuyerRow {
  buyerId: number;
  orders: number;
  salesMinor: number;
  foodKg: number;
  repeat: boolean;
  lastOrderAt: Date;
}
export interface SellerRow {
  sellerId: number;
  orders: number;
  salesMinor: number;
  commissionMinor: number;
  foodKg: number;
}
export type OutcomeKey = 'BUSINESSES' | 'SAVERS' | 'CONNECT' | 'RECORDED';
export const OUTCOME_KEYS: readonly OutcomeKey[] = ['BUSINESSES', 'SAVERS', 'CONNECT', 'RECORDED'];
export interface FoodRow {
  key: OutcomeKey;
  at: Date;
  title: string;
  batchNumber: string;
  units: number;
  kg: Prisma.Decimal | null;
  /** The buyer, or the charity that collected it */
  organisation: string | null;
}

/** "Not for eating" stock is only that, whatever food it is. */
const CATEGORY = Prisma.sql`CASE WHEN l."foodUse" = 'NOT_HUMAN' THEN ${NOT_FOR_EATING} ELSE l."categoryKey" END`;

/**
 * R-SM-RPT-07: the only code that adds up Sell More sales. M01, M14, D08, D11 and every CSV read it, so their figures
 * can't differ. A sale is an order the buyer accepted, in part or in full, on the day it was completed (R-SM-RPT-01).
 */
@Injectable()
export class SellMoreReportsQuery {
  constructor(private readonly prisma: PrismaService) {}

  // ─── Sales ───────────────────────────────────────────────────────────────

  private completed(s: SalesScope): Prisma.Sql {
    const c = [Prisma.sql`o."status" = 'COMPLETED'`, Prisma.sql`o."completedAt" >= ${s.from}`, Prisma.sql`o."completedAt" < ${s.to}`];
    if (s.sellerId !== undefined) c.push(Prisma.sql`o."sellerOrganisationId" = ${s.sellerId}`);
    if (s.buyerId !== undefined) c.push(Prisma.sql`o."buyerOrganisationId" = ${s.buyerId}`);
    if (s.siteIds !== null) c.push(s.siteIds.length ? Prisma.sql`${s.sellerId === undefined ? Prisma.sql`o."buyerSiteId"` : Prisma.sql`o."sellerSiteId"`} IN (${Prisma.join(s.siteIds)})` : Prisma.sql`FALSE`);
    if (s.groupId !== undefined) c.push(Prisma.sql`o."snapshotGroupId" = ${s.groupId}`);
    if (s.clusterId !== undefined) c.push(Prisma.sql`o."snapshotClusterId" = ${s.clusterId}`);
    if (s.territoryId !== undefined) c.push(Prisma.sql`o."snapshotTerritoryId" = ${s.territoryId}`);
    if (s.category) c.push(Prisma.sql`${CATEGORY} = ${s.category}`);
    if (s.marketCode) c.push(Prisma.sql`l."marketCode" = ${s.marketCode}`);
    if (s.businessType) c.push(Prisma.sql`o."sellerOrganisationId" IN (SELECT p."organisationId" FROM "sell_more_profiles" p WHERE p."businessType"::text = ${s.businessType})`);
    return Prisma.sql`"sell_more_orders" o JOIN "sell_more_listings" l ON l."id" = o."listingId" WHERE ${and(c)}`;
  }

  async totals(s: SalesScope): Promise<SalesTotals> {
    const [r] = await this.prisma.$queryRaw<{ sales: bigint | null; commission: bigint | null; orders: bigint; part: bigint; kg: Prisma.Decimal | null; unknown: bigint | null; saved: Prisma.Decimal | null }[]>`
      SELECT SUM(o."acceptedMinor") AS sales, SUM(o."commissionMinor") AS commission, COUNT(*) AS orders,
             COUNT(*) FILTER (WHERE o."notAcceptedUnits" > 0) AS part,
             SUM(o."acceptedUnits" * o."netWeightKg") AS kg,
             SUM(o."acceptedUnits") FILTER (WHERE o."netWeightKg" IS NULL) AS unknown,
             SUM(ROUND((o."comparisonGoodsMinor" - o."goodsMinor")::numeric * o."acceptedUnits" / o."units")) AS saved
      FROM ${this.completed(s)}`;
    return { salesMinor: n(r?.sales), commissionMinor: n(r?.commission), orders: n(r?.orders), partDeliveries: n(r?.part), foodKg: kg(r?.kg), unknownWeightUnits: n(r?.unknown), savedMinor: n(r?.saved) };
  }

  /** Every week (from Monday) that the period touches, also those without a sale. */
  async weeks(s: SalesScope & { period: { from: string; to: string } }): Promise<{ from: string; salesMinor: number }[]> {
    const rows = await this.prisma.$queryRaw<{ week: string; sales: bigint | null }[]>`
      SELECT to_char(date_trunc('week', o."completedAt" AT TIME ZONE ${s.timezone}), 'YYYY-MM-DD') AS week, SUM(o."acceptedMinor") AS sales
      FROM ${this.completed(s)}
      GROUP BY 1`;
    const byWeek = new Map(rows.map((r) => [r.week, n(r.sales)]));
    const weekday = new Date(`${s.period.from}T00:00:00Z`).getUTCDay();
    const out: { from: string; salesMinor: number }[] = [];
    for (let day = addDays(s.period.from, -((weekday + 6) % 7)); day <= s.period.to; day = addDays(day, 7)) out.push({ from: day, salesMinor: byWeek.get(day) ?? 0 });
    return out;
  }

  async categories(s: SalesScope): Promise<{ key: string; salesMinor: number }[]> {
    const rows = await this.prisma.$queryRaw<{ key: string; sales: bigint | null }[]>`
      SELECT ${CATEGORY} AS key, SUM(o."acceptedMinor") AS sales FROM ${this.completed(s)} GROUP BY 1`;
    return rows.map((r) => ({ key: r.key, salesMinor: n(r.sales) })).filter((r) => r.salesMinor > 0).sort((a, b) => b.salesMinor - a.salesMinor || a.key.localeCompare(b.key));
  }

  /** One row per seller and buyer in the period; `repeat` = this seller completed an earlier order for them (R-SM-RPT-04). */
  private pairs(s: SalesScope): Prisma.Sql {
    return Prisma.sql`
      SELECT p.*, (p.orders > 1 OR EXISTS (
        SELECT 1 FROM "sell_more_orders" e
        WHERE e."sellerOrganisationId" = p.seller AND e."buyerOrganisationId" = p.buyer AND e."status" = 'COMPLETED' AND e."completedAt" < p.first
      )) AS repeat
      FROM (
        SELECT o."sellerOrganisationId" AS seller, o."buyerOrganisationId" AS buyer, COUNT(*) AS orders, SUM(o."acceptedMinor") AS sales,
               SUM(o."acceptedUnits" * o."netWeightKg") AS kg, MIN(o."completedAt") AS first, MAX(o."completedAt") AS last
        FROM ${this.completed(s)}
        GROUP BY 1, 2
      ) p`;
  }

  async buyers(s: SalesScope): Promise<{ buyers: number; repeat: number }> {
    const [r] = await this.prisma.$queryRaw<{ buyers: bigint; repeat: bigint }[]>`
      SELECT COUNT(DISTINCT x.buyer) AS buyers, COUNT(DISTINCT x.buyer) FILTER (WHERE x.repeat) AS repeat FROM (${this.pairs(s)}) x`;
    return { buyers: n(r?.buyers), repeat: n(r?.repeat) };
  }

  /** For one seller, so a pair is a buyer. */
  async buyerRows(s: SalesScope & { sellerId: number }, page: { skip: number; take: number }): Promise<BuyerRow[]> {
    const rows = await this.prisma.$queryRaw<{ buyer: number; orders: bigint; sales: bigint | null; kg: Prisma.Decimal | null; repeat: boolean; last: Date }[]>`
      SELECT * FROM (${this.pairs(s)}) x ORDER BY x.sales DESC, x.buyer LIMIT ${page.take} OFFSET ${page.skip}`;
    return rows.map((r) => ({ buyerId: r.buyer, orders: n(r.orders), salesMinor: n(r.sales), foodKg: kg(r.kg), repeat: r.repeat, lastOrderAt: r.last }));
  }

  async sellerRows(s: SalesScope, take: number): Promise<SellerRow[]> {
    const rows = await this.prisma.$queryRaw<{ seller: number; orders: bigint; sales: bigint | null; commission: bigint | null; kg: Prisma.Decimal | null }[]>`
      SELECT o."sellerOrganisationId" AS seller, COUNT(*) AS orders, SUM(o."acceptedMinor") AS sales, SUM(o."commissionMinor") AS commission,
             SUM(o."acceptedUnits" * o."netWeightKg") AS kg
      FROM ${this.completed(s)}
      GROUP BY 1 ORDER BY sales DESC, seller LIMIT ${take}`;
    return rows.map((r) => ({ sellerId: r.seller, orders: n(r.orders), salesMinor: n(r.sales), commissionMinor: n(r.commission), foodKg: kg(r.kg) }));
  }

  async listingSales(s: SalesScope, listingIds: number[]): Promise<Map<number, { orders: number; salesMinor: number }>> {
    if (!listingIds.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ id: number; orders: bigint; sales: bigint | null }[]>`
      SELECT o."listingId" AS id, COUNT(*) AS orders, SUM(o."acceptedMinor") AS sales
      FROM ${this.completed(s)} AND o."listingId" IN (${Prisma.join(listingIds)})
      GROUP BY 1`;
    return new Map(rows.map((r) => [r.id, { orders: n(r.orders), salesMinor: n(r.sales) }]));
  }

  // ─── Listings ────────────────────────────────────────────────────────────

  /**
   * R-SM-RPT-03: of what went on sale in the period, how much is sold by now. Stock listed again belongs to its first
   * listing, so it counts once. null when nothing went on sale, or for one buyer.
   */
  async sellThrough(s: SalesScope & { sellerId: number }, now: Date): Promise<number | null> {
    if (s.buyerId !== undefined) return null;
    const c = [Prisma.sql`l."organisationId" = ${s.sellerId}`, Prisma.sql`l."rootListingId" IS NULL`, ...this.started(s, now), ...this.listingFilter(s)];
    const [r] = await this.prisma.$queryRaw<{ listed: bigint | null; sold: Prisma.Decimal | null }[]>`
      SELECT SUM(l."totalUnits") AS listed,
             SUM((SELECT COALESCE(SUM(c."soldUnits"), 0) FROM "sell_more_listings" c WHERE c."id" = l."id" OR c."rootListingId" = l."id")) AS sold
      FROM "sell_more_listings" l WHERE ${and(c)}`;
    const listed = n(r?.listed);
    return listed ? Math.min(100, Math.round((n(r?.sold) * 100) / listed)) : null;
  }

  private started(s: SalesScope, now: Date): Prisma.Sql[] {
    const to = s.to < now ? s.to : now;
    const start = Prisma.sql`GREATEST(l."publishedAt", l."startsAt")`;
    return [Prisma.sql`l."publishedAt" IS NOT NULL`, Prisma.sql`${start} >= ${s.from}`, Prisma.sql`${start} < ${to}`];
  }

  private listingFilter(s: SalesScope): Prisma.Sql[] {
    const c: Prisma.Sql[] = [];
    if (s.siteIds !== null) c.push(s.siteIds.length ? Prisma.sql`l."siteId" IN (${Prisma.join(s.siteIds)})` : Prisma.sql`FALSE`);
    if (s.groupId !== undefined) c.push(Prisma.sql`l."snapshotGroupId" = ${s.groupId}`);
    if (s.clusterId !== undefined) c.push(Prisma.sql`l."snapshotClusterId" = ${s.clusterId}`);
    if (s.territoryId !== undefined) c.push(Prisma.sql`l."snapshotTerritoryId" = ${s.territoryId}`);
    if (s.category) c.push(Prisma.sql`${CATEGORY} = ${s.category}`);
    return c;
  }

  // ─── Prisma filters for the row lists ────────────────────────────────────

  /** Every order of the period: sales on the day they were completed, the others on the day they were made. */
  orderWhere(s: SalesScope & { sellerId: number }): Prisma.SellMoreOrderWhereInput {
    const range = { gte: s.from, lt: s.to };
    return {
      sellerOrganisationId: s.sellerId,
      ...(s.siteIds !== null ? { sellerSiteId: { in: s.siteIds } } : {}),
      ...(s.buyerId !== undefined ? { buyerOrganisationId: s.buyerId } : {}),
      ...(s.groupId !== undefined ? { snapshotGroupId: s.groupId } : {}),
      ...(s.clusterId !== undefined ? { snapshotClusterId: s.clusterId } : {}),
      ...(s.territoryId !== undefined ? { snapshotTerritoryId: s.territoryId } : {}),
      ...(s.category ? { listing: categoryWhere(s.category) } : {}),
      OR: [
        { status: SellMoreOrderStatus.COMPLETED, completedAt: range },
        { status: { not: SellMoreOrderStatus.COMPLETED }, createdAt: range },
      ],
    };
  }

  /** Listings that were on sale at some moment of the period. */
  listingWhere(s: SalesScope & { sellerId: number }, now: Date): Prisma.SellMoreListingWhereInput {
    const to = s.to < now ? s.to : now;
    return {
      organisationId: s.sellerId,
      ...(s.siteIds !== null ? { siteId: { in: s.siteIds } } : {}),
      ...(s.groupId !== undefined ? { snapshotGroupId: s.groupId } : {}),
      ...(s.clusterId !== undefined ? { snapshotClusterId: s.clusterId } : {}),
      ...(s.territoryId !== undefined ? { snapshotTerritoryId: s.territoryId } : {}),
      ...(s.buyerId !== undefined ? { orders: { some: { buyerOrganisationId: s.buyerId } } } : {}),
      ...categoryWhere(s.category),
      publishedAt: { lt: to },
      AND: [{ OR: [{ startsAt: null }, { startsAt: { lt: to } }] }, { OR: [{ endedAt: null }, { endedAt: { gte: s.from } }] }],
    };
  }

  // ─── Where the food went ─────────────────────────────────────────────────

  /**
   * Sales from the orders themselves; everything else from the food outcome ledger, found through the leftover or the
   * refused delivery it came from. Each unit is in the ledger once (R-SM-LEFT-06).
   */
  private food(s: SalesScope & { sellerId: number }): Prisma.Sql {
    const sold = Prisma.sql`
      SELECT 'BUSINESSES' AS key, o."completedAt" AS at, o."title", o."batchNumber", o."acceptedUnits" AS units, o."acceptedUnits" * o."netWeightKg" AS kg, o."buyerOrganisationId" AS org
      FROM ${this.completed(s)} AND o."acceptedUnits" > 0`;
    if (s.buyerId !== undefined) return sold;
    const ledger = and([Prisma.sql`f."organisationId" = ${s.sellerId}`, Prisma.sql`f."occurredAt" >= ${s.from}`, Prisma.sql`f."occurredAt" < ${s.to}`, ...this.listingFilter(s)]);
    const recorded = Prisma.join(MFC_RECORDED_PATHWAYS.map((p) => Prisma.sql`${p}::"OutcomePathway"`));
    return Prisma.sql`${sold}
      UNION ALL
      SELECT CASE f."pathway" WHEN 'SOLD_TO_CONSUMER' THEN 'SAVERS' WHEN 'DONATED' THEN 'CONNECT' ELSE 'RECORDED' END,
             f."occurredAt", l."title", l."batchNumber", f."units" * lf."unitsEach", f."weightKg", f."recipientOrganisationId"
      FROM "food_outcomes" f
      JOIN "sell_more_leftovers" lf ON lf."saversListingId" = f."rootListingId"
      JOIN "sell_more_listings" l ON l."id" = lf."listingId"
      WHERE f."module" = 'SAVERS' AND (f."pathway" IN (${recorded}) OR f."pathway" IN (${OutcomePathway.SOLD_TO_CONSUMER}::"OutcomePathway", ${OutcomePathway.DONATED}::"OutcomePathway")) AND ${ledger}
      UNION ALL
      SELECT 'RECORDED', f."occurredAt", l."title", l."batchNumber", f."units", f."weightKg", NULL
      FROM "food_outcomes" f
      JOIN "sell_more_leftovers" lf ON lf."publicId" = f."sourceId"
      JOIN "sell_more_listings" l ON l."id" = lf."listingId"
      WHERE f."module" = 'SELL_MORE' AND f."sourceType" = ${LEFTOVER_OUTCOME} AND ${ledger}
      UNION ALL
      SELECT 'CONNECT', f."occurredAt", l."title", l."batchNumber", f."units", f."weightKg", f."recipientOrganisationId"
      FROM "food_outcomes" f
      JOIN "food_claims" fc ON fc."id"::text = f."sourceId"
      JOIN "sell_more_leftovers" lf ON lf."foodListingId" = fc."listingId"
      JOIN "sell_more_listings" l ON l."id" = lf."listingId"
      WHERE f."module" = 'SELL_MORE' AND f."pathway" = 'DONATED' AND ${ledger}
      UNION ALL
      SELECT 'RECORDED', f."occurredAt", ro."title", ro."batchNumber", f."units", f."weightKg", NULL
      FROM "food_outcomes" f
      JOIN "sell_more_orders" ro ON ro."publicId" = split_part(f."sourceId", ':', 1)
      JOIN "sell_more_listings" l ON l."id" = ro."listingId"
      WHERE f."module" = 'SELL_MORE' AND f."sourceType" = 'SELL_MORE_RETURN' AND ${ledger}`;
  }

  async outcomes(s: SalesScope & { sellerId: number }): Promise<{ key: OutcomeKey; kg: number; unknownWeightUnits: number; rows: number }[]> {
    const rows = await this.prisma.$queryRaw<{ key: OutcomeKey; kg: Prisma.Decimal | null; unknown: bigint | null; rows: bigint }[]>`
      SELECT x.key, SUM(x.kg) AS kg, SUM(x.units) FILTER (WHERE x.kg IS NULL) AS unknown, COUNT(*) AS rows FROM (${this.food(s)}) x GROUP BY 1`;
    return OUTCOME_KEYS.map((key) => {
      const r = rows.find((x) => x.key === key);
      return { key, kg: kg(r?.kg), unknownWeightUnits: n(r?.unknown), rows: n(r?.rows) };
    });
  }

  async foodRows(s: SalesScope & { sellerId: number }, page: { skip: number; take: number }): Promise<FoodRow[]> {
    return this.prisma.$queryRaw<FoodRow[]>`
      SELECT x.key, x.at, x."title", x."batchNumber", x.units::int AS units, x.kg, g."name" AS organisation
      FROM (${this.food(s)}) x LEFT JOIN "organisations" g ON g."id" = x.org
      ORDER BY x.at DESC, x.key, x."title" LIMIT ${page.take} OFFSET ${page.skip}`;
  }

  // ─── Saveful's revenue (R-SM-RPT-06) ─────────────────────────────────────

  /**
   * Without tax, without waived fees and after credits. Commission belongs to the day its order was completed, so it matches
   * the sales; top-ups and onboarding to the day they were charged. They have no category, so with one they are left out.
   */
  async revenue(s: SalesScope): Promise<{ commissionMinor: number; feesMinor: number }> {
    const [c] = await this.prisma.$queryRaw<{ total: bigint | null }[]>`
      SELECT SUM(c."amountMinor" - c."creditedMinor") AS total FROM "sell_more_charges" c
      WHERE c."kind" = 'COMMISSION' AND c."status" <> 'WAIVED' AND c."orderId" IN (SELECT o."id" FROM ${this.completed(s)})`;
    if (s.category) return { commissionMinor: n(c?.total), feesMinor: 0 };
    const w = [Prisma.sql`c."kind" IN ('TOP_UP', 'ONBOARDING')`, Prisma.sql`c."status" <> 'WAIVED'`, Prisma.sql`c."createdAt" >= ${s.from}`, Prisma.sql`c."createdAt" < ${s.to}`];
    if (s.marketCode) w.push(Prisma.sql`c."marketCode" = ${s.marketCode}`);
    if (s.businessType) w.push(Prisma.sql`c."organisationId" IN (SELECT p."organisationId" FROM "sell_more_profiles" p WHERE p."businessType"::text = ${s.businessType})`);
    const [f] = await this.prisma.$queryRaw<{ total: bigint | null }[]>`SELECT SUM(c."amountMinor" - c."creditedMinor") AS total FROM "sell_more_charges" c WHERE ${and(w)}`;
    return { commissionMinor: n(c?.total), feesMinor: n(f?.total) };
  }
}
