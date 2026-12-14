/**
 * S9b over HTTP: B10.1 "Close Savers for today" (CONTRACT B.4, SPEC §5.9 R-CLS-01, R-PERM-04): the preview, one
 * transaction that pauses today's listings (scheduled ones withdrawn) and cancels today's paid orders by the business,
 * refunds sent by the queue with the fee share charged to the business (R-PAY-04), once per site and day.
 * Responses are checked against the zod contract and written to the contract fixtures under savers:contract:write.
 */
import { randomUUID } from 'crypto';
import { OrgRole, OrgType, SaversOrder } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import {
  ClosePreviewSchema,
  CloseResultSchema,
  ErrorBodySchema,
  EventsBatchSchema,
  OrderCancelledDataSchema,
} from '../../src/modules/internal-api/contract/internal-savers.contract';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { fakeFeeMinor } from '../../src/modules/payments/fake-payment.provider';
import { RefundService } from '../../src/modules/savers/refunds/refund.service';
import { ModuleSwitchService } from '../../src/modules/marketplace-core/modules/module-switch.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { internalHeaders } from './utils/internal-sign';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp, SiteRole } from './utils/savers-app';

/** Monday 30 Nov 2026, 11:00 in Melbourne; today's window 15:00–17:00 local (04:00–06:00Z). */
const NOW = new Date('2026-11-30T00:00:00Z');
const TOMORROW = { collectionStart: new Date('2026-12-01T04:00:00Z'), collectionEnd: new Date('2026-12-01T06:00:00Z') };
const HERE = { lat: -37.8396, lng: 144.9924 };
const BUYER = 'usr_665f1c2ab3d4e5f6a7b8c9d0';
const OTHER = 'usr_665f1c2ab3d4e5f6a7b8c9d1';

