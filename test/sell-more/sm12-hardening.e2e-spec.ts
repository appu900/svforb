import { OrgRole, OrgType, SiteRole } from '@prisma/client';
import { FakePaymentProvider } from '../../src/modules/payments/fake-payment.provider';
import { PAYMENT_PROVIDER } from '../../src/modules/payments/payment-provider.interface';
import { SellMoreHealthService } from '../../src/modules/sell-more/jobs/health.service';
import { createUser } from '../utils/db';
import { SaversTestApp } from '../savers/utils/savers-app';
import { ROUTES } from './utils/routes';
import { NOW, TestBusiness, adminToken, api, approve, business, buyBody, confirmedOrder, createSellMoreApp, expectStockAddsUp, finishedOrder, offerBody, publishedListing, resetSellMore, runJob, setNow, tokenFor } from './utils/sell-more-app';

type Client = ReturnType<typeof api>;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

describe('SM12 hardening', () => {
  let t: SaversTestApp;
  let seller: TestBusiness;
  let buyer: TestBusiness;
  let other: TestBusiness;
  let sell: Client;
  let shop: Client;
  let shop2: Client;

  beforeAll(async () => {
    t = await createSellMoreApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    process.env.SELL_MORE_ENABLED = 'true';
    await resetSellMore(t);
    setNow(t, NOW);
    seller = await business(t, { name: 'Fresh Valley Dairy' });
    await approve(t, seller);
    buyer = await business(t, { name: 'Green Leaf Catering' });
    await approve(t, buyer, { seller: false, type: 'FOOD_SERVICE' });
    other = await business(t, { name: 'Harbour Wholesale' });
    await approve(t, other);
    [sell, shop, shop2] = [seller, buyer, other].map((b) => api(t, b.token));
  });
  afterEach(() => expectStockAddsUp(t));

  const call = (who: Client, route: string, ids: Record<string, string> = {}) => {
    const [method, pattern] = route.split(' ');
    const path = pattern.replace(/:(\w+)/g, (_, key: string) => ids[key] ?? (key === 'code' ? 'AU' : key === 'id' ? 'nothing-here' : '999999'));
    // Lists that need a side or a site get one, so the answer is about permission and not about a missing field.
    const list = pattern.replace('/sell-more/', '');
    const query = ['orders', 'offers', 'threads'].includes(list)
      ? `?role=SELLER&siteId=${buyer.site.id}`
      : list === 'recalls'
        ? '?role=SELLER'
        : /^(home|market(\/:id)?|inventory|lots|listings|reports\/.+)$/.test(list)
          ? `?siteId=${buyer.site.id}`
          : '';
    const url = method === 'GET' ? path + query : path;
    const m = method.toLowerCase() as Method;
    return m === 'get' || m === 'delete' ? who[m](url) : who[m](path, {});
  };

  // ─── Routes ──────────────────────────────────────────────────────────────

  it('every route has a decided access rule, and the list has nothing extra', () => {
    const express = t.app.getHttpAdapter().getInstance() as { router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] } };
    const real = express.router.stack
      .flatMap((l) => (l.route ? Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route?.path.replace('/api/v1', '')}`) : []))
      .filter((r) => r.includes('sell-more') && !r.startsWith('HEAD'));
    expect([...new Set(real)].sort()).toEqual(Object.keys(ROUTES).sort());
  });

  it('no login → 401, switch off → 404, for every route', async () => {
    for (const route of Object.keys(ROUTES)) expect([route, (await call(api(t, 'not-a-token'), route)).status]).toEqual([route, 401]);
    process.env.SELL_MORE_ENABLED = 'false';
    for (const route of Object.keys(ROUTES)) expect([route, (await call(sell, route)).status]).toEqual([route, 404]);
  });

  it('Saveful’s own routes refuse every business, and a charity gets nothing at all', async () => {
    const charity = await business(t, { type: OrgType.CHARITY_SINGLE });
    for (const [route, access] of Object.entries(ROUTES)) {
      if (access === 'ADMIN') expect([route, (await call(sell, route)).status]).toEqual([route, 403]);
      // Writes may be refused for their empty body first.
      else expect([route, [400, 404]]).toEqual([route, expect.arrayContaining([(await call(api(t, charity.token), route)).status])]);
    }
  });

  it('staff without permission can only open the start page', async () => {
    const user = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: buyer.org.id, orgRole: OrgRole.ORG_MEMBER } });
    await t.prisma.siteAccess.create({ data: { userId: user.id, siteId: buyer.site.id, organisationId: buyer.org.id, siteRole: SiteRole.STAFF, grantedBy: buyer.user.id } });
    const staff = api(t, tokenFor(t, user, buyer.org, buyer.site));
    for (const [route, access] of Object.entries(ROUTES)) {
      const { status } = await call(staff, route);
      if (access === 'MEMBER') expect([route, status]).toEqual([route, 200]);
      else expect([route, route.startsWith('GET') ? [403, 404] : [400, 403, 404]]).toEqual([route, expect.arrayContaining([status])]);
    }
  });

  it('R-SM-PER-02: another approved business gets 404 for everything that isn’t theirs', async () => {
    const { listing, lot } = await publishedListing(t, seller);
    const order = await confirmedOrder(t, seller, buyer, listing.id);
    const offer = (await shop.post(`/sell-more/market/${listing.id}/offers`, offerBody(buyer, { format: 'CARTON', quantity: 30, priceMinor: 1050 })).expect(201)).body;
    const search = (await shop.post('/sell-more/saved-searches', { name: 'Dairy', filters: {}, alert: false })).body;
    const recall = (await sell.post('/sell-more/recalls', { productId: lot.product.id, batchNumber: 'L2391', reason: 'Glass', instructions: 'Do not use it.', contact: { name: 'Sam', phone: '0390000000', email: 'r@x.example' }, legalConfirmed: true }).expect(201)).body;
    const ids: Record<string, string> = { lots: lot.id, listings: listing.id, orders: order.id, offers: offer.id, threads: order.threadId, 'saved-searches': search.id, recalls: recall.id };
    for (const route of Object.keys(ROUTES)) {
      const kind = /^\w+ \/sell-more\/([\w-]+)\/:id/.exec(route)?.[1];
      if (!kind || !ids[kind]) continue;
      const { status } = await call(shop2, route, { id: ids[kind] });
      expect([route, route.startsWith('GET') ? [404] : [400, 404]]).toEqual([route, expect.arrayContaining([status])]);
    }
  });

  // ─── Scenarios without a test of their own yet ───────────────────────────

  it('T8: a whole-lot offer and a carton purchase at the same moment: one wins', async () => {
    for (let i = 0; i < 5; i++) {
      const { listing } = await publishedListing(t, seller, {}, { batchNumber: `T8-${i}` });
      const res = await Promise.all([shop.post(`/sell-more/market/${listing.id}/offers`, offerBody(buyer)), shop2.post(`/sell-more/market/${listing.id}/buy`, buyBody(other))]);
      expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    }
  });

  it('T10: with the timers stopped a late answer is still refused, and the sweep cleans up once', async () => {
    const { listing } = await publishedListing(t, seller);
    const order = (await shop.post(`/sell-more/market/${listing.id}/buy`, buyBody(buyer)).expect(201)).body;
    setNow(t, '2026-12-14T03:00:01Z');
    const late = await sell.post(`/sell-more/orders/${order.id}/confirm`, { version: order.version }).expect(409);
    expect(late.body.code).toBe('SELL_MORE_EXPIRED');
    await Promise.all([runJob(t, 'orders.timers'), runJob(t, 'orders.timers')]);
    expect((await shop.get(`/sell-more/orders/${order.id}`)).body.status).toBe('EXPIRED');
    expect(await t.prisma.sellMoreOrderEvent.count({ where: { toStatus: 'EXPIRED' } })).toBe(1);
  });

  it('T11: the buyer confirms while the timer does: one completion, one charge', async () => {
    const { listing } = await publishedListing(t, seller);
    const order = await confirmedOrder(t, seller, buyer, listing.id);
    const collected = (await sell.post(`/sell-more/orders/${order.id}/collected`, { version: order.version }).expect(200)).body;
    setNow(t, new Date(Date.parse(collected.autoConfirmsAt) + 1000));
    await Promise.all([shop.post(`/sell-more/orders/${order.id}/receive`, { version: collected.version, format: 'CARTON', acceptedQuantity: 40 }), runJob(t, 'orders.timers'), runJob(t, 'orders.timers')]);
    expect((await shop.get(`/sell-more/orders/${order.id}`)).body.status).toBe('COMPLETED');
    expect(await t.prisma.sellMoreOrderEvent.count({ where: { toStatus: 'COMPLETED' } })).toBe(1);
    expect(await t.prisma.sellMoreCharge.count({ where: { kind: 'COMMISSION' } })).toBe(1);
    expect(await t.prisma.foodOutcome.count({ where: { module: 'SELL_MORE' } })).toBe(1);
  });

  it('T14: switching the module off in the middle of a month doesn’t avoid that month’s fee', async () => {
    await t.prisma.orgModule.updateMany({ where: { organisationId: seller.org.id }, data: { enabled: false, updatedAt: new Date('2027-01-15T00:00:00Z') } });
    await t.prisma.sellMoreProfile.deleteMany({ where: { organisationId: other.org.id } });
    setNow(t, '2027-01-31T16:00:00Z');
    await runJob(t, 'fees.month-end');
    expect(await t.prisma.sellMoreCharge.findMany()).toMatchObject([{ kind: 'TOP_UP', amountMinor: 9900, organisationId: seller.org.id }]);
  });

  it('T15: a new rate doesn’t touch an order that was already made', async () => {
    const { listing } = await publishedListing(t, seller);
    const before = await confirmedOrder(t, seller, buyer, listing.id);
    const admin = api(t, (await adminToken(t)).token);
    await admin.post('/admin/sell-more/markets/AU/settings', { effectiveFrom: '2026-12-14', reason: 'New rate', commission: { calc: 'FLAT', rateBps: 500 } }).expect((r) => expect(r.status).toBeLessThan(300));
    setNow(t, '2026-12-14T03:00:00Z');
    const collected = (await sell.post(`/sell-more/orders/${before.id}/collected`, { version: before.version }).expect(200)).body;
    await shop.post(`/sell-more/orders/${before.id}/receive`, { version: collected.version, format: 'CARTON', acceptedQuantity: 40 }).expect(200);
    await finishedOrder(t, seller, buyer, listing.id);
    expect((await t.prisma.sellMoreOrder.findMany({ orderBy: { id: 'asc' } })).map((o) => o.commissionMinor)).toEqual([4800, 2400]);
  });

  it('T20: switching Sell More on and off never talks to Stripe', async () => {
    const pay = t.app.get<FakePaymentProvider>(PAYMENT_PROVIDER);
    pay.serviceInvoices.clear();
    const admin = api(t, (await adminToken(t)).token);
    for (const on of [false, true, false]) await admin.put(`/admin/organisations/${seller.org.id}/modules`, { org: { SELL_MORE: on }, reason: 'Test' }).expect(200);
    expect(pay.serviceInvoices.size).toBe(0);
    expect(await t.prisma.sellMoreCharge.count()).toBe(0);
    expect(await t.prisma.businessCharge.count()).toBe(0);
  });

  it('a seller with overdue fees can’t publish, and nobody can buy their own stock from another login', async () => {
    const { listing } = await publishedListing(t, other);
    const colleague = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: colleague.id, organisationId: other.org.id, orgRole: OrgRole.ORG_ADMIN } });
    const res = await api(t, tokenFor(t, colleague, other.org, other.site)).post(`/sell-more/market/${listing.id}/buy`, buyBody(other));
    expect([404, 409]).toContain(res.status);
    await t.prisma.sellMoreProfile.update({ where: { organisationId: seller.org.id }, data: { feesBlockedAt: NOW } });
    await expect(publishedListing(t, seller)).rejects.toThrow();
    expect(await t.prisma.sellMoreListing.count({ where: { organisationId: seller.org.id, status: 'LIVE' } })).toBe(0);
  });

  it('a delivery can’t be answered with more than was ordered, less than nothing or part of a carton', async () => {
    const { listing } = await publishedListing(t, seller);
    const order = await confirmedOrder(t, seller, buyer, listing.id);
    const { version } = (await sell.post(`/sell-more/orders/${order.id}/collected`, { version: order.version }).expect(200)).body;
    for (const acceptedQuantity of [41, -1, 1.5, '40']) await shop.post(`/sell-more/orders/${order.id}/receive`, { version, format: 'CARTON', acceptedQuantity, reason: 'DAMAGED' }).expect(400);
    expect((await shop.get(`/sell-more/orders/${order.id}`)).body.status).toBe('DELIVERED');
  });

  it('R-SM-BUY-07: one buyer can hold up stock with at most 20 open requests', async () => {
    const { listing, product } = await publishedListing(t, seller, {}, { pallets: 40 });
    for (let i = 0; i < 20; i++) await shop.post(`/sell-more/market/${listing.id}/buy`, buyBody(buyer)).expect(201);
    expect((await shop.post(`/sell-more/market/${listing.id}/buy`, buyBody(buyer)).expect(409)).body.code).toBe('SELL_MORE_OPEN_LIMIT');
    const second = (await publishedListing(t, seller, {}, { batchNumber: 'L2377' }, product)).listing;
    expect((await shop.post(`/sell-more/market/${second.id}/offers`, offerBody(buyer)).expect(409)).body.code).toBe('SELL_MORE_OPEN_LIMIT');
  });

  it('health check: quiet when all is well, and finds wrong stock and stopped timers', async () => {
    const health = t.app.get(SellMoreHealthService);
    const { listing } = await publishedListing(t, seller);
    await shop.post(`/sell-more/market/${listing.id}/buy`, buyBody(buyer)).expect(201);
    await t.prisma.sellMoreNotice.updateMany({ data: { status: 'SENT' } });
    expect(await health.check()).toEqual({});
    setNow(t, '2026-12-14T04:00:00Z');
    await t.prisma.sellMoreListing.update({ where: { publicId: listing.id }, data: { heldUnits: { increment: 12 } } });
    expect(await health.check()).toEqual({ SELL_MORE_STOCK_MISMATCH: 1, SELL_MORE_ORDERS_STUCK: 1 });
    await t.prisma.sellMoreListing.update({ where: { publicId: listing.id }, data: { heldUnits: { decrement: 12 } } });
  });
});
