/**
 * S12 over HTTP against the local test DB: B17–B23 insights and B22 payments (CONTRACT B.7, SPEC §12 R-RPT-01..14,
 * R-PAY-06/07). E16 reproduces the brief's illustrative dashboard exactly. Also: first-time/repeat exclusivity, gift
 * recipients not counted, no-shows (sold ≠ collected), payment statuses and the row identity, CSV totals = JSON totals,
 * enterprise structure filters (R-RPT-14), roles and scoping, site-timezone buckets. Fixtures under savers:contract:write.
 */
import { randomUUID } from 'crypto';
import {
  BillingModule,
  DisputeStatus,
  FoodDateType,
  FoodType,
  FulfilmentType,
  ModuleKey,
  OrderPayoutState,
  OrderRefundState,
  OrgRole,
  OrgType,
  OutcomePathway,
  PayoutKind,
  PayoutStatus,
  PlanScope,
  Prisma,
  ProductKind,
  SaversListing,
  SaversOrderStatus,
  SiteRole,
  SubscriptionStatus,
  EnterpriseRole,
  WeightBasis,
} from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { csvExport, parseCsv } from '../../src/modules/savers/insights/csv';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

/** 1 Dec 2026, 11:00 in Melbourne: November is complete. */
const NOW = new Date('2026-12-01T00:00:00Z');
const NOV = 'from=2026-11-01&to=2026-11-30';
const HERE = { lat: -37.8396, lng: 144.9924 };
/** A Melbourne local time in November (AEDT, UTC+11) as UTC. */
const mel = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 10, day, hour - 11, minute));