describe('S9b store closure over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let site2: number;
  let today: string;
  let scheduled: string;
  let tomorrow: string;
  let owner: string;
  let siteAdmin: string;
  let staff: string;
  let otherSiteAdmin: string;
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const preview = (token = owner, site = siteId) => http().get(`/api/v1/savers/sites/${site}/close-preview`).set(as(token));
  const close = (body: unknown = { reason: 'CLOSING_EARLY', note: 'Oven broke' }, token = owner, key: string | null = randomUUID(), site = siteId) => {
    const req = http().post(`/api/v1/savers/sites/${site}/close-today`).set(as(token));
    return (key ? req.set('Idempotency-Key', key) : req).send(body as object);
  };
  const fails = (res: request.Response, statusCode: number, code?: string) => {
    expect(res.status).toBe(statusCode);
    if (code) expect(ErrorBodySchema.parse(res.body).code).toBe(code);
  };
  const internal = (method: 'GET' | 'POST', path: string, body: unknown, consumer: string, key?: string) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const headers = internalHeaders(method, path, raw, t.clock.now(), { consumer, consumerName: 'Sam' });
    if (key) headers['Idempotency-Key'] = key;
    const req = method === 'GET' ? http().get(path) : http().post(path);
    return raw ? req.set(headers).set('Content-Type', 'application/json').send(raw) : req.set(headers);
  };
  const paidOrder = async (listingId: string, consumer = BUYER, quantity = 1): Promise<SaversOrder> => {
    const body = { siteRef: `site_${siteId}`, lines: [{ listingId, quantity }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600 * quantity };
    const res = (await internal('POST', '/api/v1/internal/savers/checkout', body, consumer, randomUUID()).expect(201)).body as { orderId: string };
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await internal('POST', `/api/v1/internal/savers/orders/${res.orderId}/payment-status`, undefined, consumer).expect(200);
    return t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
  };
  const listing = (publicId: string) => t.prisma.saversListing.findUniqueOrThrow({ where: { publicId } });

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    process.env.SAVERS_ENABLED = 'true';
    t.payments.fakeReset();
    t.realtime.cancelled = [];
    t.notifier.sent = [];
    t.payoutsQueue.refunds = [];
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    await prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    await t.app.get(MarketSettingsService).invalidateMarket('AU');
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, name: 'Local Bakery', region: 'AU' })).id;
    const siteData = { marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng };
    siteId = (await createSite(prisma, orgId, { name: 'South Yarra', ...siteData })).id;
    site2 = (await createSite(prisma, orgId, { name: 'Richmond', ...siteData })).id;
    for (const s of [siteId, site2]) await prisma.saversSite.create({ data: { organisationId: orgId, siteId: s } });
    const base = { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng };
    today = (await insertListing(prisma, { ...base, name: 'Bakery Bag', quantityTotal: 10 })).publicId;
    scheduled = (await insertListing(prisma, { ...base, name: 'Late Bag', quantityTotal: 4, status: 'SCHEDULED', availableFrom: new Date('2026-11-30T02:00:00Z') })).publicId;
    tomorrow = (await insertListing(prisma, { ...base, name: 'Tomorrow Bag', quantityTotal: 5, ...TOMORROW })).publicId;

    const ownerUser = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: ownerUser.id, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: ownerUser.id, orgId, orgType: OrgType.BUSINESS_MULTI });
    const mk = async (site: number, siteRole: SiteRole) => {
      const u = await createUser(prisma);
      await prisma.orgMemeberShip.create({ data: { userId: u.id, organisationId: orgId } });
      await prisma.siteAccess.create({ data: { userId: u.id, siteId: site, organisationId: orgId, siteRole, grantedBy: ownerUser.id } });
      return t.token({ sub: u.id, orgId, orgType: OrgType.BUSINESS_MULTI, siteId: site, siteRole });
    };
    siteAdmin = await mk(siteId, SiteRole.SITE_ADMIN);
    staff = await mk(siteId, SiteRole.STAFF);
    otherSiteAdmin = await mk(site2, SiteRole.SITE_ADMIN);
  });

  it('preview → close-today: today paused / withdrawn, today’s orders cancelled by the business, refunds queued', async () => {
    const a = await paidOrder(today);
    const b = await paidOrder(today, OTHER, 2);
    const later = await paidOrder(tomorrow);
    const fee600 = fakeFeeMinor(600);
    const fee1200 = fakeFeeMinor(1200);

    const p = ClosePreviewSchema.parse((await preview().expect(200)).body);
    expect(p.ordersToRefund.map((o) => [o.orderId, o.grossMinor])).toEqual([[a.publicId, 600], [b.publicId, 1200]]);
    expect(p.ordersToRefund[1]).toMatchObject({ reference: b.reference, shortRef: `#${b.reference.slice(-4)}`, lines: [{ name: 'Bakery Bag', quantity: 2 }] });
    expect(p.listingsToPause).toEqual([{ id: today, name: 'Bakery Bag' }, { id: scheduled, name: 'Late Bag' }]);
    expect(p.feeChargedToBusinessMinorEstimate).toBe(fee600 + fee1200);
    recordFixture('business/close-preview.json', p, 'response200');

    const key = randomUUID();
    const res = await close(undefined, siteAdmin, key);
    expect(res.status).toBe(200);
    expect(CloseResultSchema.parse(res.body)).toEqual({ refundedOrders: 2, pausedListings: 2 });
    recordFixture('business/close-today.json', res.body, 'response200');

    expect(await listing(today)).toMatchObject({ status: 'PAUSED', pausedReason: 'STORE_CLOSED', quantitySold: 0 }); // units back, not on sale
    expect(await listing(scheduled)).toMatchObject({ status: 'WITHDRAWN', quantityWithdrawn: 4 });
    expect(await listing(tomorrow)).toMatchObject({ status: 'LIVE' });
    for (const o of [a, b]) {
      expect(await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: o.id } })).toMatchObject({ status: 'CANCELLED_BY_BUSINESS', cancelReason: 'CLOSING_EARLY', refundState: 'FULL' });
    }
    expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: later.id } })).status).toBe('AWAITING_COLLECTION');
    expect(t.realtime.cancelled.map((c) => [c.orderId, c.by])).toEqual([[a.publicId, 'BUSINESS'], [b.publicId, 'BUSINESS']]);
    expect(t.notifier.sent.filter((n) => n.type === 'SAVERS_ORDER_CANCELLED')).toEqual([]);

    // Refunds after the commit, by the queue (R-CLS-01): pending until the job runs.
    const refunds = await t.prisma.refund.findMany({ orderBy: { id: 'asc' } });
    expect(refunds.map((r) => [r.reason, r.businessCaused, r.status, r.amountMinor])).toEqual([
      ['STORE_CLOSED', true, 'PENDING', 600],
      ['STORE_CLOSED', true, 'PENDING', 1200],
    ]);
    expect(t.payoutsQueue.refunds).toEqual(refunds.map((r) => r.id));
    for (const r of refunds) await t.app.get(RefundService).execute(r.id);
    const charges = await t.prisma.businessCharge.findMany({ orderBy: { id: 'asc' } });
    expect(charges.map((c) => [c.reason, c.amountMinor, c.status])).toEqual([['STORE_CLOSED', fee600, 'OPEN'], ['STORE_CLOSED', fee1200, 'OPEN']]);

    const events = await t.prisma.outboxEvent.findMany({ where: { type: 'savers.order.cancelled' }, orderBy: { id: 'asc' } });
    const batch = EventsBatchSchema.parse(JSON.parse(JSON.stringify({ events: [{ eventId: events[0].eventId, ...(events[0].payload as object) }] })));
    expect(OrderCancelledDataSchema.parse(batch.events[0].data)).toEqual({ orderId: a.publicId, purchaserRef: BUYER, by: 'BUSINESS', reason: 'CLOSING_EARLY', refundMinor: 600 });

    const closure = await t.prisma.siteClosure.findFirstOrThrow();
    expect(closure).toMatchObject({ siteId, reason: 'CLOSING_EARLY', note: 'Oven broke', idempotencyKey: key, refundedOrders: 2, pausedListings: 2 });
    expect(await t.prisma.auditLog.count({ where: { action: 'SAVERS_STORE_CLOSED' } })).toBe(1);

    // Once per site and day: a repeat (any key) returns the first result and changes nothing.
    expect((await close({ reason: 'OTHER' }, owner).expect(200)).body).toEqual({ refundedOrders: 2, pausedListings: 2 });
    expect(await t.prisma.refund.count()).toBe(2);
    expect(ClosePreviewSchema.parse((await preview().expect(200)).body)).toEqual({ ordersToRefund: [], listingsToPause: [], feeChargedToBusinessMinorEstimate: 0 });
  });

  it('R-PERM-04: staff 403; another site’s admin 404; owner and the site admin may; reason and key required', async () => {
    fails(await preview(staff), 403);
    fails(await close(undefined, staff), 403);
    fails(await preview(otherSiteAdmin), 404, 'SAVERS_FORBIDDEN_SITE');
    fails(await close(undefined, otherSiteAdmin), 404, 'SAVERS_FORBIDDEN_SITE');
    expect((await preview(siteAdmin)).status).toBe(200);
    fails(await close({}, owner), 400);
    fails(await close({ reason: 'BORED' }, owner), 400);
    fails(await close(undefined, owner, null), 400);
    expect(await t.prisma.siteClosure.count()).toBe(0);
    expect((await listing(today)).status).toBe('LIVE');
  });

  it('a business-paused listing is re-paused as STORE_CLOSED; one Saveful paused stays as it is', async () => {
    await t.prisma.saversListing.update({ where: { publicId: today }, data: { status: 'PAUSED', pausedReason: 'BUSINESS' } });
    await t.prisma.saversListing.update({ where: { publicId: scheduled }, data: { status: 'PAUSED', pausedReason: 'ADMIN_SUSPENDED' } });
    expect(ClosePreviewSchema.parse((await preview().expect(200)).body).listingsToPause).toEqual([{ id: today, name: 'Bakery Bag' }]);
    expect((await close().expect(200)).body).toEqual({ refundedOrders: 0, pausedListings: 1 });
    expect(await listing(today)).toMatchObject({ status: 'PAUSED', pausedReason: 'STORE_CLOSED' });
    expect(await listing(scheduled)).toMatchObject({ status: 'PAUSED', pausedReason: 'ADMIN_SUSPENDED' });
  });
  describe('S15 mandatory scenarios (TESTING §4)', () => {
    it('E9: store closure with 3 paid orders → 3 refunds, fee share charged to the business, listings paused', async () => {
      const orders = [await paidOrder(today), await paidOrder(today, OTHER), await paidOrder(today, BUYER, 2)];
      const res = await close();
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ refundedOrders: 3 });
      for (const o of orders) {
        expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('CANCELLED_BY_BUSINESS');
      }
      expect(t.payoutsQueue.refunds).toHaveLength(3);
      expect(await listing(today)).toMatchObject({ status: 'PAUSED', pausedReason: 'STORE_CLOSED' });
    });

    it('E19: Savers switched OFF at a site with live listings and paid orders → listings hidden, orders intact', async () => {
      const paid = await paidOrder(today);
      await t.prisma.orgModule.upsert({
        where: { organisationId_module: { organisationId: orgId, module: 'SAVERS' } },
        create: { organisationId: orgId, module: 'SAVERS', enabled: true },
        update: { enabled: true },
      });
      await t.app.get(ModuleSwitchService).apply(
        orgId,
        { sites: [{ siteId, module: 'SAVERS', enabled: false }] },
        { userId: null, name: 'E19', email: 'e19@example.test' },
        'E19 scenario',
      );
      const l = await listing(today);
      expect(l.status).toBe('PAUSED');
      expect(l.pausedReason).toBe('MODULE_OFF');
      const order = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: paid.id } });
      expect(order.status).toBe(paid.status); // still paid and collectable
      expect(order.refundedMinor ?? 0).toBe(0);
      // Hidden from buyers: a new checkout on it is refused.
      const body = { siteRef: `site_${siteId}`, lines: [{ listingId: today, quantity: 1 }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600 };
      const res = await internal('POST', '/api/v1/internal/savers/checkout', body, OTHER, randomUUID());
      expect(res.status).toBeGreaterThanOrEqual(400);
    });
  });
});
