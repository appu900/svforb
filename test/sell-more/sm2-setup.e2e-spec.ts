import { AuditArea, EnterpriseRole, OrgRole, OrgType, SiteRole } from '@prisma/client';
import { randomUUID } from 'crypto';
import { SaversTestApp } from '../savers/utils/savers-app';
import { createSite, createUser } from '../utils/db';
import { TERMS, TestBusiness, adminToken, api, approve, business, createSellMoreApp, resetSellMore, tokenFor } from './utils/sell-more-app';

const DETAILS = {
  roles: { seller: true, buyer: true },
  businessType: 'MANUFACTURER',
  contactName: 'Sam Seller',
  contactPhone: '03 9000 0000',
  contactEmail: 'sam@example.test',
  abn: '51 824 753 556',
  foodRegistrations: [{ state: 'VIC', number: 'REG-1' }],
};

describe('SM2 setup, roles and approval', () => {
  let t: SaversTestApp;
  let b: TestBusiness;
  let admin: ReturnType<typeof api>;

  beforeAll(async () => {
    t = await createSellMoreApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await resetSellMore(t);
    b = await business(t);
    admin = api(t, (await adminToken(t)).token);
  });

  const member = async (over: { canSell?: boolean; canBuy?: boolean; siteRole?: SiteRole; enterpriseRole?: EnterpriseRole }) => {
    const user = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: b.org.id, orgRole: OrgRole.ORG_MEMBER, canSell: over.canSell, canBuy: over.canBuy, enterpriseRole: over.enterpriseRole } });
    await t.prisma.siteAccess.create({ data: { userId: user.id, organisationId: b.org.id, siteId: b.site.id, siteRole: over.siteRole ?? SiteRole.STAFF, grantedBy: b.user.id } });
    return { user, api: api(t, tokenFor(t, user, b.org, b.site)) };
  };

  it('goes from nothing to approved, and approval switches selling on', async () => {
    const me = api(t, b.token);
    const start = await me.get('/sell-more/setup').expect(200);
    expect(start.body).toMatchObject({ status: 'NONE', canSell: false, canBuy: false, moduleOn: false, terms: { version: TERMS, accepted: false } });

    const saved = await me.put('/sell-more/setup', DETAILS).expect(200);
    expect(saved.body.descriptionPreview).toBe('Victorian manufacturer');
    expect(saved.body.steps.map((s: { key: string; state: string }) => [s.key, s.state])).toEqual([
      ['BUSINESS_DETAILS', 'DONE'],
      ['BUSINESS_TYPE', 'DONE'],
      ['FOOD_REGISTRATION', 'DONE'],
      ['PAYMENT_CARD', 'TO_DO'],
      ['TERMS', 'TO_DO'],
    ]);
    const key = randomUUID();
    const sent = await me.post('/sell-more/setup/submit', { termsVersion: TERMS, accepted: true }, key).expect(200);
    expect(sent.body.status).toBe('PENDING');
    await me.post('/sell-more/setup/submit', { termsVersion: TERMS, accepted: true }, key).expect(200);

    const queue = await admin.get('/admin/sell-more/businesses?status=PENDING').expect(200);
    expect(queue.body.rows).toEqual([expect.objectContaining({ organisationId: b.org.id, actions: ['APPROVE', 'REJECT'] })]);
    await admin.post(`/admin/sell-more/businesses/${b.org.id}/approve`, { reason: 'Checked ABN and registration' }).expect(200);

    const done = await me.get('/sell-more/setup').expect(200);
    expect(done.body).toMatchObject({ status: 'APPROVED', moduleOn: true, canSell: true, canBuy: true, blockers: ['SELL_MORE_CARD_REQUIRED'] });
    expect(await t.prisma.sellMoreNotice.count({ where: { organisationId: b.org.id, type: 'SELL_MORE_APPROVED' } })).toBe(1);
    expect(await t.prisma.auditLog.count({ where: { organisationId: b.org.id, area: AuditArea.SELL_MORE } })).toBeGreaterThanOrEqual(3);
  });

  it('two admins at once give one result', async () => {
    const me = api(t, b.token);
    await me.put('/sell-more/setup', DETAILS).expect(200);
    await me.post('/sell-more/setup/submit', { termsVersion: TERMS, accepted: true }).expect(200);
    const path = `/admin/sell-more/businesses/${b.org.id}`;
    const res = await Promise.all([admin.post(`${path}/approve`, { reason: 'Looks good' }), admin.post(`${path}/reject`, { reason: 'Not sure' })]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('refuses to submit unfinished steps, a bad ABN and old terms', async () => {
    const me = api(t, b.token);
    await me.put('/sell-more/setup', { ...DETAILS, abn: '12345678901' }).expect(200);
    const res = await me.post('/sell-more/setup/submit', { termsVersion: TERMS, accepted: true }).expect(409);
    expect(res.body).toMatchObject({ code: 'SELL_MORE_WRONG_STATUS', details: { missing: ['BUSINESS_DETAILS'] } });
    expect((await me.post('/sell-more/setup/submit', { termsVersion: 'old', accepted: true }).expect(403)).body.code).toBe('SELL_MORE_TERMS_REQUIRED');
  });

  it('R-SM-VER-08 a new ABN sends an approved business back for approval', async () => {
    await approve(t, b);
    const res = await api(t, b.token).put('/sell-more/setup', { ...DETAILS, abn: '83 914 571 673' }).expect(200);
    expect(res.body).toMatchObject({ status: 'PENDING', canSell: false, canBuy: false });
  });

  it('an approved buyer that adds selling keeps buying while it waits', async () => {
    await approve(t, b, { seller: false });
    const me = api(t, b.token);
    await me.put('/sell-more/setup', { ...DETAILS, abn: undefined }).expect(200);
    const res = await me.post('/sell-more/setup/submit', { termsVersion: TERMS, accepted: true }).expect(200);
    expect(res.body).toMatchObject({ status: 'APPROVED', canBuy: true, canSell: false });
    expect((await admin.get('/admin/sell-more/businesses?status=PENDING').expect(200)).body.rows).toHaveLength(1);
    await admin.post(`/admin/sell-more/businesses/${b.org.id}/reject`, { reason: 'No registration' }).expect(200);
    expect((await me.get('/sell-more/setup').expect(200)).body).toMatchObject({ status: 'APPROVED', canBuy: true, roles: { seller: false, buyer: true } });
  });

  it('suspends and restores', async () => {
    await approve(t, b);
    await admin.post(`/admin/sell-more/businesses/${b.org.id}/suspend`, { reason: 'Food safety complaint' }).expect(200);
    const me = api(t, b.token);
    expect((await me.get('/sell-more/setup').expect(200)).body).toMatchObject({ status: 'SUSPENDED', reason: 'Food safety complaint', canSell: false, canBuy: false, blockers: expect.arrayContaining(['SELL_MORE_SUSPENDED']) });
    expect((await me.put('/sell-more/setup', DETAILS).expect(403)).body.code).toBe('SELL_MORE_SUSPENDED');
    await admin.post(`/admin/sell-more/businesses/${b.org.id}/unsuspend`, { reason: 'Resolved' }).expect(200);
    expect((await me.get('/sell-more/setup').expect(200)).body.status).toBe('APPROVED');
  });

  it('every decision needs a reason and a platform admin', async () => {
    await approve(t, b);
    const path = `/admin/sell-more/businesses/${b.org.id}/suspend`;
    expect((await admin.post(path, { reason: 'x' }).expect(400)).body.code).toBe('SELL_MORE_REASON_REQUIRED');
    await api(t, b.token).post(path, { reason: 'I approve myself' }).expect(403);
  });

  describe('permissions (R-SM-PER)', () => {
    beforeEach(() => approve(t, b));

    it('staff see only what they were given, and can’t give themselves more', async () => {
      const staff = await member({ canBuy: true });
      const setup = await staff.api.get('/sell-more/setup').expect(200);
      expect(setup.body).toMatchObject({ canSell: false, canBuy: true, contactEmail: null, abn: null, actions: [] });
      for (const call of [staff.api.put('/sell-more/setup', DETAILS), staff.api.put(`/sell-more/members/${staff.user.id}`, { canSell: true, canBuy: true }), staff.api.get('/sell-more/members'), staff.api.get('/sell-more/payment-method'), staff.api.post('/sell-more/payment-method/setup')]) {
        expect((await call.expect(403)).body.code).toBe('SELL_MORE_NO_PERMISSION');
      }
    });

    it('head office changes a member; its own row is locked', async () => {
      const staff = await member({});
      const me = api(t, b.token);
      const { body } = await me.get('/sell-more/members').expect(200);
      expect(body.rows).toEqual(expect.arrayContaining([expect.objectContaining({ userId: b.user.id, locked: true, canSell: true }), expect.objectContaining({ userId: staff.user.id, locked: false, canSell: false, siteName: 'Main site' })]));
      expect((await me.put(`/sell-more/members/${staff.user.id}`, { canSell: true, canBuy: false }).expect(200)).body).toMatchObject({ canSell: true, canBuy: false });
      expect((await me.put(`/sell-more/members/${b.user.id}`, { canSell: false, canBuy: false }).expect(403)).body.code).toBe('SELL_MORE_NO_PERMISSION');
      const other = await business(t);
      await me.put(`/sell-more/members/${other.user.id}`, { canSell: true, canBuy: true }).expect(404);
    });

    it.each([[OrgType.CHARITY_SINGLE], [OrgType.FARMER_CONSUMER]])('%s gets 404', async (type) => {
      const c = await business(t, { type });
      await api(t, c.token).get('/sell-more/setup').expect(404);
    });

    it('a driver gets 404', async () => {
      const user = await createUser(t.prisma);
      await t.prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: b.org.id } });
      const token = t.token({ sub: user.id, email: user.email, orgId: b.org.id, orgType: b.org.organizationType, siteId: b.site.id, siteRole: SiteRole.DRIVER });
      await api(t, token).get('/sell-more/setup').expect(404);
    });

    it('a site without a registration for its state is not ready', async () => {
      await createSite(t.prisma, b.org.id, { name: 'Sydney', state: 'NSW', postcode: '2000', marketCode: 'AU', latitude: -33.8, longitude: 151.2 });
      const { body } = await api(t, b.token).get('/sell-more/setup').expect(200);
      expect(body.sites).toEqual([expect.objectContaining({ name: 'Main site', ready: true }), expect.objectContaining({ name: 'Sydney', ready: false, missing: ['FOOD_REGISTRATION'] })]);
    });
  });
});
