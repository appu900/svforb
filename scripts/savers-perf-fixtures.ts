/**
 * npm run savers:perf-fixtures (S12c task 5) — LOCAL TEST DB ONLY.
 *
 * Seeds one enterprise organisation with 50 sites, 60,000 listings and 200,000 orders over 180 days (set-based SQL, a
 * few seconds), then times the 90-day enterprise insights queries through the real InsightsQuery / InsightsService and
 * prints p50 / p95 / max per endpoint. Target (MILESTONES S12): p95 < 500 ms.
 *
 * Refuses to run unless DATABASE_URL is the local Docker test DB (assert-test-db). Re-running reuses the data;
 * `--reseed` deletes and rebuilds it. Test specs truncate Savers tables, so run it again after a test run.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, ProductKind } from '@prisma/client';
import { createPgPool } from '../src/infra/prisma/create-pg-pool';
import type { PrismaService } from '../src/infra/prisma/prisma.service';
import { InsightsQuery } from '../src/modules/savers/insights/insights.query';
import { InsightsScope } from '../src/modules/savers/insights/insights-scope';
import { InsightsService } from '../src/modules/savers/insights/insights.service';
import { assertTestDatabaseUrl } from './assert-test-db';

const ORG_NAME = 'Savers Perf Enterprise (local fixture)';
const SITES = 50;
const LISTINGS = 60_000;
const ORDERS = 200_000;
const CONSUMERS = 40_000;
const DAYS = 180;
const RUNS = 30;
/** Last day of the fixture span (UTC midnight); the 90-day query ends here. */
const END = new Date('2026-11-30T00:00:00Z');

