/**
 * S13 over HTTP against the local test DB.
 * - Task 5 (B.11, R-PAY-07): the hourly statement job writes last month's statement once the organisation's local
 *   month has turned, once per (organisation, month, currency), equal to B22 for that month; the email is retried
 *   until it is sent; CSV TOTAL row = JSON totals; head office / view-only only.
 * - Task 6 (CONTRACT §D): /internal/analytics/savers/* for saveful-india-web: INDIA_WEB key only, the same numbers as
 *   the business insights on the same data, one row per currency (never summed), purchasers paginated, CSV export.
 */
import { randomUUID } from 'crypto';
import {
  EnterpriseRole,
  FoodDateType,
  FulfilmentType,
  OrderPayoutState,
  OrderRefundState,
  OrgRole,
  OrgType,
  Prisma,
  SaversActivationStatus,
  SaversListing,
  SaversOrderStatus,
  SiteRole,
} from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { parseCsv } from '../../src/modules/savers/insights/csv';
import { previousMonth, StatementService } from '../../src/modules/savers/statements/statement.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { internalHeaders, TEST_SV1_KEY } from './utils/internal-sign';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

/** 30 Nov 2026 23:00 in Melbourne (AEDT, UTC+11): November has not ended there yet. */
const BEFORE_TURN = new Date('2026-11-30T12:00:00Z');
/** 1 Dec 2026 00:30 in Melbourne, still 30 Nov in UTC. */
const AFTER_TURN = new Date('2026-11-30T13:30:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const mel = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 10, day, hour - 11, minute));
const INDIA_WEB_KEY = { keyId: 'INDIA_WEB_TEST', secret: 'test-india-web-secret-not-for-prod-0001' };

describe('S13 statements and analytics over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let ownerId: number;
  let owner: string;
  let refSeq = 0;
  let consumerSeq = 0;
  let previousKeys: string | undefined;
  const http = () => request(t.app.getHttpServer());
  const get = (path: string, token = owner) => http().get(`/api/v1${path}`).set({ Authorization: `Bearer ${token}` });
  const analytics = (path: string, key = INDIA_WEB_KEY) => {
    const full = `/api/v1/internal/analytics/savers/${path}`;
    return http().get(full).set(internalHeaders('GET', full, '', t.clock.now(), key));
  };

  const consumer = async () => (await t.prisma.consumer.create({ data: { consumerRef: `usr_${String(++consumerSeq).padStart(24, '0')}` } })).id;
  const listing = (over: Partial<Prisma.SaversListingUncheckedCreateInput>) =>
    insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, ...over });

  const order = async (o: { listing: SaversListing; purchaserId: number; quantity?: number; currency?: string; finalAt: Date; refundedMinor?: number; feeMinor?: number }) => {
    const q = o.quantity ?? 1;
    const gross = o.listing.saverPriceMinor * q;
    const refunded = o.refundedMinor ?? 0;
    return t.prisma.saversOrder.create({
      data: {
        reference: `SV-${String(++refSeq).padStart(6, '0')}`,
        organisationId: o.listing.organisationId,
        siteId: o.listing.siteId,
        purchaserId: o.purchaserId,
        status: SaversOrderStatus.COLLECTED,
        fulfilmentType: FulfilmentType.SELF_COLLECT,
        refundState: refunded ? OrderRefundState.PARTIAL : OrderRefundState.NONE,
        payoutState: OrderPayoutState.PAID,
        currency: o.currency ?? 'AUD',
        grossMinor: gross,
        taxMinor: Math.round(gross / 11),
        savingMinor: (o.listing.referencePriceMinor - o.listing.saverPriceMinor) * q,
        feeMinor: o.feeMinor ?? 30,
        refundedMinor: refunded,
        commissionBps: 2000,
        donationEnabled: true,
        donationShareBps: 1000,
        donationRecipientName: 'Thankful for Farmers',
        cancellationCutoffMinutes: 60,
        noShowGraceMinutes: 15,
        taxRateBps: 1000,
        gstRegistered: true,
        termsVersion: 'test',
        collectionStart: o.listing.collectionStart,
        collectionEnd: o.listing.collectionEnd,
        idempotencyKey: randomUUID(),
        idempotencyBodyHash: 'test',
        reservationExpiresAt: o.listing.collectionStart,
        createdAt: new Date(o.listing.collectionStart.getTime() - 3 * 3600_000),
        collectedAt: o.finalAt,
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
  };

  /**
   * November at the Coffee Co.: 5 AUD orders (one partly refunded) collected in November, one collected at 00:15 on
   * 1 Dec Melbourne time (30 Nov in UTC, so December's), one NZD order in November, and an October order.
   */
  const november = async () => {
    const bag = await listing({ name: 'Daily Fresh Bag', saverPriceMinor: 800, referencePriceMinor: 2400, quantityTotal: 20, collectionStart: mel(10, 15), collectionEnd: mel(10, 17) });
    await t.prisma.saversListing.update({ where: { id: bag.id }, data: { rootListingId: bag.id } });
    const buyers: number[] = [];
    for (let i = 0; i < 6; i++) buyers.push(await consumer());
    for (let i = 0; i < 5; i++) await order({ listing: bag, purchaserId: buyers[i], finalAt: mel(10, 16), refundedMinor: i === 0 ? 300 : 0 });
    await order({ listing: bag, purchaserId: buyers[5], finalAt: new Date('2026-11-30T13:15:00Z') });
    await order({ listing: bag, purchaserId: buyers[5], finalAt: mel(12, 16), currency: 'NZD', quantity: 2 });
    const october = await listing({ name: 'Daily Fresh Bag', saverPriceMinor: 800, referencePriceMinor: 2400, quantityTotal: 5, collectionStart: new Date('2026-10-20T04:00:00Z'), collectionEnd: new Date('2026-10-20T06:00:00Z') });
    await order({ listing: october, purchaserId: buyers[0], finalAt: new Date('2026-10-20T05:00:00Z') });
  };

  beforeAll(async () => {
    previousKeys = process.env.INTERNAL_HMAC_KEYS;
    const keys = previousKeys ? (JSON.parse(previousKeys) as Record<string, unknown>) : {};
    process.env.INTERNAL_HMAC_KEYS = JSON.stringify({ ...keys, [INDIA_WEB_KEY.keyId]: { client: 'INDIA_WEB', secret: INDIA_WEB_KEY.secret } });
    t = await createSaversApp(AFTER_TURN);
  });

  afterAll(async () => {
    process.env.INTERNAL_HMAC_KEYS = previousKeys;
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = AFTER_TURN;
    t.notifier.statements.length = 0;
    t.notifier.statementFails = false;
    process.env.SAVERS_ENABLED = 'true';
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'site_accesses', 'user_scopes', 'org_membership', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_SINGLE, name: 'The Coffee Co.', region: 'AU' })).id;
    siteId = (await createSite(prisma, orgId, { name: 'Melbourne', marketCode: 'AU', timezone: 'Australia/Melbourne', postcode: '3141' })).id;
    await t.app.get(MarketSettingsService).invalidateSite(siteId);
    await t.app.get(MarketSettingsService).invalidateOrg(orgId);
    await prisma.saversActivation.create({
      data: { organisationId: orgId, status: SaversActivationStatus.ACTIVE, termsVersion: SAVERS_TERMS_VERSION, activatedAt: AFTER_TURN, acceptedAt: AFTER_TURN, createdAt: AFTER_TURN },
    });
    ownerId = (await createUser(prisma)).id;
    await prisma.orgMemeberShip.create({ data: { userId: ownerId, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: ownerId, orgId, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.SUPER_ADMIN });
  });

  it('previousMonth handles January and month lengths', () => {
    expect(previousMonth('2027-01-01')).toEqual({ period: '2026-12', from: '2026-12-01', to: '2026-12-31' });
    expect(previousMonth('2028-03-01')).toEqual({ period: '2028-02', from: '2028-02-01', to: '2028-02-29' });
    expect(previousMonth('2026-12-01')).toEqual({ period: '2026-11', from: '2026-11-01', to: '2026-11-30' });
  });

  it('task 5: the month turns in the org timezone, one statement per currency, equal to B22, written once, emailed with retry', async () => {
    await november();
    const job = t.app.get(StatementService);

    // 23:00 on 30 Nov in Melbourne: the previous local month is October (a statement for it), not November.
    t.clock.at = BEFORE_TURN;
    t.notifier.statementFails = true;
    expect((await job.runDue()).created).toBe(1);
    let stored = await t.prisma.saversStatement.findMany({ orderBy: [{ period: 'asc' }, { currency: 'asc' }] });
    expect(stored.map((s) => `${s.period} ${s.currency}`)).toEqual(['2026-10 AUD']);
    expect(stored[0].emailedAt).toBeNull(); // the email failed: retried next hour

    // 00:30 on 1 Dec in Melbourne (still 30 Nov in UTC): November is written, one per currency.
    t.clock.at = AFTER_TURN;
    t.notifier.statementFails = false;
    const run = await job.runDue();
    expect(run.created).toBe(2);
    expect(run.emailed).toBe(3); // October's retried, plus both November ones
    stored = await t.prisma.saversStatement.findMany({ orderBy: [{ period: 'asc' }, { currency: 'asc' }] });
    expect(stored.map((s) => `${s.period} ${s.currency} ${s.timezone}`)).toEqual([
      '2026-10 AUD Australia/Melbourne',
      '2026-11 AUD Australia/Melbourne',
      '2026-11 NZD Australia/Melbourne',
    ]);
    expect(stored.every((s) => s.emailedAt)).toBe(true);
    // Who got it is stored, so a retry after a partial failure only emails the rest.
    expect(stored.map((s) => s.emailedTo)).toEqual([['admin@test.local'], ['admin@test.local'], ['admin@test.local']]);
    const sent = t.notifier.statements.filter((n) => n.period === '2026-11');
    expect(sent.map((n) => n.currency).sort()).toEqual(['AUD', 'NZD']);
    expect(sent[0].csv.charCodeAt(0)).toBe(0xfeff);

    // Idempotent: the next hours write and send nothing more.
    expect(await job.runDue()).toEqual({ created: 0, emailed: 0 });
    expect(await t.prisma.saversStatement.count()).toBe(3);

    // Equal to B22 for November (AUD): the 00:15 1 Dec order belongs to December.
    const list = await get('/savers/statements?from=2026-11&to=2026-11').expect(200);
    const aud = list.body.rows.find((r: { currency: string }) => r.currency === 'AUD');
    const b22 = await get('/savers/payments?from=2026-11-01&to=2026-11-30').expect(200);
    expect(aud).toMatchObject({
      period: '2026-11',
      grossMinor: b22.body.totals.grossMinor,
      feesMinor: b22.body.totals.feesMinor,
      commissionMinor: b22.body.totals.commissionMinor,
      refundsMinor: b22.body.totals.refundsMinor,
      netMinor: b22.body.netEarningsMinor,
    });
    expect(aud.grossMinor).toBe(5 * 800);
    expect(aud.refundsMinor).toBe(300);
    expect(list.body.pagination).toEqual({ page: 1, pageSize: 25, total: 2, totalPages: 1 });
    recordFixture('business/statements.json', list.body, 'response200');

    // CSV: one row per order, then TOTAL equal to the JSON totals.
    const csv = await get(`/savers/statements/${aud.id}/export.csv`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toMatch(/^attachment; filename="saveful-savers-statement-aud-.*\.csv"$/);
    const rows = parseCsv(csv.text);
    expect(rows).toHaveLength(5 + 1);
    const total = rows[rows.length - 1];
    expect(total.reference).toBe('TOTAL');
    expect(Number(total.grossMinor)).toBe(aud.grossMinor);
    expect(Number(total.netMinor)).toBe(aud.netMinor);
    const sum = (name: string) => rows.slice(0, -1).reduce((a, r) => a + Number(r[name]), 0);
    expect(sum('grossMinor')).toBe(aud.grossMinor);
    expect(sum('netMinor')).toBe(aud.netMinor);
    expect(sum('feeMinor')).toBe(aud.feesMinor);
    expect(sum('commissionMinor')).toBe(aud.commissionMinor);

    // Filters and validation.
    expect((await get('/savers/statements?from=2026-11').expect(200)).body.rows).toHaveLength(2);
    expect((await get('/savers/statements?to=2026-10').expect(200)).body.rows).toHaveLength(1);
    await get('/savers/statements?from=2026-13').expect(400);
    await get('/savers/statements/not-an-id!/export.csv').expect(400);
  });

  it('task 5: roles: head office and view-only Enterprise Admin read; site admin and staff 403; another org 404', async () => {
    await november();
    await t.app.get(StatementService).runDue();
    const id = (await t.prisma.saversStatement.findFirstOrThrow({ where: { period: '2026-11', currency: 'AUD' } })).publicId;

    const member = async (siteRole: SiteRole) => {
      const u = await createUser(t.prisma);
      await t.prisma.orgMemeberShip.create({ data: { userId: u.id, organisationId: orgId, orgRole: OrgRole.ORG_MEMBER } });
      await t.prisma.siteAccess.create({ data: { userId: u.id, organisationId: orgId, siteId, siteRole, grantedBy: ownerId } });
      return t.token({ sub: u.id, orgId, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.ORG_MEMBER, siteId, siteRole });
    };
    await get('/savers/statements', await member(SiteRole.SITE_ADMIN)).expect(403);
    await get(`/savers/statements/${id}/export.csv`, await member(SiteRole.STAFF)).expect(403);

    // Another organisation's head office: its own list is empty and this statement is not found.
    const other = await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE, region: 'AU' });
    const otherUser = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: otherUser.id, organisationId: other.id, orgRole: OrgRole.SUPER_ADMIN } });
    const otherToken = t.token({ sub: otherUser.id, orgId: other.id, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.SUPER_ADMIN });
    expect((await get('/savers/statements', otherToken).expect(200)).body.rows).toEqual([]);
    await get(`/savers/statements/${id}/export.csv`, otherToken).expect(404);

    // View-only Enterprise Admin (enterprise org): reads.
    await t.prisma.organisation.update({ where: { id: orgId }, data: { organizationType: OrgType.BUSINESS_MULTI } });
    const ea = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: ea.id, organisationId: orgId, orgRole: OrgRole.ORG_MEMBER, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN } });
    const eaToken = t.token({ sub: ea.id, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.ORG_MEMBER, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN });
    const viaEa = await get('/savers/statements', eaToken);
    expect({ status: viaEa.status, body: viaEa.status === 200 ? viaEa.body.rows.length : viaEa.body }).toEqual({ status: 200, body: 2 });
    await get(`/savers/statements/${id}/export.csv`, eaToken).expect(200);

    // No auth: 401.
    await http().get('/api/v1/savers/statements').expect(401);
  });

  it('task 6: analytics: INDIA_WEB only, same numbers as business insights, per currency, paginated purchasers, CSV', async () => {
    t.clock.at = new Date('2026-12-05T00:00:00Z');
    await november();
    const NOV = 'from=2026-11-01&to=2026-11-30';

    // Auth: SV1 key refused, bad signature refused, nothing signed refused.
    expect((await analytics(`kpis?${NOV}`, TEST_SV1_KEY).expect(401)).body.code).toBe('INTERNAL_AUTH_INVALID');
    await analytics(`kpis?${NOV}`, { ...INDIA_WEB_KEY, secret: 'wrong-secret-wrong-secret-wrong-secret' }).expect(401);
    await http().get(`/api/v1/internal/analytics/savers/kpis?${NOV}`).expect(401);

    const kpis = (await analytics(`kpis?${NOV}`).expect(200)).body;
    recordFixture('analytics/kpis.json', kpis, 'response200');
    const overview = (await get(`/savers/insights/overview?${NOV}`).expect(200)).body;
    const aud = kpis.perCurrency.find((c: { currency: string }) => c.currency === 'AUD');
    const nzd = kpis.perCurrency.find((c: { currency: string }) => c.currency === 'NZD');
    expect(aud.marketplaceSalesMinor).toBe(overview.salesMinor);
    expect(nzd.marketplaceSalesMinor).toBe(2 * 800); // never added to AUD
    expect(aud.marketplaceSalesMinor).toBe(6 * 800 - 300); // B17 cohort = collection date (the 1 Dec-local collection of a 10 Nov listing counts)

    // Sales series: rows per currency, never summed across them.
    const series = (await analytics(`sales-series?${NOV}&granularity=month`).expect(200)).body as { bucket: string; currency: string; salesMinor: number }[];
    recordFixture('analytics/sales-series.json', series, 'response200');
    expect(series.filter((r) => r.bucket === '2026-11').map((r) => `${r.currency}:${r.salesMinor}`).sort()).toEqual([`AUD:${overview.salesMinor}`, 'NZD:1600']);

    const outcomes = (await analytics(`order-outcomes?${NOV}`).expect(200)).body;
    recordFixture('analytics/order-outcomes.json', outcomes, 'response200');
    expect(outcomes.collected).toBeGreaterThanOrEqual(6);

    const markets = (await analytics(`by-market?${NOV}`).expect(200)).body;
    recordFixture('analytics/by-market.json', markets, 'response200');
    expect(markets.find((m: { market: string; currency: string }) => m.market === 'AU' && m.currency === 'AUD')).toBeDefined();

    const businesses = (await analytics(`businesses?${NOV}`).expect(200)).body;
    recordFixture('analytics/businesses.json', businesses, 'response200');
    expect(businesses.activated).toBe(1);

    // Purchasers: paginated, at most 500 a page.
    const p1 = (await analytics(`purchasers?${NOV}&pageSize=2&page=1`).expect(200)).body;
    const p2 = (await analytics(`purchasers?${NOV}&pageSize=2&page=2`).expect(200)).body;
    recordFixture('analytics/purchasers.json', p1, 'response200');
    expect(p1.rows).toHaveLength(2);
    expect(p1.pagination.total).toBe(kpis.purchasingUsers);
    expect(p1.rows.map((r: { consumerRef: string }) => r.consumerRef)).not.toEqual(expect.arrayContaining(p2.rows.map((r: { consumerRef: string }) => r.consumerRef)));
    await analytics(`purchasers?${NOV}&pageSize=501`).expect(400);
    await analytics('kpis?from=2026-01-01&to=2027-06-30').expect(400);

    // CSV export: the same numbers as the JSON.
    const csv = await analytics(`export.csv?${NOV}&section=sales-series&granularity=month`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('attachment');
    expect(csv.text).toContain(String(overview.salesMinor));
    await analytics(`export.csv?${NOV}&section=nope`).expect(400);
  });
});