describe('S12 insights and payments over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let ownerId: number;
  let owner: string;
  let consumerSeq = 0;
  let refSeq = 0;
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (path: string, token = owner) => http().get(`/api/v1${path}`).set(as(token));

  const consumer = async () => (await t.prisma.consumer.create({ data: { consumerRef: `usr_${String(++consumerSeq).padStart(24, '0')}` } })).id;

  const listing = (over: Partial<Prisma.SaversListingUncheckedCreateInput> & { siteId?: number; organisationId?: number }) =>
    insertListing(t.prisma, { organisationId: over.organisationId ?? orgId, siteId: over.siteId ?? siteId, lat: HERE.lat, lng: HERE.lng, ...over });

  interface OrderSpec {
    listing: SaversListing;
    purchaserId: number;
    quantity?: number;
    status?: SaversOrderStatus;
    feeMinor?: number;
    refundedMinor?: number;
    refundState?: OrderRefundState;
    payoutState?: OrderPayoutState;
    createdAt?: Date;
    finalAt?: Date;
    businessShareMinor?: number | null;
    fulfilmentType?: FulfilmentType;
    organisationId?: number;
    siteId?: number;
    snapshotGroupId?: number | null;
    snapshotClusterId?: number | null;
  }
  const order = async (o: OrderSpec) => {
    const q = o.quantity ?? 1;
    const gross = o.listing.saverPriceMinor * q;
    const status = o.status ?? SaversOrderStatus.COLLECTED;
    const finalAt = o.finalAt ?? new Date(o.listing.collectionStart.getTime() + 30 * 60_000);
    const created = await t.prisma.saversOrder.create({
      data: {
        reference: `SV-${String(++refSeq).padStart(6, '0')}`,
        organisationId: o.organisationId ?? o.listing.organisationId,
        siteId: o.siteId ?? o.listing.siteId,
        purchaserId: o.purchaserId,
        status,
        fulfilmentType: o.fulfilmentType ?? FulfilmentType.SELF_COLLECT,
        refundState: o.refundState ?? OrderRefundState.NONE,
        payoutState: o.payoutState ?? (status === 'COLLECTED' || status === 'NO_SHOW' ? OrderPayoutState.PAID : OrderPayoutState.NOT_DUE),
        currency: 'AUD',
        grossMinor: gross,
        taxMinor: Math.round(gross / 11),
        savingMinor: (o.listing.referencePriceMinor - o.listing.saverPriceMinor) * q,
        feeMinor: o.feeMinor ?? 30,
        refundedMinor: o.refundedMinor ?? 0,
        businessShareMinor: o.businessShareMinor ?? null,
        commissionBps: 2000,
        donationEnabled: true,
        donationShareBps: 1000,
        donationRecipientName: 'Thankful for Farmers',
        cancellationCutoffMinutes: 60,
        noShowGraceMinutes: 15,
        taxRateBps: 1000,
        gstRegistered: true,
        termsVersion: 'test',
        snapshotGroupId: o.snapshotGroupId ?? o.listing.snapshotGroupId,
        snapshotClusterId: o.snapshotClusterId ?? o.listing.snapshotClusterId,
        collectionStart: o.listing.collectionStart,
        collectionEnd: o.listing.collectionEnd,
        idempotencyKey: randomUUID(),
        idempotencyBodyHash: 'test',
        reservationExpiresAt: o.listing.collectionStart,
        createdAt: o.createdAt ?? new Date(o.listing.collectionStart.getTime() - 3 * 3600_000),
        collectedAt: status === 'COLLECTED' ? finalAt : null,
        noShowAt: status === 'NO_SHOW' ? finalAt : null,
        cancelledAt: status.startsWith('CANCELLED') ? finalAt : null,
        lines: {
          create: [
            {
              listingId: o.listing.id,
              productId: o.listing.productId,
              name: o.listing.name,
              kind: o.listing.kind,
              foodType: o.listing.foodType,
              categoryKey: o.listing.categoryKey,
              quantity: q,
              unitPriceMinor: o.listing.saverPriceMinor,
              referencePriceMinor: o.listing.referencePriceMinor,
              foodDateType: FoodDateType.BEST_BEFORE,
            },
          ],
        },
      },
    });
    return created;
  };

  const donated = async (kg: number, recipientName: string, occurredAt: Date, root: SaversListing) => {
    const charity = await createOrganisation(t.prisma, { name: recipientName, organizationType: OrgType.CHARITY, region: 'AU' });
    await t.prisma.foodOutcome.create({
      data: {
        module: ModuleKey.SAVERS,
        pathway: OutcomePathway.DONATED,
        siteId: root.siteId,
        organisationId: root.organisationId,
        sourceType: 'CONNECT_CLAIM',
        sourceId: randomUUID(),
        rootListingId: root.id,
        units: kg,
        weightKg: new Prisma.Decimal(kg),
        weightBasis: WeightBasis.ESTIMATED,
        recipientOrganisationId: charity.id,
        occurredAt,
      },
    });
  };

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    process.env.SAVERS_ENABLED = 'true';
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, [
      'audit_logs',
      'org_subscriptions',
      'site_accesses',
      'user_scopes',
      'group_sites',
      'cluster_sites',
      'territory_sites',
      'clusters',
      'territories',
      'enterprise_groups',
      'org_membership',
      'users',
      'organisations',
      'sites',
    ]);
    await seedSavers(prisma);
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_SINGLE, name: 'The Coffee Co.', region: 'AU' })).id;
    siteId = (await createSite(prisma, orgId, { name: 'Melbourne', marketCode: 'AU', timezone: 'Australia/Melbourne', postcode: '3141' })).id;
    await t.app.get(MarketSettingsService).invalidateSite(siteId);
    const user = await createUser(prisma);
    ownerId = user.id;
    await prisma.orgMemeberShip.create({ data: { userId: ownerId, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: ownerId, orgId, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.SUPER_ADMIN });
  });

  /**
   * The brief's illustrative dashboard (B17–B23 designs): 100 listed (45 bags, 55 items), 80 sold (40/40), $480 sales,
   * $1,440 retail, 72 orders by 60 buyers (24 repeat), fees $20 at 20% commission → $368 net, 14 kg donated.
   */
  const e16 = async () => {
    const bag = { kind: ProductKind.BAG, saverPriceMinor: 800, referencePriceMinor: 2400 };
    const item = { kind: ProductKind.ITEM, saverPriceMinor: 400, referencePriceMinor: 1200, categoryKey: 'SANDWICHES' };
    const fresh = await listing({ ...bag, name: 'Daily Fresh Bag', quantityTotal: 25, collectionStart: mel(2, 15), collectionEnd: mel(2, 17) });
    const bakery = await listing({ ...bag, name: 'Bakery Bag', quantityTotal: 20, collectionStart: mel(3, 15), collectionEnd: mel(3, 17) });
    const sandwich = await listing({ ...item, name: 'Chicken Sandwich', quantityTotal: 30, collectionStart: mel(10, 12), collectionEnd: mel(10, 14) });
    const muffin = await listing({ ...item, name: 'Blueberry Muffin', quantityTotal: 25, collectionStart: mel(14, 12), collectionEnd: mel(14, 14) });
    for (const l of [fresh, bakery, sandwich, muffin]) await t.prisma.saversListing.update({ where: { id: l.id }, data: { rootListingId: l.id } });
    // Not listed again: a relist of the bakery bag, a draft, and October food.
    await listing({ ...bag, name: 'Bakery Bag', quantityTotal: 5, rootListingId: bakery.id, relistOfId: bakery.id, collectionStart: mel(4, 15), collectionEnd: mel(4, 17) });
    await listing({ ...bag, name: 'Draft Bag', quantityTotal: 50, status: 'DRAFT', publishedAt: null, collectionStart: mel(5, 15), collectionEnd: mel(5, 17) });
    const october = await listing({ ...bag, name: 'Daily Fresh Bag', quantityTotal: 40, collectionStart: new Date('2026-10-20T04:00:00Z'), collectionEnd: new Date('2026-10-20T06:00:00Z') });

    const buyers: number[] = [];
    for (let i = 0; i < 60; i++) buyers.push(await consumer());
    // 72 orders: buyers 0–47 once, 48–59 twice. 32 single + 4 double orders of each kind.
    const plan: { l: SaversListing; q: number; fee: number }[] = [];
    for (let i = 0; i < 20; i++) plan.push({ l: fresh, q: 1, fee: 30 });
    for (let i = 0; i < 2; i++) plan.push({ l: fresh, q: 2, fee: 30 });
    for (let i = 0; i < 12; i++) plan.push({ l: bakery, q: 1, fee: 30 });
    for (let i = 0; i < 2; i++) plan.push({ l: bakery, q: 2, fee: 30 });
    for (let i = 0; i < 20; i++) plan.push({ l: sandwich, q: 1, fee: 25 });
    for (let i = 0; i < 2; i++) plan.push({ l: sandwich, q: 2, fee: 30 });
    for (let i = 0; i < 12; i++) plan.push({ l: muffin, q: 1, fee: 25 });
    for (let i = 0; i < 2; i++) plan.push({ l: muffin, q: 2, fee: 30 });
    const who = [...buyers, ...buyers.slice(48)];
    for (let i = 0; i < plan.length; i++) {
      await order({
        listing: plan[i].l,
        purchaserId: who[i],
        quantity: plan[i].q,
        feeMinor: plan[i].fee,
        // sold ≠ collected: 4 no-shows still count as sold (and are paid out)
        status: i % 18 === 5 ? SaversOrderStatus.NO_SHOW : SaversOrderStatus.COLLECTED,
        // a gift: the purchaser is the buyer, the recipient never is
        fulfilmentType: i === 7 ? FulfilmentType.GIFT : FulfilmentType.SELF_COLLECT,
        // a buyer's second order in the period is placed after the first
        createdAt: new Date(plan[i].l.collectionStart.getTime() - (i < 60 ? 5 : 1) * 3600_000),
      });
    }
    // Repeat buyers: 24 with a collected October order at this business.
    for (let i = 0; i < 24; i++) await order({ listing: october, purchaserId: buyers[i] });
    // Still first-time: an earlier no-show only (buyer 30); a collected order at another business only (buyer 31).
    await order({ listing: october, purchaserId: buyers[30], status: SaversOrderStatus.NO_SHOW });
    const elsewhere = await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE, region: 'AU' });
    const elsewhereSite = (await createSite(t.prisma, elsewhere.id, { marketCode: 'AU', timezone: 'Australia/Melbourne' })).id;
    const elsewhereListing = await listing({ organisationId: elsewhere.id, siteId: elsewhereSite, collectionStart: new Date('2026-10-10T04:00:00Z'), collectionEnd: new Date('2026-10-10T06:00:00Z') });
    await order({ listing: elsewhereListing, purchaserId: buyers[31] });
    // Not sold: a cancelled and fully refunded order, an unpaid and a failed one (all in November, on fresh bags).
    const cancelled = await order({ listing: fresh, purchaserId: buyers[40], status: SaversOrderStatus.CANCELLED_BY_CONSUMER, refundedMinor: 800, refundState: OrderRefundState.FULL, payoutState: OrderPayoutState.NOT_DUE, finalAt: mel(2, 10) });
    await order({ listing: fresh, purchaserId: buyers[41], status: SaversOrderStatus.PENDING_PAYMENT });
    await order({ listing: fresh, purchaserId: buyers[42], status: SaversOrderStatus.PAYMENT_FAILED });

    await donated(10, 'South Yarra Community Pantry', mel(30, 10), fresh);
    await donated(3, 'Prahran Food Support', mel(23, 10), bakery);
    await donated(1, 'Local Family Centre', mel(16, 10), muffin);
    await donated(5, 'October Charity', new Date('2026-10-25T00:00:00Z'), october);
    return { fresh, bakery, sandwich, muffin, buyers, cancelled };
  };

  it('E16: B17–B21 and B23 reproduce the illustrative dashboard exactly', async () => {
    await e16();
    const overview = (await get(`/savers/insights/overview?${NOV}`).expect(200)).body;
    expect(overview).toEqual({
      salesMinor: 48000,
      retailValueSoldMinor: 144000,
      soldUnits: 80,
      listedUnits: 100,
      sellThroughPct: 80,
      bagsSold: 40,
      itemsSold: 40,
      topSellers: ['Daily Fresh Bag', 'Chicken Sandwich', 'Bakery Bag'],
      uniqueBuyers: 60,
      repeatPct: 40,
      netEarningsMinor: 36800,
      donatedKg: 14,
      collectedPct: expect.any(Number),
      noShowOrders: expect.any(Number),
      cancelledOrders: expect.any(Number),
    });
    recordFixture('business/insights-overview.json', overview, 'response200');
    // Default period = this month (December, empty): never last month's numbers.
    expect((await get('/savers/insights/overview').expect(200)).body).toMatchObject({ salesMinor: 0, listedUnits: 0, uniqueBuyers: 0 });

    const types = (await get(`/savers/insights/types?${NOV}`).expect(200)).body;
    expect(types).toEqual({
      bags: { listed: 45, sold: 40, soldPct: 89, salesMinor: 32000, retailValueSoldMinor: 96000 },
      items: { listed: 55, sold: 40, soldPct: 73, salesMinor: 16000, retailValueSoldMinor: 48000 },
    });
    recordFixture('business/insights-types.json', types, 'response200');

    const customers = (await get(`/savers/insights/customers?${NOV}`).expect(200)).body;
    expect(customers).toEqual({
      uniqueBuyers: 60,
      repeatPct: 40,
      firstTime: { count: 36, pct: 60 },
      repeat: { count: 24, pct: 40 },
      avgPurchasesPerBuyer: 1.2,
      avgSpendPerBuyerMinor: 800,
    });
    expect(customers.firstTime.count + customers.repeat.count).toBe(customers.uniqueBuyers);
    recordFixture('business/insights-customers.json', customers, 'response200');

    const day = (await get(`/savers/insights/sales-activity?view=DAY&${NOV}`).expect(200)).body;
    expect(day).toMatchObject({ listed: 100, sold: 80, soldPct: 80 });
    expect(day.rows.map((r: { key: string }) => r.key)).toEqual(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']);
    // 2 Nov Mon fresh 24/25, 3 Nov Tue bakery 16/20, 10 Nov Tue sandwich 24/30, 14 Nov Sat muffin 16/25
    expect(day.rows.find((r: { key: string }) => r.key === 'MON')).toEqual({ key: 'MON', listed: 25, sold: 24, soldPct: 96 });
    expect(day.rows.find((r: { key: string }) => r.key === 'TUE')).toEqual({ key: 'TUE', listed: 50, sold: 40, soldPct: 80 });
    expect(day.best).toEqual({ key: 'MON', soldPct: 96 });
    const sumRows = (rows: { listed: number; sold: number }[]) => rows.reduce((a, r) => ({ listed: a.listed + r.listed, sold: a.sold + r.sold }), { listed: 0, sold: 0 });
    expect(sumRows(day.rows)).toEqual({ listed: 100, sold: 80 });
    recordFixture('business/insights-sales-activity.json', day, 'response200Day');
    const win = (await get(`/savers/insights/sales-activity?view=WINDOW&${NOV}`).expect(200)).body;
    expect(win.rows).toEqual([
      { key: '12:00-14:00', listed: 55, sold: 40, soldPct: 73 },
      { key: '15:00-17:00', listed: 45, sold: 40, soldPct: 89 },
    ]);
    expect(win.best).toEqual({ key: '15:00-17:00', soldPct: 89 });
    recordFixture('business/insights-sales-activity.json', win, 'response200Window');

    const bags = (await get(`/savers/insights/top-sellers?kind=BAG&${NOV}`).expect(200)).body;
    expect(bags.rows).toEqual([
      { rank: 1, name: 'Daily Fresh Bag', kind: 'BAG', sold: 24, salesMinor: 19200, soldPct: 96 },
      { rank: 2, name: 'Bakery Bag', kind: 'BAG', sold: 16, salesMinor: 12800, soldPct: 80 },
    ]);
    recordFixture('business/insights-top-sellers.json', bags, 'response200');
    expect((await get(`/savers/insights/top-sellers?kind=ITEM&${NOV}`).expect(200)).body.rows.map((r: { name: string }) => r.name)).toEqual(['Chicken Sandwich', 'Blueberry Muffin']);

    const donations = (await get(`/savers/insights/donations?${NOV}`).expect(200)).body;
    expect(donations).toMatchObject({ totalKg: 14, completedCount: 3, pagination: { page: 1, pageSize: 25, total: 3, totalPages: 1 } });
    expect(donations.rows.map((r: { recipientName: string; weightKg: number }) => [r.recipientName, r.weightKg])).toEqual([
      ['South Yarra Community Pantry', 10],
      ['Prahran Food Support', 3],
      ['Local Family Centre', 1],
    ]);
    expect(donations.rows[0]).toEqual({ recipientName: 'South Yarra Community Pantry', foodType: 'BAKERY', units: 10, weightKg: 10, collectedAt: mel(30, 10).toISOString() });
    recordFixture('business/insights-donations.json', donations, 'response200');

    // Filters narrow the same cohort: items only, and a category.
    expect((await get(`/savers/insights/overview?kind=ITEM&${NOV}`).expect(200)).body).toMatchObject({ listedUnits: 55, soldUnits: 40, salesMinor: 16000, bagsSold: 0 });
    expect((await get(`/savers/insights/overview?categoryKey=SANDWICHES&${NOV}`).expect(200)).body).toMatchObject({ listedUnits: 55, soldUnits: 40 });
    // No customer PII anywhere.
    expect(JSON.stringify([overview, customers, donations])).not.toMatch(/usr_/);
  });

  it('B22 payments: net earnings, totals = Σ rows, the row identity, donation line, statuses, CSV totals = JSON totals', async () => {
    const { cancelled } = await e16();
    const res = (await get(`/savers/payments?${NOV}&pageSize=100`).expect(200)).body;
    expect(res.netEarningsMinor).toBe(36800);
    // 72 final orders + the refunded cancellation
    expect(res.pagination).toEqual({ page: 1, pageSize: 100, total: 73, totalPages: 1 });
    expect(res.totals).toEqual({ grossMinor: 48800, feesMinor: 2000, commissionMinor: 9200, refundsMinor: 800, netMinor: 36800 });
    expect(res.donatedBySavefulMinor).toBe(920);
    expect(res.donationRecipientName).toBe('Thankful for Farmers');
    for (const r of res.rows) expect(r.grossMinor + r.adjustmentsMinor - r.feeMinor - r.commissionMinor).toBe(r.netMinor);
    const total = (k: string) => res.rows.reduce((a: number, r: Record<string, number>) => a + r[k], 0);
    expect([total('grossMinor'), total('feeMinor'), total('commissionMinor'), -total('adjustmentsMinor'), total('netMinor')]).toEqual([48800, 2000, 9200, 800, 36800]);
    const refunded = res.rows.find((r: { orderId: string }) => r.orderId === cancelled.publicId);
    expect(refunded).toMatchObject({ status: 'REFUNDED', grossMinor: 800, adjustmentsMinor: -800, feeMinor: 0, commissionMinor: 0, netMinor: 0, shortRef: `#${cancelled.reference.slice(-4)}` });
    expect(res.rows[0].lines).toEqual([{ name: expect.any(String), quantity: expect.any(Number) }]);
    expect(JSON.stringify(res)).not.toMatch(/usr_/);

    // CSV of the same rows (PB1's export uses this writer) parses back to the same totals.
    const csv = csvExport(res.rows as Record<string, number | string>[], [
      { header: 'reference', value: (r) => r.reference },
      { header: 'grossMinor', value: (r) => r.grossMinor },
      { header: 'feeMinor', value: (r) => r.feeMinor },
      { header: 'commissionMinor', value: (r) => r.commissionMinor },
      { header: 'adjustmentsMinor', value: (r) => r.adjustmentsMinor },
      { header: 'netMinor', value: (r) => r.netMinor },
    ], { from: '2026-11-01', to: '2026-11-30', siteId: 'all' });
    expect(csv.startsWith('﻿# Saveful Savers export · from=2026-11-01 · to=2026-11-30 · siteId=all')).toBe(true);
    const parsed = parseCsv(csv);
    expect(parsed).toHaveLength(73);
    expect(parsed.reduce((a, r) => a + Number(r.netMinor), 0)).toBe(res.totals.netMinor);
    expect(parsed.reduce((a, r) => a + Number(r.grossMinor), 0)).toBe(res.totals.grossMinor);

    // Pagination and status filter: rows narrow, totals stay.
    const p2 = (await get(`/savers/payments?${NOV}&pageSize=50&page=2`).expect(200)).body;
    expect(p2.rows).toHaveLength(23);
    const onlyRefunded = (await get(`/savers/payments?${NOV}&status=REFUNDED`).expect(200)).body;
    expect(onlyRefunded.rows.map((r: { orderId: string }) => r.orderId)).toEqual([cancelled.publicId]);
    expect(onlyRefunded.totals).toEqual(res.totals);
    await get(`/savers/payments?${NOV}&status=LOST`).expect(400);
    await get(`/savers/payments?${NOV}&pageSize=101`).expect(400);
  });

  it('B22 statuses (R-PAY-06) and amounts after refunds, chargebacks and business-caused fees', async () => {
    const l = await listing({ saverPriceMinor: 1200, referencePriceMinor: 3600, quantityTotal: 20, collectionStart: mel(20, 15), collectionEnd: mel(20, 17) });
    const b = await consumer();
    const processing = await order({ listing: l, purchaserId: b, payoutState: OrderPayoutState.PROCESSING, feeMinor: 50 });
    const paid = await order({ listing: l, purchaserId: b, payoutState: OrderPayoutState.PAID, feeMinor: 50, businessShareMinor: 920 });
    const failed = await order({ listing: l, purchaserId: b, payoutState: OrderPayoutState.FAILED, feeMinor: 50 });
    // R-PAY-03 partial refund of 600 after payout: (1200 − 600 − 50) × 0.8 = 440
    const partial = await order({ listing: l, purchaserId: b, payoutState: OrderPayoutState.ADJUSTED, refundState: OrderRefundState.PARTIAL, refundedMinor: 600, feeMinor: 50, businessShareMinor: 440 });
    // Full refund, business-caused, after collection: fee 50 charged back (R-PAY-04)
    const full = await order({ listing: l, purchaserId: b, refundState: OrderRefundState.FULL, refundedMinor: 1200, feeMinor: 50, businessShareMinor: 0 });
    const refund = await t.prisma.refund.create({ data: { orderId: full.id, amountMinor: 1200, currency: 'AUD', reason: 'ISSUE_RESOLUTION', businessCaused: true, status: 'SUCCEEDED', idempotencyKey: randomUUID(), createdByType: 'ADMIN' } });
    await t.prisma.businessCharge.create({ data: { organisationId: orgId, orderId: full.id, refundId: refund.id, reason: 'REFUND_FEE', amountMinor: 50, currency: 'AUD' } });
    // Lost chargeback: business share reversed to 0
    const lost = await order({ listing: l, purchaserId: b, feeMinor: 50, businessShareMinor: 0 });
    await t.prisma.dispute.create({ data: { orderId: lost.id, providerDisputeId: `dp_${randomUUID()}`, amountMinor: 1200, currency: 'AUD', reason: 'fraudulent', status: DisputeStatus.LOST, providerStatus: 'lost', openedAt: mel(21, 10), closedAt: mel(25, 10) } });
    const account = await t.prisma.payoutAccount.create({ data: { organisationId: orgId, provider: 'FAKE', providerAccountId: 'acct_1', country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true } });
    await t.prisma.payout.create({ data: { orderId: paid.id, kind: PayoutKind.PAYOUT, payoutAccountId: account.id, amountMinor: 920, currency: 'AUD', providerTransferId: 'tr_1', providerPayoutId: 'po_1', status: PayoutStatus.PAID, idempotencyKey: `payout:${paid.id}` } });

    const res = (await get(`/savers/payments?${NOV}`).expect(200)).body;
    const row = (id: string) => res.rows.find((r: { orderId: string }) => r.orderId === id);
    expect(row(processing.publicId)).toMatchObject({ status: 'PROCESSING', grossMinor: 1200, feeMinor: 50, commissionMinor: 230, adjustmentsMinor: 0, netMinor: 920, payoutRef: null });
    expect(row(paid.publicId)).toMatchObject({ status: 'PAID', netMinor: 920, payoutRef: 'po_1' });
    expect(row(failed.publicId)).toMatchObject({ status: 'FAILED', netMinor: 920 });
    expect(row(partial.publicId)).toMatchObject({ status: 'PARTIALLY_REFUNDED', grossMinor: 1200, adjustmentsMinor: -600, feeMinor: 50, commissionMinor: 110, netMinor: 440 });
    expect(row(full.publicId)).toMatchObject({ status: 'REFUNDED', adjustmentsMinor: -1200, feeMinor: 50, commissionMinor: 0, netMinor: -50 });
    expect(row(lost.publicId)).toMatchObject({ status: 'ADJUSTED', adjustmentsMinor: -1200, feeMinor: 0, commissionMinor: 0, netMinor: 0 });
    for (const r of res.rows) expect(r.grossMinor + r.adjustmentsMinor - r.feeMinor - r.commissionMinor).toBe(r.netMinor);
    expect(res.netEarningsMinor).toBe(920 * 3 + 440 - 50);
    recordFixture('business/payments.json', res, 'response200');
  });

  it('R-RPT-05: refunds are spread over an order\'s lines exactly; partially refunded orders stay sold', async () => {
    const bagL = await listing({ kind: ProductKind.BAG, saverPriceMinor: 800, referencePriceMinor: 2400, collectionStart: mel(18, 15), collectionEnd: mel(18, 17) });
    const itemL = await listing({ kind: ProductKind.ITEM, saverPriceMinor: 400, referencePriceMinor: 1200, collectionStart: mel(18, 15), collectionEnd: mel(18, 17) });
    const o = await order({ listing: bagL, purchaserId: await consumer(), refundedMinor: 500, refundState: OrderRefundState.PARTIAL });
    await t.prisma.saversOrder.update({ where: { id: o.id }, data: { grossMinor: 1200 } });
    await t.prisma.saversOrderLine.create({
      data: { orderId: o.id, listingId: itemL.id, name: itemL.name, kind: ProductKind.ITEM, foodType: FoodType.READY_TO_EAT, categoryKey: 'BAKERY', quantity: 1, unitPriceMinor: 400, referencePriceMinor: 1200, foodDateType: FoodDateType.BEST_BEFORE },
    });
    // 700 left: bag 800 × 700 / 1200 = 466 (+1 remainder on the first line) = 467, item 233
    const types = (await get(`/savers/insights/types?${NOV}`).expect(200)).body;
    expect([types.bags.salesMinor, types.items.salesMinor]).toEqual([467, 233]);
    expect([types.bags.sold, types.items.sold]).toEqual([1, 1]);
    expect((await get(`/savers/insights/overview?${NOV}`).expect(200)).body).toMatchObject({ salesMinor: 700, soldUnits: 2, retailValueSoldMinor: 3600 });
    expect((await get(`/savers/insights/overview?kind=ITEM&${NOV}`).expect(200)).body).toMatchObject({ salesMinor: 233, soldUnits: 1 });
  });

  it('R-RPT-11: periods and day buckets follow the site timezone', async () => {
    // 30 Nov 23:30 in Melbourne = 30 Nov 12:30Z: November. 1 Dec 00:30 in Melbourne = 30 Nov 13:30Z: December.
    const late = await listing({ quantityTotal: 3, collectionStart: new Date('2026-11-30T12:30:00Z'), collectionEnd: new Date('2026-11-30T12:50:00Z') });
    const next = await listing({ quantityTotal: 7, collectionStart: new Date('2026-11-30T13:30:00Z'), collectionEnd: new Date('2026-11-30T13:50:00Z') });
    await order({ listing: late, purchaserId: await consumer() });
    await order({ listing: next, purchaserId: await consumer() });
    expect((await get(`/savers/insights/overview?${NOV}`).expect(200)).body).toMatchObject({ listedUnits: 3, soldUnits: 1 });
    expect((await get(`/savers/insights/overview?from=2026-12-01&to=2026-12-01`).expect(200)).body).toMatchObject({ listedUnits: 7, soldUnits: 1 });
    const day = (await get(`/savers/insights/sales-activity?${NOV}&view=DAY`).expect(200)).body;
    expect(day.rows.find((r: { key: string }) => r.key === 'MON')).toMatchObject({ listed: 3, sold: 1 });
    // Validation
    await get('/savers/insights/overview?from=2026-12-01&to=2026-11-01').expect(400);
    await get('/savers/insights/overview?from=2025-01-01&to=2026-11-30').expect(400);
    await get('/savers/insights/overview?from=2026-02-31&to=2026-03-01').expect(400);
    await get('/savers/insights/overview?siteId=abc').expect(400);
    await get("/savers/insights/overview?categoryKey=BAKERY'--").expect(400);
  });

  it('roles and scope: staff 403, site admin own site only, other org → 404, charity 404, flag off → 404', async () => {
    const other = (await createSite(t.prisma, orgId, { name: 'Richmond', marketCode: 'AU', timezone: 'Australia/Melbourne', postcode: '3121' })).id;
    await t.app.get(MarketSettingsService).invalidateSite(other);
    const here = await listing({ quantityTotal: 4, collectionStart: mel(9, 15), collectionEnd: mel(9, 17) });
    const there = await listing({ siteId: other, quantityTotal: 6, collectionStart: mel(9, 15), collectionEnd: mel(9, 17) });
    await order({ listing: here, purchaserId: await consumer() });
    await order({ listing: there, purchaserId: await consumer(), quantity: 2 });

    const member = async (siteRole: SiteRole, site: number) => {
      const u = await createUser(t.prisma);
      await t.prisma.orgMemeberShip.create({ data: { userId: u.id, organisationId: orgId, orgRole: OrgRole.ORG_MEMBER } });
      await t.prisma.siteAccess.create({ data: { userId: u.id, organisationId: orgId, siteId: site, siteRole, grantedBy: ownerId } });
      return t.token({ sub: u.id, orgId, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.ORG_MEMBER, siteId: site, siteRole });
    };
    const staff = await member(SiteRole.STAFF, siteId);
    await get(`/savers/insights/overview?${NOV}`, staff).expect(403);
    await get(`/savers/payments?${NOV}`, staff).expect(403);

    const admin = await member(SiteRole.SITE_ADMIN, siteId);
    expect((await get(`/savers/insights/overview?${NOV}`, admin).expect(200)).body).toMatchObject({ listedUnits: 4, soldUnits: 1 });
    expect((await get(`/savers/payments?${NOV}`, admin).expect(200)).body.rows).toHaveLength(1);
    const out = await get(`/savers/insights/overview?siteId=${other}&${NOV}`, admin).expect(404);
    expect(out.body.code).toBe('SAVERS_FORBIDDEN_SITE');

    expect((await get(`/savers/insights/overview?${NOV}`).expect(200)).body).toMatchObject({ listedUnits: 10, soldUnits: 3 });
    expect((await get(`/savers/insights/overview?siteId=${other}&${NOV}`).expect(200)).body).toMatchObject({ listedUnits: 6, soldUnits: 2 });
    // state from postcode: both VIC; NSW has none
    expect((await get(`/savers/insights/overview?state=VIC&${NOV}`).expect(200)).body).toMatchObject({ listedUnits: 10 });
    expect((await get(`/savers/insights/overview?state=NSW&${NOV}`).expect(200)).body).toMatchObject({ listedUnits: 0, salesMinor: 0 });

    // Another organisation's site is not found; its data never leaks.
    const foreignOrg = await createOrganisation(t.prisma, { region: 'AU' });
    const foreignSite = (await createSite(t.prisma, foreignOrg.id, { marketCode: 'AU' })).id;
    expect((await get(`/savers/insights/overview?siteId=${foreignSite}&${NOV}`).expect(404)).body.code).toBe('SAVERS_FORBIDDEN_SITE');

    // Non-enterprise org passing a structure filter.
    expect((await get(`/savers/insights/overview?groupId=1&${NOV}`).expect(400)).body.code).toBe('SAVERS_ENTERPRISE_ONLY');

    // Charities never see Savers.
    const charity = t.token({ sub: ownerId, orgId, orgType: OrgType.CHARITY, orgRole: OrgRole.SUPER_ADMIN });
    await get(`/savers/insights/overview?${NOV}`, charity).expect(404);
    await http().get(`/api/v1/savers/insights/overview?${NOV}`).expect(401);
    process.env.SAVERS_ENABLED = 'false';
    await get(`/savers/insights/overview?${NOV}`).expect(404);
  });

  it('R-RPT-14: structure filters on snapshots — per-group totals sum to the enterprise total, history stays, ids checked', async () => {
    const plan = await t.prisma.subscriptionPlan.upsert({
      where: { name: ENTERPRISE_PLAN_NAME },
      create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: BillingModule.COMPLETE, scope: PlanScope.MULTI },
      update: {},
    });
    await t.prisma.orgSubscription.create({ data: { organisationId: orgId, planId: plan.id, status: SubscriptionStatus.ACTIVE } });
    await t.prisma.organisation.update({ where: { id: orgId }, data: { organizationType: OrgType.BUSINESS_MULTI } });
    const g1 = await t.prisma.enterpriseGroup.create({ data: { organisationId: orgId, name: 'North' } });
    const g2 = await t.prisma.enterpriseGroup.create({ data: { organisationId: orgId, name: 'South' } });
    const clusters = [
      await t.prisma.cluster.create({ data: { organisationId: orgId, groupId: g1.id, name: 'N1' } }),
      await t.prisma.cluster.create({ data: { organisationId: orgId, groupId: g1.id, name: 'N2' } }),
      await t.prisma.cluster.create({ data: { organisationId: orgId, groupId: g2.id, name: 'S1' } }),
      await t.prisma.cluster.create({ data: { organisationId: orgId, groupId: g2.id, name: 'S2' } }),
    ];
    const sites = [siteId];
    for (let i = 1; i < 4; i++) sites.push((await createSite(t.prisma, orgId, { name: `Site ${i}`, marketCode: 'AU', timezone: 'Australia/Melbourne' })).id);
    for (let i = 0; i < 4; i++) {
      const group = i < 2 ? g1 : g2;
      await t.app.get(MarketSettingsService).invalidateSite(sites[i]);
      await t.prisma.groupSite.create({ data: { groupId: group.id, siteId: sites[i], organisationId: orgId, assignedBy: ownerId } });
      await t.prisma.clusterSite.create({ data: { clusterId: clusters[i].id, siteId: sites[i], assignedBy: ownerId } });
      const l = await listing({ siteId: sites[i], quantityTotal: 10, snapshotGroupId: group.id, snapshotClusterId: clusters[i].id, collectionStart: mel(12, 15), collectionEnd: mel(12, 17) });
      await order({ listing: l, purchaserId: await consumer(), quantity: i + 1 });
    }
    const ent = t.token({ sub: ownerId, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN });
    const ov = async (q: string) => (await get(`/savers/insights/overview?${NOV}${q}`, ent).expect(200)).body as { soldUnits: number; salesMinor: number; netEarningsMinor: number };
    const all = await ov('');
    const north = await ov(`&groupId=${g1.id}`);
    const south = await ov(`&groupId=${g2.id}`);
    expect(north.soldUnits + south.soldUnits).toBe(all.soldUnits);
    expect(north.salesMinor + south.salesMinor).toBe(all.salesMinor);
    expect(north.netEarningsMinor + south.netEarningsMinor).toBe(all.netEarningsMinor);
    expect([north.soldUnits, south.soldUnits]).toEqual([3, 7]);
    const perCluster = await Promise.all(clusters.map((c) => ov(`&clusterId=${c.id}`)));
    expect(perCluster.map((c) => c.soldUnits)).toEqual([1, 2, 3, 4]);

    // Moving site 0 to South later keeps its order in North.
    await t.prisma.groupSite.update({ where: { siteId: sites[0] }, data: { groupId: g2.id } });
    expect((await ov(`&groupId=${g1.id}`)).soldUnits).toBe(3);

    // Another organisation's group → 404.
    const foreign = await createOrganisation(t.prisma, { region: 'AU' });
    const fg = await t.prisma.enterpriseGroup.create({ data: { organisationId: foreign.id, name: 'Theirs' } });
    await get(`/savers/insights/overview?groupId=${fg.id}&${NOV}`, ent).expect(404);
    await get(`/savers/payments?territoryId=999999&${NOV}`, ent).expect(404);

    // A group admin only sees their reach, even with a filter wider than it.
    const ga = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: ga.id, organisationId: orgId, orgRole: OrgRole.ORG_MEMBER, enterpriseRole: EnterpriseRole.GROUP_ADMIN } });
    await t.prisma.userScope.create({ data: { userId: ga.id, organisationId: orgId, scopeType: 'GROUP', scopeId: g1.id, grantedBy: ownerId } });
    const gaToken = t.token({ sub: ga.id, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.ORG_MEMBER, enterpriseRole: EnterpriseRole.GROUP_ADMIN });
    // Site 0 now belongs to South, so the group admin's reach is site 1 only.
    expect((await get(`/savers/insights/overview?${NOV}`, gaToken).expect(200)).body.soldUnits).toBe(2);
    expect((await get(`/savers/insights/overview?groupId=${g2.id}&${NOV}`, gaToken).expect(200)).body.soldUnits).toBe(0);
  });
});