async function seed(prisma: PrismaClient): Promise<number> {
  const org = await prisma.organisation.create({ data: { name: ORG_NAME, organizationType: 'BUSINESS_MULTI', address: '1 Perf St, Melbourne VIC 3000', region: 'AU' } });
  const groups: number[] = [];
  for (let g = 0; g < 5; g++) groups.push((await prisma.enterpriseGroup.create({ data: { organisationId: org.id, name: `Perf group ${g + 1}` } })).id);
  const sites: number[] = [];
  for (let s = 0; s < SITES; s++) {
    const site = await prisma.site.create({
      data: {
        organisationId: org.id,
        organisationName: ORG_NAME,
        name: `Perf site ${s + 1}`,
        address: `${s + 1} Perf St, Melbourne VIC 3000`,
        postcode: '3000',
        contactName: 'Perf',
        contactEmail: `perf-${s}@example.test`,
        contactMobile: '',
        marketCode: 'AU',
        timezone: 'Australia/Melbourne',
      },
    });
    sites.push(site.id);
  }
  const start = new Date(END.getTime() - (DAYS - 1) * 86_400_000);

  await prisma.$executeRaw`
    INSERT INTO "consumers" ("consumerRef", "updatedAt")
    SELECT 'usr_perf' || lpad(g::text, 16, '0'), now() FROM generate_series(1, ${CONSUMERS}) g
    ON CONFLICT ("consumerRef") DO NOTHING`;

  await prisma.$executeRaw`
    INSERT INTO "savers_listings" ("publicId", "organisationId", "siteId", "rootListingId", "snapshotGroupId", "kind", "name",
      "description", "categoryKey", "foodType", "storage", "referencePriceMinor", "saverPriceMinor", "currency",
      "quantityTotal", "quantitySold", "availableFrom", "collectionStart", "collectionEnd", "foodDateType", "status",
      "publishedAt", "createdByUserId", "updatedAt")
    SELECT 'perf_l_' || g, ${org.id}, (${sites}::int[])[1 + g % ${SITES}], NULL, (${groups}::int[])[1 + (g % ${SITES}) % 5],
      (CASE WHEN g % 2 = 0 THEN 'BAG' ELSE 'ITEM' END)::"ProductKind", 'Perf product ' || (g % 400),
      'Perf listing', (ARRAY['BAKERY','PRODUCE','SANDWICHES','DAIRY'])[1 + g % 4], 'READY_TO_EAT'::"FoodType",
      'AMBIENT'::"StorageKind", 2400, 800, 'AUD', 6, 0,
      ${start}::timestamptz + ((g % ${DAYS}) || ' days')::interval + interval '1 hour',
      ${start}::timestamptz + ((g % ${DAYS}) || ' days')::interval + ((g % 10) || ' hours')::interval + interval '4 hours',
      ${start}::timestamptz + ((g % ${DAYS}) || ' days')::interval + ((g % 10) || ' hours')::interval + interval '6 hours',
      'BEST_BEFORE'::"FoodDateType", 'ENDED'::"SaversListingStatus",
      ${start}::timestamptz + ((g % ${DAYS}) || ' days')::interval, 1, now()
    FROM generate_series(1, ${LISTINGS}) g`;
  const [{ first }] = await prisma.$queryRaw<{ first: number }[]>`
    SELECT MIN("id") AS first FROM "savers_listings" WHERE "organisationId" = ${org.id}`;

  // ~86% collected, 5% no-show, 5% cancelled and refunded, 2% awaiting, 2% unpaid
  await prisma.$executeRaw`
    INSERT INTO "savers_orders" ("publicId", "reference", "organisationId", "siteId", "purchaserId", "status", "fulfilmentType",
      "refundState", "payoutState", "currency", "grossMinor", "taxMinor", "savingMinor", "feeMinor", "refundedMinor",
      "commissionBps", "donationEnabled", "donationShareBps", "donationRecipientName", "cancellationCutoffMinutes",
      "noShowGraceMinutes", "taxRateBps", "gstRegistered", "termsVersion", "snapshotGroupId", "collectionStart",
      "collectionEnd", "idempotencyKey", "idempotencyBodyHash", "reservationExpiresAt", "collectedAt", "noShowAt",
      "cancelledAt", "createdAt", "updatedAt")
    SELECT 'perf_o_' || g, 'PF' || lpad(g::text, 8, '0'), l."organisationId", l."siteId",
      (SELECT MIN("id") FROM "consumers" WHERE "consumerRef" LIKE 'usr_perf%') + (g * 7919) % ${CONSUMERS},
      s.st::"SaversOrderStatus", 'SELF_COLLECT'::"FulfilmentType",
      (CASE WHEN s.st LIKE 'CANCELLED%' THEN 'FULL' ELSE 'NONE' END)::"OrderRefundState",
      (CASE WHEN s.st IN ('COLLECTED','NO_SHOW') THEN 'PAID' ELSE 'NOT_DUE' END)::"OrderPayoutState",
      'AUD', 800 * (1 + g % 2), 73, 1600, 35, CASE WHEN s.st LIKE 'CANCELLED%' THEN 800 * (1 + g % 2) ELSE 0 END,
      2000, true, 1000, 'Perf Charity', 60, 15, 1000, true, 'perf', l."snapshotGroupId", l."collectionStart",
      l."collectionEnd", 'perf:' || g, 'perf', l."collectionStart",
      CASE WHEN s.st = 'COLLECTED' THEN l."collectionStart" + interval '30 minutes' END,
      CASE WHEN s.st = 'NO_SHOW' THEN l."collectionEnd" + interval '15 minutes' END,
      CASE WHEN s.st LIKE 'CANCELLED%' THEN l."collectionStart" - interval '3 hours' END,
      l."collectionStart" - interval '5 hours', now()
    FROM generate_series(1, ${ORDERS}) g
    JOIN "savers_listings" l ON l."id" = ${first} + (g % ${LISTINGS})
    CROSS JOIN LATERAL (SELECT CASE
      WHEN g % 100 < 86 THEN 'COLLECTED' WHEN g % 100 < 91 THEN 'NO_SHOW' WHEN g % 100 < 96 THEN 'CANCELLED_BY_CONSUMER'
      WHEN g % 100 < 98 THEN 'AWAITING_COLLECTION' ELSE 'PENDING_PAYMENT' END AS st) s`;

  await prisma.$executeRaw`
    INSERT INTO "savers_order_lines" ("publicId", "orderId", "listingId", "name", "kind", "foodType", "categoryKey",
      "quantity", "unitPriceMinor", "referencePriceMinor", "foodDateType")
    SELECT 'perf_ln_' || o."id", o."id", l."id", l."name", l."kind", l."foodType", l."categoryKey",
      1 + (substring(o."reference" from 3)::int % 2), 800, 2400, 'BEST_BEFORE'::"FoodDateType"
    FROM "savers_orders" o
    JOIN "savers_listings" l ON l."id" = ${first} + (substring(o."reference" from 3)::int % ${LISTINGS})
    WHERE o."organisationId" = ${org.id}`;

  await prisma.$executeRaw`ANALYZE "savers_listings"`;
  await prisma.$executeRaw`ANALYZE "savers_orders"`;
  await prisma.$executeRaw`ANALYZE "savers_order_lines"`;
  await prisma.$executeRaw`ANALYZE "consumers"`;
  return org.id;
}

function stats(ms: number[]): string {
  const s = [...ms].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
  return `p50 ${at(50).toFixed(1)} ms · p95 ${at(95).toFixed(1)} ms · max ${s[s.length - 1].toFixed(1)} ms`;
}

