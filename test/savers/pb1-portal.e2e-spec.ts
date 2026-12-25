/**
 * PB1 over HTTP against the local test DB: portal D-tab endpoints (CONTRACT B.7) on top of S12's InsightsQuery —
 * D01 outcomes and needs attention, D03 sites (multi-site only), `prior`, structure filters, CSV exports (CSV totals =
 * JSON totals, R-RPT-10), and the product CSV import (CONTRACT B.2). E16 is S12's illustrative dashboard.
 */
import { randomUUID } from 'crypto';
import {
  BillingModule,
  FoodDateType,
  FulfilmentType,
  ModuleKey,
  OrderPayoutState,
  OrderRefundState,
  OrgRole,
  OrgType,
  OutcomePathway,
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
import { parseCsv } from '../../src/modules/savers/insights/csv';
import { ProductImportService } from '../../src/modules/savers/products/import/product-import.service';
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

describe('PB1 portal insights, exports and product import over HTTP (local test DB)', () => {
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

  const csvOf = async (path: string, token = owner) => {
    const res = await http().get(`/api/v1${path}`).set(as(token)).buffer(true).parse((r, cb) => {
      let data = '';
      r.setEncoding('utf8');
      r.on('data', (c: string) => (data += c));
      r.on('end', () => cb(null, data));
    });
    return res as unknown as { status: number; body: string; headers: Record<string, string> };
  };
  const metricsOf = (text: string) => Object.fromEntries(parseCsv(text).map((r) => [r.metric, r.value]));
  const sum = (rows: Record<string, string>[], k: string) => rows.reduce((a, r) => a + Number(r[k]), 0);

  const outcome = async (pathway: OutcomePathway, kg: number, root: SaversListing, occurredAt: Date) =>
    t.prisma.foodOutcome.create({
      data: {
        module: ModuleKey.SAVERS,
        pathway,
        siteId: root.siteId,
        organisationId: root.organisationId,
        sourceType: 'TEST',
        sourceId: randomUUID(),
        rootListingId: root.id,
        units: Math.max(1, Math.round(kg)),
        weightKg: new Prisma.Decimal(kg),
        weightBasis: WeightBasis.MEASURED,
        occurredAt,
      },
    });

  const secondSite = async (name = 'Richmond', postcode = '3121') => {
    const id = (await createSite(t.prisma, orgId, { name, marketCode: 'AU', timezone: 'Australia/Melbourne', postcode })).id;
    await t.app.get(MarketSettingsService).invalidateSite(id);
    return id;
  };

  const member = async (siteRole: SiteRole, site: number) => {
    const u = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: u.id, organisationId: orgId, orgRole: OrgRole.ORG_MEMBER } });
    await t.prisma.siteAccess.create({ data: { userId: u.id, organisationId: orgId, siteId: site, siteRole, grantedBy: ownerId } });
    return t.token({ sub: u.id, orgId, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.ORG_MEMBER, siteId: site, siteRole });
  };

  it('E16 on the D-tabs: outcomes, sites and `prior` equal the B17 totals; exports equal the JSON', async () => {
    const { fresh, bakery } = await e16();
    const richmond = await secondSite();
    await outcome(OutcomePathway.SOLD_TO_CONSUMER, 20, fresh, mel(2, 16));
    await outcome(OutcomePathway.DISCARDED, 2, bakery, mel(3, 18));
    await outcome(OutcomePathway.WITHDRAWN_TO_RETAIL, 1, bakery, mel(3, 18));
    await outcome(OutcomePathway.NO_SHOW, 4, bakery, mel(3, 18));

    const overview = (await get(`/savers/insights/overview?${NOV}`).expect(200)).body;
    const outcomes = (await get(`/savers/insights/outcomes?${NOV}`).expect(200)).body;
    expect(outcomes).toEqual({ soldToCustomersKg: 20, soldToBusinessesKg: 0, donatedKg: 14, mfcRecordedKg: 3 });
    expect(outcomes.donatedKg).toBe(overview.donatedKg);
    recordFixture('business/insights-outcomes.json', outcomes, 'response200');

    const sites = (await get(`/savers/insights/sites?${NOV}`).expect(200)).body;
    expect(sites.rows).toEqual([
      {
        siteId,
        siteName: 'Melbourne',
        state: 'VIC',
        groupName: null,
        clusterName: null,
        territoryName: null,
        salesMinor: 48000,
        unitsSold: 80,
        sellThroughPct: 80,
        // 68 collected, 4 no-shows
        collectedPct: 94,
        foodSavedKg: 20,
        donatedKg: 14,
        netEarningsMinor: 36800,
      },
      expect.objectContaining({ siteId: richmond, siteName: 'Richmond', state: 'VIC', salesMinor: 0, unitsSold: 0, sellThroughPct: 0, collectedPct: 0, netEarningsMinor: 0 }),
    ]);
    expect(sites.summary).toMatchObject({ sitesSold: 1, sitesDonated: 1, topSite: { name: 'Melbourne', salesMinor: 48000 }, lowestSellThroughSite: { name: 'Melbourne', sellThroughPct: 80 } });
    // D-tab totals = B17 totals
    const total = (k: string) => sites.rows.reduce((a: number, r: Record<string, number>) => a + r[k], 0);
    expect([total('salesMinor'), total('unitsSold'), total('netEarningsMinor'), total('donatedKg')]).toEqual([
      overview.salesMinor,
      overview.soldUnits,
      overview.netEarningsMinor,
      overview.donatedKg,
    ]);
    recordFixture('business/insights-sites.json', sites, 'response200');

    // prior=true: the previous 30 days (2–31 Oct): the October bag, 24 collected + 1 no-show.
    const withPrior = (await get(`/savers/insights/overview?${NOV}&prior=true`).expect(200)).body;
    expect(withPrior).toEqual({ ...overview, prior: expect.objectContaining({ listedUnits: 40, soldUnits: 25, salesMinor: 25 * 800, donatedKg: 5 }) });
    recordFixture('business/insights-overview-prior.json', withPrior, 'response200');
    expect((await get(`/savers/insights/outcomes?${NOV}&prior=true`).expect(200)).body.prior).toEqual({ soldToCustomersKg: 0, soldToBusinessesKg: 0, donatedKg: 5, mfcRecordedKg: 0 });
    const paymentsPrior = (await get(`/savers/payments?${NOV}&prior=true&pageSize=1`).expect(200)).body;
    expect(paymentsPrior.prior).toEqual({ netEarningsMinor: expect.any(Number), totals: expect.objectContaining({ grossMinor: 25 * 800 }), donatedBySavefulMinor: expect.any(Number) });
    expect((await get(`/savers/insights/donations?${NOV}&prior=true`).expect(200)).body.prior).toEqual({ totalKg: 5, completedCount: 1 });
    expect((await get(`/savers/insights/customers?${NOV}&prior=true`).expect(200)).body.prior).toMatchObject({ uniqueBuyers: 25 });
    const sitesPrior = (await get(`/savers/insights/sites?${NOV}&prior=true`).expect(200)).body.prior;
    expect(sitesPrior.rows.find((r: { siteId: number }) => r.siteId === siteId)).toMatchObject({ unitsSold: 25 });
    // Without prior=true there is no prior key.
    expect(overview.prior).toBeUndefined();

    // Exports: same numbers as the JSON.
    const ov = await csvOf(`/savers/insights/overview/export.csv?${NOV}`);
    expect(ov.status).toBe(200);
    expect(ov.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(ov.headers['content-disposition']).toBe('attachment; filename="saveful-savers-overview-2026-11-01-2026-11-30.csv"');
    expect(ov.body.startsWith('\uFEFF# Saveful Savers export · from=2026-11-01 · to=2026-11-30')).toBe(true);
    const m = metricsOf(ov.body);
    expect(Number(m.salesMinor)).toBe(overview.salesMinor);
    expect(Number(m.netEarningsMinor)).toBe(overview.netEarningsMinor);
    expect(m.topSellers).toBe(overview.topSellers.join('; '));

    expect(metricsOf((await csvOf(`/savers/insights/outcomes/export.csv?${NOV}`)).body)).toEqual({ soldToCustomersKg: '20', soldToBusinessesKg: '0', donatedKg: '14', mfcRecordedKg: '3' });

    const siteCsv = parseCsv((await csvOf(`/savers/insights/sites/export.csv?${NOV}`)).body);
    expect(siteCsv).toHaveLength(2);
    expect(sum(siteCsv, 'salesMinor')).toBe(overview.salesMinor);
    expect(sum(siteCsv, 'netEarningsMinor')).toBe(overview.netEarningsMinor);

    const pay = await csvOf(`/savers/payments/export.csv?${NOV}`);
    expect(pay.headers['content-disposition']).toBe('attachment; filename="saveful-savers-payments-2026-11-01-2026-11-30.csv"');
    const payRows = parseCsv(pay.body);
    const payJson = (await get(`/savers/payments?${NOV}`).expect(200)).body;
    expect(payRows).toHaveLength(payJson.pagination.total);
    expect([sum(payRows, 'grossMinor'), sum(payRows, 'feeMinor'), sum(payRows, 'commissionMinor'), -sum(payRows, 'adjustmentsMinor'), sum(payRows, 'netMinor')]).toEqual([
      payJson.totals.grossMinor,
      payJson.totals.feesMinor,
      payJson.totals.commissionMinor,
      payJson.totals.refundsMinor,
      payJson.totals.netMinor,
    ]);
    expect(payRows[0].lines).toMatch(/ × \d+$/);
    expect(pay.body).not.toMatch(/usr_/);
    expect(parseCsv((await csvOf(`/savers/payments/export.csv?${NOV}&status=REFUNDED`)).body)).toHaveLength(1);

    const cust = metricsOf((await csvOf(`/savers/insights/customers/export.csv?${NOV}`)).body);
    expect(cust).toMatchObject({ uniqueBuyers: '60', firstTimeCount: '36', repeatCount: '24', avgPurchasesPerBuyer: '1.2' });

    const don = parseCsv((await csvOf(`/savers/insights/donations/export.csv?${NOV}`)).body);
    expect(don).toHaveLength(3);
    expect(sum(don, 'weightKg')).toBe(14);

    const lst = parseCsv((await csvOf(`/savers/insights/listings/export.csv?${NOV}`)).body);
    expect(lst).toHaveLength(4);
    expect(sum(lst, 'listed')).toBe(overview.listedUnits);

    await get(`/savers/insights/everything/export.csv?${NOV}`).expect(404);
    await get(`/savers/insights/sites?${NOV}&sort=NAME`).expect(400);
  });

  it('R-RPT-10: a customers export of fewer than 5 buyers withholds the breakdown; single-site org → 403 SAVERS_MULTI_SITE_ONLY', async () => {
    const l = await listing({ quantityTotal: 10, collectionStart: mel(9, 15), collectionEnd: mel(9, 17) });
    for (let i = 0; i < 3; i++) await order({ listing: l, purchaserId: await consumer() });
    const text = (await csvOf(`/savers/insights/customers/export.csv?${NOV}`)).body;
    expect(parseCsv(text)).toEqual([{ metric: 'uniqueBuyers', value: '3' }]);
    expect(text).toContain('withheld=fewer than 5 buyers');

    const res = await get(`/savers/insights/sites?${NOV}`).expect(403);
    expect(res.body.code).toBe('SAVERS_MULTI_SITE_ONLY');
    expect((await csvOf(`/savers/insights/sites/export.csv?${NOV}`)).status).toBe(403);
    // The other D-tabs work for one site.
    await get(`/savers/insights/outcomes?${NOV}`).expect(200);
    await get(`/savers/insights/needs-attention`).expect(200);
  });

  it('D03 sort order and SITE_ADMIN scoping (own sites only, another site 404, staff 403)', async () => {
    const b = await secondSite('Brighton', '3186');
    const c = await secondSite('Carlton', '3053');
    // A: 10 listed, 8 sold at $6 (no food saved); B: 4 listed, 4 sold at $6, 1 kg saved; C: 20 listed, 10 sold at $6, 5 kg saved
    const la = await listing({ quantityTotal: 10, collectionStart: mel(9, 15), collectionEnd: mel(9, 17) });
    const lb = await listing({ siteId: b, quantityTotal: 4, collectionStart: mel(9, 15), collectionEnd: mel(9, 17) });
    const lc = await listing({ siteId: c, quantityTotal: 20, collectionStart: mel(9, 15), collectionEnd: mel(9, 17) });
    for (const [l, q] of [
      [la, 8],
      [lb, 4],
      [lc, 10],
    ] as const)
      await order({ listing: l, purchaserId: await consumer(), quantity: q });
    await outcome(OutcomePathway.SOLD_TO_CONSUMER, 1, lb, mel(9, 16));
    await outcome(OutcomePathway.SOLD_TO_CONSUMER, 5, lc, mel(9, 16));

    const names = async (q: string, token = owner) => (await get(`/savers/insights/sites?${NOV}${q}`, token).expect(200)).body.rows.map((r: { siteName: string }) => r.siteName);
    expect(await names('')).toEqual(['Carlton', 'Melbourne', 'Brighton']);
    expect(await names('&sort=SALES')).toEqual(['Carlton', 'Melbourne', 'Brighton']);
    expect(await names('&sort=SELL_THROUGH')).toEqual(['Brighton', 'Melbourne', 'Carlton']);
    expect(await names('&sort=FOOD_SAVED')).toEqual(['Carlton', 'Brighton', 'Melbourne']);
    expect(parseCsv((await csvOf(`/savers/insights/sites/export.csv?${NOV}&sort=SELL_THROUGH`)).body).map((r) => r.siteName)).toEqual(['Brighton', 'Melbourne', 'Carlton']);
    const summary = (await get(`/savers/insights/sites?${NOV}`).expect(200)).body.summary;
    expect(summary).toMatchObject({ collectedPct: expect.any(Number), sitesSold: 3, sitesDonated: 0, topSite: { name: 'Carlton', salesMinor: 6000 }, lowestSellThroughSite: { name: 'Carlton', sellThroughPct: 50 } });

    const admin = await member(SiteRole.SITE_ADMIN, b);
    expect(await names('', admin)).toEqual(['Brighton']);
    expect((await get(`/savers/insights/sites?siteId=${c}&${NOV}`, admin).expect(404)).body.code).toBe('SAVERS_FORBIDDEN_SITE');
    expect((await get(`/savers/insights/outcomes?${NOV}`, admin).expect(200)).body.soldToCustomersKg).toBe(1);
    expect((await csvOf(`/savers/insights/overview/export.csv?siteId=${c}&${NOV}`, admin)).status).toBe(404);
    const staff = await member(SiteRole.STAFF, b);
    await get(`/savers/insights/sites?${NOV}`, staff).expect(403);
    await get(`/savers/insights/outcomes?${NOV}`, staff).expect(403);
    await get(`/savers/insights/needs-attention`, staff).expect(403);
    expect((await csvOf(`/savers/payments/export.csv?${NOV}`, staff)).status).toBe(403);
    await http().get(`/api/v1/savers/payments/export.csv?${NOV}`).expect(401);
  });

  it('D01 needs attention: counts as of now, in scope', async () => {
    const other = await secondSite();
    // In the window now (NOW = 1 Dec 00:00Z): one paid order not collected yet; one already collected.
    const open = await listing({ quantityTotal: 10, quantitySold: 2, collectionStart: new Date('2026-11-30T23:00:00Z'), collectionEnd: new Date('2026-12-01T01:00:00Z') });
    await order({ listing: open, purchaserId: await consumer(), status: SaversOrderStatus.AWAITING_COLLECTION });
    await order({ listing: open, purchaserId: await consumer(), status: SaversOrderStatus.COLLECTED });
    // Window not open yet: not awaiting collection now.
    const later = await listing({ quantityTotal: 3, collectionStart: new Date('2026-12-01T05:00:00Z'), collectionEnd: new Date('2026-12-01T07:00:00Z') });
    await order({ listing: later, purchaserId: await consumer(), status: SaversOrderStatus.PAID });
    // `open` ends within 2 h with 8 left; a sold-out one does not count; a LIVE one ending tomorrow does not count.
    await listing({ quantityTotal: 2, quantitySold: 2, collectionStart: new Date('2026-11-30T23:00:00Z'), collectionEnd: new Date('2026-12-01T01:30:00Z') });
    // Ended with food left (yesterday), ended with none left, ended 10 days ago (out of the look-back).
    await listing({ status: 'ENDED', quantityTotal: 5, quantitySold: 3, collectionStart: new Date('2026-11-30T03:00:00Z'), collectionEnd: new Date('2026-11-30T05:00:00Z') });
    await listing({ status: 'ENDED', quantityTotal: 5, quantitySold: 3, quantityWithdrawn: 2, collectionStart: new Date('2026-11-30T03:00:00Z'), collectionEnd: new Date('2026-11-30T05:00:00Z') });
    await listing({ status: 'ENDED', quantityTotal: 5, collectionStart: new Date('2026-11-20T03:00:00Z'), collectionEnd: new Date('2026-11-20T05:00:00Z') });
    // Failed payout, and two issues (one waiting for the business, one with Saveful).
    const past = await listing({ status: 'ENDED', quantityTotal: 2, quantitySold: 2, collectionStart: mel(20, 15), collectionEnd: mel(20, 17) });
    const failed = await order({ listing: past, purchaserId: await consumer(), payoutState: OrderPayoutState.FAILED });
    const other1 = await order({ listing: past, purchaserId: await consumer() });
    for (const [o, status] of [
      [failed, 'AWAITING_BUSINESS'],
      [other1, 'AWAITING_ADMIN'],
    ] as const) {
      await t.prisma.supportIssue.create({ data: { orderId: o.id, consumerId: o.purchaserId, organisationId: orgId, siteId, reason: 'MISSING_ITEMS', details: 'Missing a roll', status } });
    }
    // Another site's live listing ending soon, for scope checks.
    await listing({ siteId: other, quantityTotal: 4, collectionStart: new Date('2026-11-30T23:00:00Z'), collectionEnd: new Date('2026-12-01T00:45:00Z') });

    const all = (await get('/savers/insights/needs-attention').expect(200)).body;
    expect(all).toEqual({ awaitingCollectionNow: 1, listingsEndingWithStock: 2, leftoverNotDonated: 1, failedPayouts: 1, issuesToReply: 1 });
    recordFixture('business/insights-needs-attention.json', all, 'response200');
    expect((await get(`/savers/insights/needs-attention?siteId=${other}`).expect(200)).body).toEqual({
      awaitingCollectionNow: 0,
      listingsEndingWithStock: 1,
      leftoverNotDonated: 0,
      failedPayouts: 0,
      issuesToReply: 0,
    });
    // An hour and a half later `open` has ended for selling and the other site's listing too.
    t.clock.at = new Date('2026-12-01T01:20:00Z');
    expect((await get('/savers/insights/needs-attention').expect(200)).body).toMatchObject({ awaitingCollectionNow: 0, listingsEndingWithStock: 0 });
  });

  it('R-RPT-14 on the D-tabs: group filters on outcomes, sites, needs attention and exports sum to the total; foreign ids 404', async () => {
    const plan = await t.prisma.subscriptionPlan.upsert({
      where: { name: ENTERPRISE_PLAN_NAME },
      create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: BillingModule.COMPLETE, scope: PlanScope.MULTI },
      update: {},
    });
    await t.prisma.orgSubscription.create({ data: { organisationId: orgId, planId: plan.id, status: SubscriptionStatus.ACTIVE } });
    await t.prisma.organisation.update({ where: { id: orgId }, data: { organizationType: OrgType.BUSINESS_MULTI } });
    const g1 = await t.prisma.enterpriseGroup.create({ data: { organisationId: orgId, name: 'North' } });
    const g2 = await t.prisma.enterpriseGroup.create({ data: { organisationId: orgId, name: 'South' } });
    const territory = await t.prisma.territory.create({ data: { organisationId: orgId, name: 'Victoria' } });
    const sites = [siteId, await secondSite('Site 1', '3000'), await secondSite('Site 2', '3000'), await secondSite('Site 3', '3000')];
    for (let i = 0; i < 4; i++) {
      const group = i < 2 ? g1 : g2;
      await t.prisma.groupSite.create({ data: { groupId: group.id, siteId: sites[i], organisationId: orgId, assignedBy: ownerId } });
      if (i === 0) await t.prisma.territorySite.create({ data: { territoryId: territory.id, siteId: sites[i], assignedBy: ownerId } });
      const l = await listing({ siteId: sites[i], quantityTotal: 10, snapshotGroupId: group.id, snapshotTerritoryId: i === 0 ? territory.id : null, collectionStart: mel(12, 15), collectionEnd: mel(12, 17) });
      await order({ listing: l, purchaserId: await consumer(), quantity: i + 1, payoutState: i === 3 ? OrderPayoutState.FAILED : undefined });
      await outcome(OutcomePathway.DONATED, i + 1, l, mel(12, 18));
    }
    const ent = t.token({ sub: ownerId, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN });
    const body = async (path: string) => (await get(`${path}${path.includes('?') ? '&' : '?'}${NOV}`, ent).expect(200)).body;
    const [allO, n1, s2] = await Promise.all([body('/savers/insights/outcomes'), body(`/savers/insights/outcomes?groupId=${g1.id}`), body(`/savers/insights/outcomes?groupId=${g2.id}`)]);
    expect([n1.donatedKg, s2.donatedKg, allO.donatedKg]).toEqual([3, 7, 10]);

    const allS = await body('/savers/insights/sites');
    const northS = await body(`/savers/insights/sites?groupId=${g1.id}`);
    const southS = await body(`/savers/insights/sites?groupId=${g2.id}`);
    expect(northS.rows.map((r: { siteId: number }) => r.siteId).sort()).toEqual([sites[0], sites[1]].sort());
    const s = (rows: Record<string, number>[], k: string) => rows.reduce((a, r) => a + r[k], 0);
    expect(s(northS.rows, 'salesMinor') + s(southS.rows, 'salesMinor')).toBe(s(allS.rows, 'salesMinor'));
    expect(s(northS.rows, 'netEarningsMinor') + s(southS.rows, 'netEarningsMinor')).toBe(s(allS.rows, 'netEarningsMinor'));
    expect(allS.rows.find((r: { siteId: number }) => r.siteId === siteId)).toMatchObject({ groupName: 'North', territoryName: 'Victoria', clusterName: null });
    expect((await body(`/savers/insights/sites?territoryId=${territory.id}`)).rows.map((r: { siteId: number }) => r.siteId)).toEqual([siteId]);

    expect((await body(`/savers/insights/needs-attention?groupId=${g2.id}`)).failedPayouts).toBe(1);
    expect((await body(`/savers/insights/needs-attention?groupId=${g1.id}`)).failedPayouts).toBe(0);

    const csvNet = async (q: string) => sum(parseCsv((await csvOf(`/savers/payments/export.csv?${NOV}${q}`, ent)).body), 'netMinor');
    expect((await csvNet(`&groupId=${g1.id}`)) + (await csvNet(`&groupId=${g2.id}`))).toBe(await csvNet(''));

    const foreign = await createOrganisation(t.prisma, { region: 'AU' });
    const fg = await t.prisma.enterpriseGroup.create({ data: { organisationId: foreign.id, name: 'Theirs' } });
    for (const path of ['/savers/insights/outcomes', '/savers/insights/sites', '/savers/insights/needs-attention']) {
      await get(`${path}?groupId=${fg.id}&${NOV}`, ent).expect(404);
    }
    expect((await csvOf(`/savers/insights/overview/export.csv?groupId=${fg.id}&${NOV}`, ent)).status).toBe(404);
  });

  describe('product CSV import (CONTRACT B.2)', () => {
    const HEADER = 'kind,name,description,category,foodType,referencePrice,saverPrice,netWeightKg,storage,allergens,dietary,sku,gtin,scope';
    const GOOD = [
      'BAG,Bakery Bag,"Today\'s bread, rolls and pastries",BAKERY,MIXED,24.00,8.00,1.5,AMBIENT,GLUTEN;EGG,VEGETARIAN,BB-1,,',
      'ITEM,Chicken Sandwich,Chicken and salad on sourdough,SANDWICHES_WRAPS,READY_TO_EAT,12,4.5,0.25,CHILLED,GLUTEN,,SW-1,9300000000007,ORG',
      'item,Orange Juice,Fresh orange juice 1 L,drinks,ready to eat,6.5,2,1,chilled,,vegan;gluten free,OJ-1,,',
    ];
    const BAD = [
      // saver price not below the normal price
      'ITEM,Muffin,Blueberry muffin,BAKERY,READY_TO_EAT,4,4,,AMBIENT,,,,,',
      // unknown category
      'BAG,Mystery Bag,Something,SURPRISE,MIXED,20,5,,AMBIENT,,,,,',
    ];
    const upload = (csv: string, token = owner, key?: string, site?: number) => {
      const req = http().post('/api/v1/savers/products/import').set(as(token)).attach('file', Buffer.from(csv, 'utf8'), 'products.csv');
      if (key) req.set('Idempotency-Key', key);
      if (site) req.field('siteId', String(site));
      return req;
    };
    const run = async () => {
      const ids = t.listingsQueue.imports;
      await t.app.get(ProductImportService).process(ids[ids.length - 1]);
    };

    it('3 good and 2 bad rows: 3 products, 2 errors with row numbers; the same key returns the same job', async () => {
      const csv = [HEADER, GOOD[0], BAD[0], GOOD[1], BAD[1], GOOD[2]].join('\r\n');
      const key = randomUUID();
      const res = await upload(csv, owner, key).expect(202);
      expect(res.body).toEqual({ jobId: expect.any(String) });
      recordFixture('business/products-import.json', res.body, 'response202');
      const queued = (await get(`/savers/products/import/${res.body.jobId}`).expect(200)).body;
      expect(queued).toMatchObject({ status: 'QUEUED', rowsTotal: 5, rowsOk: 0, rowsFailed: 0, errors: [] });
      await run();
      const done = (await get(`/savers/products/import/${res.body.jobId}`).expect(200)).body;
      expect(done).toEqual({
        jobId: res.body.jobId,
        status: 'COMPLETED',
        rowsTotal: 5,
        rowsOk: 3,
        rowsFailed: 2,
        errors: [
          { row: 3, field: 'saverPrice', code: 'SAVERS_INVALID_PRICE' },
          { row: 5, field: 'category', code: 'INVALID' },
        ],
        createdAt: expect.any(String),
        finishedAt: expect.any(String),
      });
      recordFixture('business/products-import-status.json', { ...done, jobId: '<jobId>', createdAt: '<iso>', finishedAt: '<iso>' }, 'response200');
      const products = await t.prisma.product.findMany({ where: { organisationId: orgId }, orderBy: { id: 'asc' } });
      expect(products.map((p) => [p.name, p.kind, p.scope, p.defaultReferencePriceMinor, p.defaultSaverPriceMinor])).toEqual([
        ['Bakery Bag', 'BAG', 'ORG', 2400, 800],
        ['Chicken Sandwich', 'ITEM', 'ORG', 1200, 450],
        ['Orange Juice', 'ITEM', 'ORG', 650, 200],
      ]);
      expect(products[0]).toMatchObject({ description: "Today's bread, rolls and pastries", allergens: ['GLUTEN', 'EGG'], dietary: ['VEGETARIAN'], foodType: 'MIXED' });
      expect(products[2]).toMatchObject({ categoryKey: 'DRINKS', dietary: ['VEGAN', 'GLUTEN_FREE'], storage: 'CHILLED' });
      // The stored file is cleared once the job has finished.
      expect((await t.prisma.productImportJob.findFirstOrThrow({ where: { publicId: res.body.jobId } })).csv).toBeNull();

      // Running the job again does nothing; the same key and file returns the same job; another file → 409.
      await run();
      expect(await t.prisma.product.count({ where: { organisationId: orgId } })).toBe(3);
      expect((await upload(csv, owner, key).expect(202)).body.jobId).toBe(res.body.jobId);
      expect((await upload([HEADER, GOOD[0]].join('\n'), owner, key).expect(409)).body.code).toBe('SAVERS_IDEMPOTENCY_CONFLICT');
    });

    it('rejects 2,001 rows, wrong columns, empty files and bad keys up front', async () => {
      const rows = Array.from({ length: 2001 }, (_, i) => `ITEM,Item ${i},Thing,BAKERY,READY_TO_EAT,4,2,,AMBIENT,,,,,`);
      expect((await upload([HEADER, ...rows].join('\n')).expect(400)).body.message).toMatch(/At most 2000 rows/);
      await upload(['kind,name', 'BAG,x'].join('\n')).expect(400);
      await upload(`${HEADER},extra\n${GOOD[0]},x`).expect(400);
      await upload(HEADER).expect(400);
      await upload([HEADER, GOOD[0]].join('\n'), owner, 'not-a-uuid').expect(400);
      await http().post('/api/v1/savers/products/import').set(as(owner)).expect(400);
      // 2,000 rows is fine.
      await upload([HEADER, ...rows.slice(0, 2000)].join('\n')).expect(202);
      expect(await t.prisma.productImportJob.count()).toBe(1);
    });

    it('roles: view-only 403, staff 403, site admin SITE rows at their site only, ORG rows head office only, other org 404', async () => {
      const other = await secondSite();
      const ea = await createUser(t.prisma);
      await t.prisma.orgMemeberShip.create({ data: { userId: ea.id, organisationId: orgId, orgRole: OrgRole.ORG_MEMBER, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN } });
      const viewer = t.token({ sub: ea.id, orgId, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.ORG_MEMBER, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN });
      expect((await upload([HEADER, GOOD[0]].join('\n'), viewer).expect(403)).body.code).toBe('SAVERS_VIEW_ONLY');

      const staff = await member(SiteRole.STAFF, siteId);
      await upload([HEADER, GOOD[0]].join('\n'), staff, undefined, siteId).expect(403);

      const admin = await member(SiteRole.SITE_ADMIN, siteId);
      // ORG rows (scope ORG, or empty without siteId) need head office.
      await upload([HEADER, GOOD[1]].join('\n'), admin, undefined, siteId).expect(403);
      await upload([HEADER, GOOD[0]].join('\n'), admin).expect(403);
      expect((await upload([HEADER, GOOD[0]].join('\n'), admin, undefined, other).expect(404)).body.code).toBe('SAVERS_FORBIDDEN_SITE');
      const ok = await upload([HEADER, GOOD[0], GOOD[2]].join('\n'), admin, undefined, siteId).expect(202);
      await run();
      expect((await get(`/savers/products/import/${ok.body.jobId}`, admin).expect(200)).body).toMatchObject({ status: 'COMPLETED', rowsOk: 2 });
      expect(await t.prisma.product.count({ where: { organisationId: orgId, scope: 'SITE', siteId } })).toBe(2);
      // Another site's admin, staff and another organisation cannot see the job.
      await get(`/savers/products/import/${ok.body.jobId}`, await member(SiteRole.SITE_ADMIN, other)).expect(404);
      await get(`/savers/products/import/${ok.body.jobId}`, staff).expect(403);
      const foreign = await createOrganisation(t.prisma, { region: 'AU' });
      const fu = await createUser(t.prisma);
      await t.prisma.orgMemeberShip.create({ data: { userId: fu.id, organisationId: foreign.id, orgRole: OrgRole.SUPER_ADMIN } });
      await createSite(t.prisma, foreign.id, { marketCode: 'AU' });
      const ft = t.token({ sub: fu.id, orgId: foreign.id, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.SUPER_ADMIN });
      await get(`/savers/products/import/${ok.body.jobId}`, ft).expect(404);
      await get('/savers/products/import/unknown', owner).expect(404);
    });

    it('a lost or stalled job is picked up by the sweep and continues where it stopped', async () => {
      const csv = [HEADER, GOOD[0], GOOD[1], GOOD[2]].join('\n');
      const res = await upload(csv).expect(202);
      const job = await t.prisma.productImportJob.findFirstOrThrow({ where: { publicId: res.body.jobId } });
      // A worker created row 1, then died.
      await t.app.get(ProductImportService).process(job.id);
      await t.prisma.productImportJob.update({ where: { id: job.id }, data: { status: 'RUNNING', rowsDone: 1, rowsOk: 1, rowsFailed: 0 } });
      await t.prisma.product.deleteMany({ where: { name: { not: 'Bakery Bag' } } });
      await t.prisma.$executeRaw`UPDATE "product_import_jobs" SET "updatedAt" = now() - interval '11 minutes', "csv" = ${csv} WHERE "id" = ${job.id}`;
      t.clock.at = new Date();
      await t.app.get(ProductImportService).sweep();
      const done = (await get(`/savers/products/import/${res.body.jobId}`).expect(200)).body;
      expect(done).toMatchObject({ status: 'COMPLETED', rowsOk: 3, rowsFailed: 0 });
      expect((await t.prisma.product.findMany({ orderBy: { id: 'asc' } })).map((p) => p.name)).toEqual(['Bakery Bag', 'Chicken Sandwich', 'Orange Juice']);
    });
  });
});
