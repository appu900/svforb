import { AuditArea, BillingModule, ModuleKey, ModulePriceKey, PlanScope, SubscriptionStatus } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { MODULE_AUDIT_ACTION } from '../../src/modules/marketplace-core/modules/module-switch.service';
import { PRICE_AUDIT_ACTION } from '../../src/modules/savers/modules-admin/module-prices.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { createSaversApp, EnterpriseRole, OrgType, PlatformRole, SaversTestApp, SiteRole } from './utils/savers-app';

/** 13 Dec 2026, 2pm in Melbourne: "next month" is January 2027. */
const NOW = new Date('2026-12-13T03:00:00Z');
/** Local midnight 1 Jan 2026 / 1 Jan 2027 in Melbourne (AEDT, UTC+11). */
const JAN_2026 = new Date('2025-12-31T13:00:00Z');

describe('PB3 modules & prices over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteIds: number[];
  let superAdmin: string;
  let viewOnlyAdmin: string;
  let siteAdmin: string;
  let platformAdmin: string;
  let otherOrgSiteId: number;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  /**
   * The D06 deck fixture: an enterprise with 8 sites. Switches: 5 sites MFC+Connect, 2 MFC only, 1 Connect only.
   * Current prices (since 1 Jan 2026): both $147, single $99. New prices from 1 Jan 2027 are posted by the specs.
   */
  beforeEach(async () => {
    t.clock.at = NOW;
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);

    const plan = await prisma.subscriptionPlan.upsert({
      where: { name: ENTERPRISE_PLAN_NAME },
      create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: BillingModule.COMPLETE, scope: PlanScope.MULTI },
      update: { module: BillingModule.COMPLETE },
    });
    const org = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, timezone: 'Australia/Melbourne' });
    orgId = org.id;
    await prisma.orgSubscription.create({ data: { organisationId: orgId, planId: plan.id, status: SubscriptionStatus.ACTIVE } });

    siteIds = [];
    for (let i = 1; i <= 8; i++) siteIds.push((await createSite(prisma, orgId, { name: `Store ${i}` })).id);
    await prisma.siteModule.createMany({
      data: [
        { siteId: siteIds[5], module: ModuleKey.CONNECT, enabled: false },
        { siteId: siteIds[6], module: ModuleKey.CONNECT, enabled: false },
        { siteId: siteIds[7], module: ModuleKey.MFC, enabled: false },
      ],
    });
    await prisma.modulePrice.createMany({
      data: [
        { organisationId: orgId, priceKey: ModulePriceKey.MFC_CONNECT, amountMinor: 14700, effectiveFrom: JAN_2026, reason: 'contract 2026' },
        { organisationId: orgId, priceKey: ModulePriceKey.MFC, amountMinor: 9900, effectiveFrom: JAN_2026, reason: 'contract 2026' },
        { organisationId: orgId, priceKey: ModulePriceKey.CONNECT, amountMinor: 9900, effectiveFrom: JAN_2026, reason: 'contract 2026' },
      ],
    });

    const member = async (enterpriseRole: EnterpriseRole, siteRole?: SiteRole) => {
      const u = await createUser(prisma, { firstName: 'Alex', lastName: enterpriseRole });
      await prisma.orgMemeberShip.create({ data: { userId: u.id, organisationId: orgId, enterpriseRole } });
      return t.token({ sub: u.id, orgId, orgType: OrgType.BUSINESS_MULTI, enterpriseRole, siteRole });
    };
    superAdmin = await member(EnterpriseRole.SUPER_ADMIN);
    viewOnlyAdmin = await member(EnterpriseRole.ENTERPRISE_ADMIN);
    siteAdmin = await member(EnterpriseRole.SITE_ADMIN);
    const admin = await createUser(prisma, { platformRole: PlatformRole.PLATFORM_ADMIN, firstName: 'Sam', lastName: 'Saveful' });
    platformAdmin = t.token({ sub: admin.id, platformRole: PlatformRole.PLATFORM_ADMIN });

    const other = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI });
    otherOrgSiteId = (await createSite(prisma, other.id)).id;
  });

  const postNewPrices = (token = platformAdmin, body: Record<string, unknown> = {}) =>
    http()
      .post(`/api/v1/admin/organisations/${orgId}/prices`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        items: [
          { priceKey: 'MFC_CONNECT', amountMinor: 12900 },
          { priceKey: 'MFC', amountMinor: 7900 },
          { priceKey: 'CONNECT', amountMinor: 7900 },
        ],
        effectiveFrom: '2027-01-01',
        reason: 'Renewal 2027',
        ...body,
      });

  describe('D06 deck example', () => {
    it('$882 from 1 Jan 2027, and "now $1,032" under the prices in effect today', async () => {
      await postNewPrices().expect(201);

      const res = await http()
        .get(`/api/v1/admin/organisations/${orgId}/monthly-fee-preview`)
        .set('Authorization', `Bearer ${platformAdmin}`)
        .expect(200);
      expect(res.body.monthlyFeeFrom).toBe('2027-01-01');
      expect(res.body.current.totalMinor).toBe(103200);
      expect(res.body.next.totalMinor).toBe(88200);
      expect(res.body.changeMinor).toBe(-15000);
      expect(res.body.next.sites.map((s: { monthlyFeeMinor: number }) => s.monthlyFeeMinor)).toEqual([
        12900, 12900, 12900, 12900, 12900, 7900, 7900, 7900,
      ]);
      expect(res.body.next.complete).toBe(true);

      const view = await http().get('/api/v1/savers/modules').set('Authorization', `Bearer ${superAdmin}`).expect(200);
      expect(view.body).toMatchObject({
        billingModel: 'PLAN',
        monthlyFeeMinor: 88200,
        monthlyFeeFrom: '2027-01-01',
        org: { MFC: true, CONNECT: true, SAVERS: false, SELL_MORE: false },
        prices: { MFC_CONNECT: 12900, MFC: 7900, CONNECT: 7900, SELL_MORE: 9900 },
      });
      expect(view.body.sites).toHaveLength(8);
      expect(view.body.sites[7]).toMatchObject({
        siteId: siteIds[7],
        name: 'Store 8',
        billingCode: null,
        modules: { MFC: false, CONNECT: true, SAVERS: false },
        priceKey: 'CONNECT',
        monthlyFeeMinor: 7900,
      });
    });

    it('asOf moves the preview: in January the new prices are current', async () => {
      await postNewPrices().expect(201);
      const res = await http()
        .get(`/api/v1/admin/organisations/${orgId}/monthly-fee-preview?asOf=2027-01-15T00:00:00Z`)
        .set('Authorization', `Bearer ${platformAdmin}`)
        .expect(200);
      expect(res.body.current.totalMinor).toBe(88200);
      expect(res.body.monthlyFeeFrom).toBe('2027-02-01');
    });
  });

  describe('D07 deck example', () => {
    it('$981 with Sell More $99, switched on by the enterprise Super Admin', async () => {
      await postNewPrices().expect(201);
      const res = await http()
        .put('/api/v1/savers/modules')
        .set('Authorization', `Bearer ${superAdmin}`)
        .send({ org: { SELL_MORE: true } })
        .expect(200);
      expect(res.body.monthlyFeeMinor).toBe(98100);
      expect(res.body.sellMore).toMatchObject({ enabled: true, monthlyFeeMinor: 9900 });

      const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { organisationId: orgId, area: AuditArea.MODULES } });
      expect(audit).toMatchObject({
        action: MODULE_AUDIT_ACTION.ORG_SWITCHED,
        actorName: 'Alex SUPER_ADMIN',
        newValue: { module: 'SELL_MORE', enabled: true, reason: null },
      });
    });

    it('switching Savers on and off at a site, with the recalculated view', async () => {
      await http().put('/api/v1/savers/modules').set('Authorization', `Bearer ${superAdmin}`).send({ org: { SAVERS: true } }).expect(200);
      const res = await http()
        .put('/api/v1/savers/modules')
        .set('Authorization', `Bearer ${superAdmin}`)
        .send({ sites: [{ siteId: siteIds[0], module: 'SAVERS', enabled: false }] })
        .expect(200);
      expect(res.body.org.SAVERS).toBe(true);
      expect(res.body.sites[0].modules.SAVERS).toBe(false);
      expect(res.body.sites[1].modules.SAVERS).toBe(true);
      // Savers adds no monthly fee.
      expect(res.body.monthlyFeeMinor).toBe(5 * 14700 + 3 * 9900);
    });
  });

  describe('permissions', () => {
    it('ENTERPRISE_ADMIN can read but gets 403 SAVERS_VIEW_ONLY on PUT', async () => {
      await http().get('/api/v1/savers/modules').set('Authorization', `Bearer ${viewOnlyAdmin}`).expect(200);
      const res = await http()
        .put('/api/v1/savers/modules')
        .set('Authorization', `Bearer ${viewOnlyAdmin}`)
        .send({ org: { SAVERS: true } })
        .expect(403);
      expect(res.body.code).toBe('SAVERS_VIEW_ONLY');
      expect(await t.prisma.orgModule.count({ where: { module: ModuleKey.SAVERS } })).toBe(0);
    });

    it('other enterprise roles get 403 on read and write; no token gets 401', async () => {
      await http().get('/api/v1/savers/modules').set('Authorization', `Bearer ${siteAdmin}`).expect(403);
      await http().put('/api/v1/savers/modules').set('Authorization', `Bearer ${siteAdmin}`).send({}).expect(403);
      await http().get('/api/v1/savers/modules').expect(401);
    });

    it('a non-enterprise organisation gets 403; charities and drivers get 404', async () => {
      const single = await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE });
      const owner = await createUser(t.prisma);
      await t.prisma.orgMemeberShip.create({ data: { userId: owner.id, organisationId: single.id, orgRole: 'SUPER_ADMIN' } });
      const token = t.token({ sub: owner.id, orgId: single.id, orgType: OrgType.BUSINESS_SINGLE });
      await http().get('/api/v1/savers/modules').set('Authorization', `Bearer ${token}`).expect(403);

      const charity = t.token({ sub: owner.id, orgId: single.id, orgType: OrgType.CHARITY_SINGLE });
      await http().get('/api/v1/savers/modules').set('Authorization', `Bearer ${charity}`).expect(404);
      const driver = t.token({ sub: owner.id, orgId, orgType: OrgType.BUSINESS_MULTI, siteRole: SiteRole.DRIVER });
      await http().get('/api/v1/savers/modules').set('Authorization', `Bearer ${driver}`).expect(404);
    });

    it('a site of another organisation → 404 SAVERS_FORBIDDEN_SITE', async () => {
      const res = await http()
        .put('/api/v1/savers/modules')
        .set('Authorization', `Bearer ${superAdmin}`)
        .send({ sites: [{ siteId: otherOrgSiteId, module: 'SAVERS', enabled: false }] })
        .expect(404);
      expect(res.body.code).toBe('SAVERS_FORBIDDEN_SITE');
    });

    it('non-admins get 403 on every admin route', async () => {
      const base = `/api/v1/admin/organisations/${orgId}`;
      const auth = { Authorization: `Bearer ${superAdmin}` };
      await http().get(`${base}/modules`).set(auth).expect(403);
      await http().put(`${base}/modules`).set(auth).send({ reason: 'x' }).expect(403);
      await http().get(`${base}/prices`).set(auth).expect(403);
      await postNewPrices(superAdmin).expect(403);
      await http().get(`${base}/monthly-fee-preview`).set(auth).expect(403);
    });

    it('everything is 404 while Savers and Sell More are both off; Sell More alone keeps the shared routes', async () => {
      const sellMore = process.env.SELL_MORE_ENABLED;
      process.env.SAVERS_ENABLED = 'false';
      try {
        process.env.SELL_MORE_ENABLED = 'true';
        await http().get('/api/v1/savers/modules').set('Authorization', `Bearer ${superAdmin}`).expect(200);
        process.env.SELL_MORE_ENABLED = 'false';
        await http().get('/api/v1/savers/modules').set('Authorization', `Bearer ${superAdmin}`).expect(404);
        await http().get(`/api/v1/admin/organisations/${orgId}/prices`).set('Authorization', `Bearer ${platformAdmin}`).expect(404);
      } finally {
        process.env.SAVERS_ENABLED = 'true';
        if (sellMore === undefined) delete process.env.SELL_MORE_ENABLED;
        else process.env.SELL_MORE_ENABLED = sellMore;
      }
    });
  });

  describe('admin modules', () => {
    it('PUT needs a reason and audits it', async () => {
      const url = `/api/v1/admin/organisations/${orgId}/modules`;
      const auth = { Authorization: `Bearer ${platformAdmin}` };
      const blank = await http().put(url).set(auth).send({ org: { SAVERS: true }, reason: '   ' }).expect(400);
      expect(blank.body.code).toBe('SAVERS_REASON_REQUIRED');
      await http().put(url).set(auth).send({ org: { SAVERS: true } }).expect(400);

      const res = await http().put(url).set(auth).send({ org: { SAVERS: true }, reason: 'Pilot' }).expect(200);
      expect(res.body.org.SAVERS).toBe(true);
      const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { organisationId: orgId, area: AuditArea.MODULES } });
      expect(audit).toMatchObject({ actorName: 'Sam Saveful', newValue: { module: 'SAVERS', enabled: true, reason: 'Pilot' } });
    });

    it('unknown organisation → 404; unknown body fields → 400', async () => {
      const auth = { Authorization: `Bearer ${platformAdmin}` };
      await http().get('/api/v1/admin/organisations/999999/modules').set(auth).expect(404);
      await http().put(`/api/v1/admin/organisations/${orgId}/modules`).set(auth).send({ reason: 'x', org: { NOPE: true } }).expect(400);
    });
  });

  describe('prices', () => {
    it('append-only: a POST adds rows, writes one COMMERCIAL_SETTINGS audit row, and GET shows current + scheduled', async () => {
      const res = await postNewPrices(platformAdmin, {
        saversCommissionBpsOverride: 1500,
        sellMoreAgreement: { monthlyFeeMinor: 9900, creditAgainstCommission: true, commissionBps: 1000, onboardingFeeMinor: 0 },
      }).expect(201);
      expect(res.body.current.items.map((i: { amountMinor: number }) => i.amountMinor).sort()).toEqual([14700, 9900, 9900].sort());
      expect(res.body.scheduled.items).toHaveLength(3);
      expect(res.body.scheduled.items[0].effectiveFrom).toBe('2026-12-31T13:00:00.000Z');
      expect(res.body.scheduled.saversCommissionBps).toEqual([
        { rateBps: 1500, effectiveFrom: '2026-12-31T13:00:00.000Z', reason: 'Renewal 2027' },
      ]);
      expect(res.body.scheduled.sellMoreAgreements).toHaveLength(1);
      expect(res.body.current.saversCommissionBps).toBeNull();

      expect(await t.prisma.modulePrice.count({ where: { organisationId: orgId } })).toBe(6);
      const audit = await t.prisma.auditLog.findMany({ where: { organisationId: orgId, area: AuditArea.COMMERCIAL_SETTINGS } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        action: PRICE_AUDIT_ACTION,
        actorName: 'Sam Saveful',
        previousValue: { items: [
          { priceKey: 'MFC_CONNECT', siteId: null, amountMinor: 14700 },
          { priceKey: 'MFC', siteId: null, amountMinor: 9900 },
          { priceKey: 'CONNECT', siteId: null, amountMinor: 9900 },
        ] },
        newValue: { effectiveFrom: '2027-01-01', saversCommissionBps: 1500, reason: 'Renewal 2027' },
      });

      // In January the scheduled rows are current.
      t.clock.at = new Date('2027-01-02T00:00:00Z');
      const jan = await http().get(`/api/v1/admin/organisations/${orgId}/prices`).set('Authorization', `Bearer ${platformAdmin}`).expect(200);
      expect(jan.body.current.saversCommissionBps.rateBps).toBe(1500);
      expect(jan.body.scheduled.items).toEqual([]);
    });

    it('a site price beats the org price for that site only', async () => {
      await postNewPrices(platformAdmin, {
        items: [{ priceKey: 'MFC_CONNECT', siteId: siteIds[0], amountMinor: 10000 }],
      }).expect(201);
      const res = await http()
        .get(`/api/v1/admin/organisations/${orgId}/monthly-fee-preview`)
        .set('Authorization', `Bearer ${platformAdmin}`)
        .expect(200);
      expect(res.body.next.sites[0].monthlyFeeMinor).toBe(10000);
      expect(res.body.next.sites[1].monthlyFeeMinor).toBe(14700);
    });

    it.each([
      ['mid-month', '2027-01-15'],
      ['this month', '2026-12-01'],
      ['past', '2026-01-01'],
      ['not a date', '2027-13-01'],
    ])('effectiveFrom %s → 400 SAVERS_INVALID_PRICE', async (_label, effectiveFrom) => {
      const res = await postNewPrices(platformAdmin, { effectiveFrom }).expect(400);
      expect(res.body.code).toBe('SAVERS_INVALID_PRICE');
      expect(await t.prisma.modulePrice.count({ where: { organisationId: orgId } })).toBe(3);
    });

    it('rejects a blank reason, an empty change, per-site Sell More, duplicates and a foreign site', async () => {
      expect((await postNewPrices(platformAdmin, { reason: ' ' }).expect(400)).body.code).toBe('SAVERS_REASON_REQUIRED');
      expect((await postNewPrices(platformAdmin, { items: [] }).expect(400)).body.code).toBe('SAVERS_INVALID_PRICE');
      expect(
        (await postNewPrices(platformAdmin, { items: [{ priceKey: 'SELL_MORE', siteId: siteIds[0], amountMinor: 9900 }] }).expect(400)).body.code,
      ).toBe('SAVERS_INVALID_PRICE');
      expect(
        (
          await postNewPrices(platformAdmin, {
            items: [
              { priceKey: 'MFC', amountMinor: 1 },
              { priceKey: 'MFC', amountMinor: 2 },
            ],
          }).expect(400)
        ).body.code,
      ).toBe('SAVERS_INVALID_PRICE');
      expect(
        (await postNewPrices(platformAdmin, { items: [{ priceKey: 'MFC', siteId: otherOrgSiteId, amountMinor: 1 }] }).expect(404)).body.code,
      ).toBe('SAVERS_FORBIDDEN_SITE');
      await postNewPrices(platformAdmin, { items: [{ priceKey: 'MFC', amountMinor: -1 }] }).expect(400);
      expect(await t.prisma.modulePrice.count({ where: { organisationId: orgId } })).toBe(3);
      expect(await t.prisma.auditLog.count({ where: { organisationId: orgId } })).toBe(0);
    });

    it('an enterprise without prices shows missing lines, not $0', async () => {
      await t.prisma.modulePrice.deleteMany({ where: { organisationId: orgId } });
      const res = await http()
        .get(`/api/v1/admin/organisations/${orgId}/monthly-fee-preview`)
        .set('Authorization', `Bearer ${platformAdmin}`)
        .expect(200);
      expect(res.body.current.complete).toBe(false);
      expect(res.body.current.sites[0].monthlyFeeMinor).toBeNull();
    });
  });
});