async function main(): Promise<void> {
  assertTestDatabaseUrl(process.env.DATABASE_URL);
  const prisma = new PrismaClient({ adapter: new PrismaPg(createPgPool({ max: 5 })) });
  try {
    const reseed = process.argv.includes('--reseed');
    let org = await prisma.organisation.findFirst({ where: { name: ORG_NAME }, select: { id: true } });
    if (org && reseed) {
      await prisma.$executeRaw`DELETE FROM "savers_order_lines" WHERE "orderId" IN (SELECT "id" FROM "savers_orders" WHERE "organisationId" = ${org.id})`;
      await prisma.$executeRaw`DELETE FROM "savers_orders" WHERE "organisationId" = ${org.id}`;
      await prisma.$executeRaw`DELETE FROM "savers_listings" WHERE "organisationId" = ${org.id}`;
      await prisma.$executeRaw`DELETE FROM "group_sites" WHERE "organisationId" = ${org.id}`;
      await prisma.$executeRaw`DELETE FROM "enterprise_groups" WHERE "organisationId" = ${org.id}`;
      await prisma.$executeRaw`DELETE FROM "sites" WHERE "organisationId" = ${org.id}`;
      await prisma.$executeRaw`DELETE FROM "organisations" WHERE "id" = ${org.id}`;
      org = null;
    }
    const orders = org ? await prisma.saversOrder.count({ where: { organisationId: org.id } }) : 0;
    let orgId: number;
    if (!org || orders < ORDERS) {
      if (org) throw new Error('Partial perf fixture found; run again with --reseed');
      const t0 = Date.now();
      orgId = await seed(prisma);
      console.log(`Seeded ${ORDERS} orders, ${LISTINGS} listings, ${SITES} sites in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    } else {
      orgId = org.id;
      console.log(`Reusing the perf fixture (${orders} orders).`);
    }

    const query = new InsightsQuery(prisma as unknown as PrismaService);
    const service = new InsightsService(query, prisma as unknown as PrismaService);
    const to = END.toISOString().slice(0, 10);
    const from = new Date(END.getTime() - 89 * 86_400_000).toISOString().slice(0, 10);
    const scope: InsightsScope = {
      organisationId: orgId,
      siteIds: null,
      currency: 'AUD',
      marketCodes: null,
      timezone: 'Australia/Melbourne',
      period: { from, to },
      priorPeriod: { from, to },
    };
    const platform: InsightsScope = { ...scope, organisationId: null };
    const novScope: InsightsScope = { ...scope, period: { from: '2026-11-01', to: '2026-11-30' }, priorPeriod: { from: '2026-11-01', to: '2026-11-30' } };
    const statementMonth = async () => {
      const totals = await query.paymentTotals(novScope);
      let rows = 0;
      for (let skip = 0; ; skip += 5000) {
        const page = await query.paymentRows(novScope, { skip, take: 5000 });
        rows += page.rows.length;
        if (page.rows.length < 5000) break;
      }
      return { totals, rows };
    };
    const group = await prisma.enterpriseGroup.findFirstOrThrow({ where: { organisationId: orgId }, select: { id: true } });
    const cases: [string, () => Promise<unknown>][] = [
      ['overview (B17, 5 queries)', () => service.overview(scope)],
      ['sales-activity DAY (B18)', () => service.salesActivity(scope, 'DAY')],
      ['top-sellers BAG (B20)', () => service.topSellers(scope, ProductKind.BAG)],
      ['customers (B21)', () => service.customers(scope)],
      ['payments page 1 (B22)', () => service.payments(scope, { page: 1, pageSize: 25 })],
      ['overview, groupId filter', () => service.overview({ ...scope, groupId: group.id })],
      // S13: india-web analytics run the same layer across every organisation (platform scope).
      ['analytics cohort, platform', () => query.cohort(platform, 'NONE')],
      ['analytics sales-series by day', () => query.cohort(platform, 'DAY', undefined, { orders: true })],
      ['analytics buyers, platform', () => query.buyers(platform, platform.period, { acrossBusinesses: true })],
      ['analytics payment totals', () => query.paymentTotals(platform)],
      ['analytics purchasers p1/500', () => query.purchasers({ ...platform, currency: null }, { skip: 0, take: 500 })],
      // S13: one monthly statement (totals + every row, pages of 5,000) of the whole enterprise.
      ['statement month (all rows)', () => statementMonth()],
    ];
    console.log(`90-day enterprise query ${from} → ${to}, ${RUNS} runs each (after 2 warm-up runs):`);
    for (const [name, run] of cases) {
      await run();
      await run();
      const ms: number[] = [];
      for (let i = 0; i < RUNS; i++) {
        const t0 = process.hrtime.bigint();
        await run();
        ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
      }
      console.log(`  ${name.padEnd(30)} ${stats(ms)}`);
    }
    const ov = (await service.overview(scope)) as { soldUnits: number; salesMinor: number; uniqueBuyers: number };
    const st = await statementMonth();
    console.log(`  statement Nov 2026: ${st.rows} rows, ${st.totals.orders} orders, net ${st.totals.netMinor}`);
    console.log(`  sanity: soldUnits ${ov.soldUnits}, salesMinor ${ov.salesMinor}, uniqueBuyers ${ov.uniqueBuyers}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: Error) => {
  console.error(`savers:perf-fixtures: ${err.message}`);
  process.exit(1);
});
