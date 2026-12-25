/** SG1: the data the client's screens show and the API didn't return yet. Additions only. */
import { OrgRole, OrgType } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { weeksOf } from '../../src/modules/savers/insights/weeks';
import { createOrganisation, createPlatformAdmin, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');

describe('SG1 open Savers items', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let owner: string;
  let admin: string;
  const get = (path: string, token = owner) => request(t.app.getHttpServer()).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
  const post = (path: string, body: object, token = admin) => request(t.app.getHttpServer()).post(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);

  beforeAll(async () => {
    process.env.SAVERS_ENABLED = 'true';
    t = await createSaversApp(NOW);
  });
  afterAll(async () => {
    // Markets are never truncated, and other specs count them.
    await t.prisma.market.deleteMany({ where: { code: 'SG' } });
    await t.close();
  });
  beforeEach(async () => {
    await truncateSavers(t.prisma);
    await truncateTables(t.prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(t.prisma);
    for (const code of ['AU', 'NZ', 'SG']) await t.app.get(MarketSettingsService).invalidateMarket(code);
    orgId = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_MULTI, name: 'Local Bakery', region: 'AU', timezone: 'Australia/Melbourne' })).id;
    const place = { marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: -37.8396, longitude: 144.9924 };
    siteId = (await createSite(t.prisma, orgId, { name: 'South Yarra', ...place })).id;
    await createSite(t.prisma, orgId, { name: 'Richmond', ...place });
    const user = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: user.id, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN });
    admin = t.token({ sub: (await createPlatformAdmin(t.prisma)).id, platformRole: 'PLATFORM_ADMIN' });
  });

  it('B00: the whole split of a $10 sale adds up', async () => {
    const { example } = (await get('/savers/activation').expect(200)).body;
    expect(example).toEqual({ saleMinor: 1000, feeMinor: 50, netMinor: 950, businessGetsMinor: 760, savefulShareMinor: 190, donationMinor: 19, savefulKeepsMinor: 171 });
    expect(example.businessGetsMinor + example.donationMinor + example.savefulKeepsMinor + example.feeMinor).toBe(example.saleMinor);
  });

  it('D01: every week of the period, categories, and collected rate', async () => {
    await insertListing(t.prisma, { organisationId: orgId, siteId, lat: -37.8396, lng: 144.9924, quantityTotal: 5, collectionStart: new Date('2026-11-18T04:00:00Z'), collectionEnd: new Date('2026-11-18T06:00:00Z') });
    const period = 'from=2026-11-04&to=2026-11-30';
    const weeks = (await get(`/savers/insights/weeks?${period}`).expect(200)).body.rows;
    expect(weeks.map((w: { week: string }) => w.week)).toEqual(['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
    expect(weeks[2]).toEqual({ week: '2026-11-16', salesMinor: 0, sold: 0, listed: 5 });
    expect((await get(`/savers/insights/categories?${period}`).expect(200)).body.rows).toEqual([{ categoryKey: 'BAKERY', listed: 5, sold: 0, soldPct: 0, salesMinor: 0 }]);
    expect((await get(`/savers/insights/overview?${period}`).expect(200)).body).toMatchObject({ collectedPct: 0, noShowOrders: 0, cancelledOrders: 0 });
    expect((await get(`/savers/insights/top-sellers?kind=ALL&${period}`).expect(200)).body.rows).toEqual([]);
    expect((await get(`/savers/insights/sites?${period}`).expect(200)).body.summary.collectedPct).toBe(0);
  });

  it('weeks start on Monday, also across years', () => {
    expect(weeksOf('2026-12-30', '2027-01-05')).toEqual(['2026-12-28', '2027-01-04']);
    expect(weeksOf('2026-12-27', '2026-12-27')).toEqual(['2026-12-21']);
  });

  it('D06: this organisation’s rate beside the market’s', async () => {
    expect((await get(`/admin/organisations/${orgId}/prices`, admin).expect(200)).body.saversCommission).toEqual({ rateBps: 2000, marketRateBps: 2000, agreed: false });
    await t.prisma.orgFeeOverride.create({ data: { organisationId: orgId, module: 'SAVERS', feeType: 'COMMISSION', calc: 'FLAT_BPS', rateBps: 1800, effectiveFrom: new Date('2026-11-01T00:00:00Z'), reason: 'deal' } });
    expect((await get(`/admin/organisations/${orgId}/prices`, admin).expect(200)).body.saversCommission).toEqual({ rateBps: 1800, marketRateBps: 2000, agreed: true });
  });

  it('D06/D07: one line per price, and the lines add up to the sites’ total', async () => {
    await t.prisma.orgModule.createMany({ data: (['MFC', 'CONNECT', 'SELL_MORE'] as const).map((module) => ({ organisationId: orgId, module, enabled: true })), skipDuplicates: true });
    // Make Food Count and Connect come with the plan.
    const plan = await t.prisma.subscriptionPlan.upsert({ where: { name: ENTERPRISE_PLAN_NAME }, create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: 'COMPLETE', scope: 'MULTI' }, update: { module: 'COMPLETE' } });
    await t.prisma.orgSubscription.create({ data: { organisationId: orgId, planId: plan.id, status: 'ACTIVE' } });
    await t.prisma.modulePrice.create({ data: { organisationId: orgId, priceKey: 'MFC_CONNECT', amountMinor: 14700, effectiveFrom: new Date('2026-01-01T00:00:00Z'), reason: 'contract' } });
    const view = (await get(`/admin/organisations/${orgId}/modules`, admin).expect(200)).body;
    expect(view.feeLines).toEqual([expect.objectContaining({ priceKey: 'MFC_CONNECT', sites: 2 })]);
    expect(view.sitesTotalMinor).toBe(view.feeLines[0].amountMinor * 2);
    expect(view.sitesTotalMinor).toBe(view.sites.reduce((n: number, s: { monthlyFeeMinor: number }) => n + s.monthlyFeeMinor, 0));
  });

  it('D05: adds a market once, in DRAFT, with a reason, by an admin only', async () => {
    const body = { code: 'SG', name: 'Singapore', currency: 'SGD', taxName: 'GST', taxRateBps: 900, timezone: 'Asia/Singapore', reason: 'Next market' };
    await t.prisma.market.deleteMany({ where: { code: 'SG' } });
    expect((await post('/admin/savers/markets', body).expect(201)).body).toMatchObject({ code: 'SG', status: 'DRAFT', current: null });
    await post('/admin/savers/markets', body).expect(400);
    await post('/admin/savers/markets', { ...body, code: 'JP', timezone: 'Mars/Base' }).expect(400);
    await post('/admin/savers/markets', { ...body, code: 'JP', reason: ' ' }).expect(400);
    await post('/admin/savers/markets', { ...body, code: 'JP' }, owner).expect(403);
  });
});
