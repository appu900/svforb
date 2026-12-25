/**
 * S8a over HTTP: B11/B12 collections (no consumer PII, R-COL-11), B13 verify-code (every R-COL-03 error, the per-site
 * lock), B14 handover, the C10 swipe and status, C11 acknowledge-receipt (E21), allow-late (R-ORD-31), E5 and E6.
 * Responses are checked against the zod contract and written to the contract fixtures under savers:contract:write.
 */
import { randomUUID } from 'crypto';
import { OrgRole, OrgType, SaversOrder, VenueType } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import {
  AllowLateSchema,
  CollectionsSchema,
  ConsumerOrderStatusSchema,
  ErrorBodySchema,
  EventsBatchSchema,
  NoShowDataSchema,
  OrderCollectedDataSchema,
  PreparationSchema,
  ReceiptAckSchema,
  ReceiptAcknowledgedDataSchema,
  RedemptionSchema,
  VerifiedOrderSchema,
} from '../../src/modules/internal-api/contract/internal-savers.contract';
import { RedisService } from '../../src/infra/redis/redis.service';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { NoShowService } from '../../src/modules/savers/collections/no-show.service';
import { CollectionCodeCrypto } from '../../src/modules/savers/orders/collection-code.crypto';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { internalHeaders } from './utils/internal-sign';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp, SiteRole } from './utils/savers-app';

/** Monday 30 Nov 2026, 11:00 in Melbourne; the window is 15:00–17:00 local (04:00–06:00Z). */
const NOW = new Date('2026-11-30T00:00:00Z');
const OPEN = new Date('2026-11-30T04:30:00Z');
const END = new Date('2026-11-30T06:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const BUYER = 'usr_665f1c2ab3d4e5f6a7b8c9d0';
const OTHER = 'usr_665f1c2ab3d4e5f6a7b8c9d1';

describe('S8a collections and redemption over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let site2: number;
  let bag: string;
  let staff: string;
  let staff2: string;
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const codes = () => t.app.get(CollectionCodeCrypto);

  const internal = (method: 'GET' | 'POST', path: string, body: unknown, consumer: string | null, key?: string) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const headers = internalHeaders(method, path, raw, t.clock.now(), consumer ? { consumer, consumerName: 'Sam' } : {});
    if (key) headers['Idempotency-Key'] = key;
    const req = method === 'GET' ? http().get(path) : http().post(path);
    return raw ? req.set(headers).send(raw) : req.set(headers);
  };
  const swipe = (orderId: string, consumer = BUYER, key: string = randomUUID()) =>
    internal('POST', `/api/v1/internal/savers/orders/${orderId}/redeem`, undefined, consumer, key);
  const status = (orderId: string, consumer = BUYER) => internal('GET', `/api/v1/internal/savers/orders/${orderId}/status`, undefined, consumer);
  const ack = (orderId: string, consumer = BUYER) =>
    internal('POST', `/api/v1/internal/savers/orders/${orderId}/acknowledge-receipt`, undefined, consumer, randomUUID());
  const verify = (code: string, site = siteId, token = staff) =>
    http().post('/api/v1/savers/collections/verify-code').set(as(token)).send({ siteId: site, code });
  const handover = (orderId: string, key: string = randomUUID(), site = siteId, token = staff) =>
    http().post(`/api/v1/savers/orders/${orderId}/handover`).set(as(token)).set('Idempotency-Key', key).send({ siteId: site });
  const allowLate = (orderId: string, minutes: number, token = staff) =>
    http().post(`/api/v1/savers/orders/${orderId}/allow-late`).set(as(token)).send({ minutes });
  const fails = (res: request.Response, statusCode: number, code: string) => {
    expect(res.status).toBe(statusCode);
    expect(ErrorBodySchema.parse(res.body).code).toBe(code);
    return res.body as { details?: Record<string, unknown> };
  };

  /** Checkout + the provider says paid + the app's payment-status check → AWAITING_COLLECTION with a code. */
  const paidOrder = async (consumer = BUYER, quantity = 1, listing = bag): Promise<{ order: SaversOrder; code: string }> => {
    const listingRow = await t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: listing } });
    const body = {
      siteRef: `site_${listingRow.siteId}`, lines: [{ listingId: listing, quantity }], fulfilmentType: 'SELF_COLLECT',
      termsAccepted: true, saveCard: false, expectedTotalMinor: listingRow.saverPriceMinor * quantity,
    };
    const res = (await internal('POST', '/api/v1/internal/savers/checkout', body, consumer, randomUUID()).expect(201)).body as { orderId: string };
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await internal('POST', `/api/v1/internal/savers/orders/${res.orderId}/payment-status`, undefined, consumer).expect(200);
    const order = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId }, include: { code: true } });
    expect(order.status).toBe('AWAITING_COLLECTION');
    return { order, code: codes().decrypt(order.code!.codeCipher) };
  };
  /** A code that is not in use at either site. */
  const unusedCode = async (): Promise<string> => {
    const taken = new Set((await t.prisma.collectionCode.findMany()).map((c) => codes().decrypt(c.codeCipher)));
    let n = 100000;
    while (taken.has(String(n))) n++;
    return String(n);
  };
  const collectedEvents = () => t.prisma.outboxEvent.findMany({ where: { type: 'savers.order.collected' } });
  /** R-COL-11: nothing that identifies the consumer, anywhere in a business response. */
  const expectNoPii = (body: unknown) => {
    const json = JSON.stringify(body);
    for (const needle of ['usr_', 'Sam', 'email', 'phone', 'displayName', 'consumer', 'purchaser', 'firstName']) expect(json).not.toContain(needle);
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
    t.payments.fakeReset();
    t.realtime.collected = [];
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    await prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    await t.app.get(MarketSettingsService).invalidateMarket('AU');
    const redis = t.app.get(RedisService).getClient();
    const keys = await redis.keys('savers:code-*');
    if (keys.length) await redis.del(...keys);

    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, name: 'Local Bakery', venueType: VenueType.BAKERY, region: 'AU' })).id;
    const siteData = { marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng };
    siteId = (await createSite(prisma, orgId, { name: 'South Yarra', ...siteData })).id;
    site2 = (await createSite(prisma, orgId, { name: 'Richmond', ...siteData })).id;
    for (const s of [siteId, site2]) await prisma.saversSite.create({ data: { organisationId: orgId, siteId: s } });
    bag = (await insertListing(prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 10 })).publicId;

    const owner = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: owner.id, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    const mkStaff = async (site: number) => {
      const u = await createUser(prisma);
      await prisma.orgMemeberShip.create({ data: { userId: u.id, organisationId: orgId } });
      await prisma.siteAccess.create({ data: { userId: u.id, siteId: site, organisationId: orgId, siteRole: SiteRole.STAFF, grantedBy: owner.id } });
      return t.token({ sub: u.id, orgId, orgType: OrgType.BUSINESS_MULTI, siteId: site, siteRole: SiteRole.STAFF });
    };
    staff = await mkStaff(siteId);
    staff2 = await mkStaff(site2);
  });

  describe('B11 / B12', () => {
    it('groups awaiting orders by window, counts items, shows no consumer details', async () => {
      const later = (
        await insertListing(t.prisma, {
          organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, name: 'Bread Bag', quantityTotal: 5,
          collectionStart: new Date('2026-11-30T06:00:00Z'), collectionEnd: new Date('2026-11-30T07:00:00Z'),
        })
      ).publicId;
      await paidOrder(BUYER, 2);
      await paidOrder(OTHER, 1);
      await paidOrder(BUYER, 3, later);
      await internal('POST', '/api/v1/internal/savers/checkout', {
        siteRef: `site_${siteId}`, lines: [{ listingId: bag, quantity: 1 }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600,
      }, OTHER, randomUUID()).expect(201); // unpaid: never shown

      const res = await http().get(`/api/v1/savers/collections?siteId=${siteId}`).set(as(staff)).expect(200);
      const view = CollectionsSchema.parse(res.body);
      expect(view.siteTimezone).toBe('Australia/Melbourne');
      expect(view.awaiting.map((w) => [w.windowStart, w.orders.length])).toEqual([['2026-11-30T04:00:00.000Z', 2], ['2026-11-30T06:00:00.000Z', 1]]);
      expect(view.counts).toEqual({ awaitingOrders: 3, itemsToPrepare: 6 });
      expect(view.awaiting[0].orders[0]).toMatchObject({ lines: [{ name: 'Bakery Bag', quantity: 2 }], paymentStatus: 'PAID', giftOrNominee: false });
      expectNoPii(res.body);
      recordFixture('business/collections-view.json', res.body, 'response200');

      const prep = await http().get(`/api/v1/savers/collections/preparation?siteId=${siteId}&date=2026-11-30`).set(as(staff)).expect(200);
      expect(PreparationSchema.parse(prep.body)).toEqual({
        orders: 3, items: 6,
        windows: [
          { windowStart: '2026-11-30T04:00:00.000Z', windowEnd: '2026-11-30T06:00:00.000Z', items: 3, products: [{ name: 'Bakery Bag', quantity: 3, kind: 'BAG', imageUrl: null }] },
          { windowStart: '2026-11-30T06:00:00.000Z', windowEnd: '2026-11-30T07:00:00.000Z', items: 3, products: [{ name: 'Bread Bag', quantity: 3, kind: 'BAG', imageUrl: null }] },
        ],
      });
      expectNoPii(prep.body);
      recordFixture('business/collections-preparation.json', prep.body, 'response200');

      // Another day is empty; another site's staff cannot look.
      expect((await http().get(`/api/v1/savers/collections?siteId=${siteId}&date=2026-12-01`).set(as(staff)).expect(200)).body.counts).toEqual({ awaitingOrders: 0, itemsToPrepare: 0 });
      fails(await http().get(`/api/v1/savers/collections?siteId=${siteId}`).set(as(staff2)), 404, 'SAVERS_FORBIDDEN_SITE');
    });

    it('just collected (last 30 min), in grace after the window, no-shows', async () => {
      const a = await paidOrder(BUYER);
      const b = await paidOrder(OTHER);
      const c = await paidOrder(BUYER);
      const swipedAt = new Date(END.getTime() - 10 * 60_000);
      t.clock.at = swipedAt;
      await swipe(a.order.publicId).expect(200);
      await t.prisma.saversOrder.update({ where: { id: c.order.id }, data: { status: 'NO_SHOW', noShowAt: swipedAt } });
      t.clock.at = new Date(END.getTime() + 5 * 60_000);
      const view = CollectionsSchema.parse((await http().get(`/api/v1/savers/collections?siteId=${siteId}`).set(as(staff)).expect(200)).body);
      expect(view.justCollected).toEqual([expect.objectContaining({ orderId: a.order.publicId, method: 'CONSUMER_SWIPE', collectedAt: swipedAt.toISOString() })]);
      expect(view.awaiting).toEqual([]);
      expect(view.afterWindow.inGrace).toEqual([
        expect.objectContaining({ orderId: b.order.publicId, graceEndsAt: new Date(END.getTime() + b.order.noShowGraceMinutes * 60_000).toISOString() }),
      ]);
      expect(view.afterWindow.noShows.map((n) => n.orderId)).toEqual([c.order.publicId]);
      t.clock.at = new Date(swipedAt.getTime() + 31 * 60_000);
      expect((await http().get(`/api/v1/savers/collections?siteId=${siteId}`).set(as(staff)).expect(200)).body.justCollected).toEqual([]);
    });
  });

  describe('B13 verify-code (R-COL-03, E6)', () => {
    it('valid in the window → order summary; before the window → SAVERS_NOT_IN_WINDOW; verifying never redeems', async () => {
      const { order, code } = await paidOrder();
      const early = fails(await verify(code), 409, 'SAVERS_NOT_IN_WINDOW');
      expect(early.details).toEqual({ collectionStart: '2026-11-30T04:00:00.000Z', collectionEnd: END.toISOString(), lateUntil: null });
      t.clock.at = OPEN;
      const res = await verify(code).expect(200);
      expect(VerifiedOrderSchema.parse(res.body)).toMatchObject({ orderId: order.publicId, shortRef: `#${order.reference.slice(-4)}`, lines: [{ name: 'Bakery Bag', quantity: 1 }] });
      expectNoPii(res.body);
      recordFixture('business/collections-verify-code.json', res.body, 'response200');
      await verify(code).expect(200);
      expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('AWAITING_COLLECTION');
    });

    it('distinct errors: invalid, wrong site, used, cancelled, no-show', async () => {
      t.clock.at = OPEN;
      const invalid = fails(await verify(await unusedCode()), 400, 'SAVERS_CODE_INVALID');
      recordFixture('business/collections-verify-code.json', invalid, 'response400Invalid');
      const there = (await insertListing(t.prisma, { organisationId: orgId, siteId: site2, lat: HERE.lat, lng: HERE.lng })).publicId;
      const other = await paidOrder(OTHER, 1, there);
      fails(await verify(other.code), 400, 'SAVERS_CODE_WRONG_SITE');

      const used = await paidOrder();
      await handover(used.order.publicId).expect(200);
      const usedRes = fails(await verify(used.code), 409, 'SAVERS_ALREADY_COLLECTED');
      expect(usedRes.details).toMatchObject({ method: 'RETAILER_CODE' });
      recordFixture('business/collections-verify-code.json', usedRes, 'response409AlreadyCollected');

      const cancelled = await paidOrder();
      await t.prisma.saversOrder.update({ where: { id: cancelled.order.id }, data: { status: 'CANCELLED_BY_BUSINESS' } });
      await t.prisma.collectionCode.update({ where: { orderId: cancelled.order.id }, data: { status: 'VOID' } });
      fails(await verify(cancelled.code), 409, 'SAVERS_ORDER_CANCELLED');

      const noShow = await paidOrder(OTHER);
      await t.prisma.saversOrder.update({ where: { id: noShow.order.id }, data: { status: 'NO_SHOW' } });
      await t.prisma.collectionCode.update({ where: { orderId: noShow.order.id }, data: { status: 'VOID' } });
      fails(await verify(noShow.code), 409, 'SAVERS_NO_SHOW_FINAL');
    });

    it('5 wrong codes at a site in 10 minutes lock that site for 15 minutes (not the other site)', async () => {
      t.clock.at = OPEN;
      const { code } = await paidOrder();
      const wrong = await unusedCode();
      for (let i = 0; i < 5; i++) fails(await verify(wrong), 400, 'SAVERS_CODE_INVALID');
      const locked = fails(await verify(code), 429, 'SAVERS_CODE_LOCKED');
      expect(locked.details?.lockedUntil).toEqual(expect.any(String));
      recordFixture('business/collections-verify-code.json', locked, 'response429Locked');
      fails(await verify(wrong, site2, staff2), 400, 'SAVERS_CODE_INVALID');
    });

    it('another site’s staff → 404 SAVERS_FORBIDDEN_SITE', async () => {
      const { code } = await paidOrder();
      fails(await verify(code, siteId, staff2), 404, 'SAVERS_FORBIDDEN_SITE');
    });
  });

  describe('B14 handover', () => {
    it('collects as RETAILER_CODE, retry with the same key → same 200, then everything else gets ALREADY_COLLECTED', async () => {
      const { order } = await paidOrder();
      t.clock.at = OPEN;
      const key = randomUUID();
      const res = await handover(order.publicId, key).expect(200);
      expect(RedemptionSchema.parse(res.body)).toEqual({ status: 'COLLECTED', collectedAt: OPEN.toISOString() });
      recordFixture('business/collections-handover.json', res.body, 'response200');
      t.clock.at = new Date(OPEN.getTime() + 1000);
      expect((await handover(order.publicId, key).expect(200)).body).toEqual(res.body);
      const again = fails(await handover(order.publicId), 409, 'SAVERS_ALREADY_COLLECTED');
      recordFixture('business/collections-handover.json', again, 'response409AlreadyCollected');
      fails(await swipe(order.publicId), 409, 'SAVERS_ALREADY_COLLECTED');

      const done = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id }, include: { code: true, authorisations: true, events: true } });
      expect(done).toMatchObject({ status: 'COLLECTED', redemptionMethod: 'RETAILER_CODE', redeemedByType: 'BUSINESS_USER', receiptAckState: 'PENDING', payoutState: 'PENDING' });
      expect(done.code?.status).toBe('USED');
      expect(done.authorisations.map((a) => a.status)).toEqual(['VOID']);
      expect(done.events.filter((e) => e.type === 'REDEEMED')).toHaveLength(1);
      const outcomes = await t.prisma.foodOutcome.findMany();
      expect(outcomes).toEqual([expect.objectContaining({ pathway: 'SOLD_TO_CONSUMER', units: 1, weightBasis: 'UNKNOWN', valueMinor: 600, siteId })]);
      const events = await collectedEvents();
      expect(events).toHaveLength(1);
      const data = OrderCollectedDataSchema.parse((events[0].payload as { data: unknown }).data);
      expect(data).toMatchObject({ method: 'RETAILER_CODE', collectorRef: null, purchaserRef: BUYER, foodRecipientRef: BUYER, receiptAckRequired: true });
      expect(t.realtime.collected).toEqual([expect.objectContaining({ orderId: order.publicId, method: 'RETAILER_CODE', siteId })]);
    });

    it('an order at another site → 404; before the window → SAVERS_NOT_IN_WINDOW', async () => {
      const { order } = await paidOrder();
      fails(await handover(order.publicId, randomUUID(), site2, staff2), 404, 'SAVERS_FORBIDDEN_SITE');
      fails(await handover(order.publicId), 409, 'SAVERS_NOT_IN_WINDOW');
    });
  });

  describe('C10 swipe and status', () => {
    it('status says when the swipe is possible; the swipe collects once (CONSUMER_SWIPE)', async () => {
      const { order } = await paidOrder();
      const before = ConsumerOrderStatusSchema.parse((await status(order.publicId).expect(200)).body);
      expect(before).toMatchObject({ status: 'AWAITING_COLLECTION', canSwipeNow: false, receiptAckState: 'NOT_REQUIRED' });
      recordFixture('internal/order-status.json', before, 'response200NotOpen');
      fails(await swipe(order.publicId), 409, 'SAVERS_NOT_IN_WINDOW');

      t.clock.at = OPEN;
      expect((await status(order.publicId).expect(200)).body.canSwipeNow).toBe(true);
      const res = await swipe(order.publicId).expect(200);
      expect(RedemptionSchema.parse(res.body)).toEqual({ status: 'COLLECTED', collectedAt: OPEN.toISOString() });
      recordFixture('internal/redeem.json', res.body, 'response200');
      const after = ConsumerOrderStatusSchema.parse((await status(order.publicId).expect(200)).body);
      expect(after).toMatchObject({ status: 'COLLECTED', canSwipeNow: false, redemptionMethod: 'CONSUMER_SWIPE', collectedAt: OPEN.toISOString() });
      recordFixture('internal/order-status.json', after, 'response200Collected');
      const again = fails(await swipe(order.publicId), 409, 'SAVERS_ALREADY_COLLECTED');
      recordFixture('internal/redeem.json', again, 'response409AlreadyCollected');

      const done = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id }, include: { code: true, authorisations: true } });
      expect(done).toMatchObject({ redeemedByType: 'CONSUMER', redeemedByRef: BUYER, receiptAckState: 'NOT_REQUIRED' });
      expect(done.code?.status).toBe('VOID');
      expect(done.authorisations.map((a) => a.status)).toEqual(['USED']);
      const events = await collectedEvents();
      const batch = EventsBatchSchema.parse(JSON.parse(JSON.stringify({ events: [{ eventId: events[0].eventId, ...(events[0].payload as object) }] })));
      expect(OrderCollectedDataSchema.parse(batch.events[0].data)).toMatchObject({ method: 'CONSUMER_SWIPE', collectorRef: BUYER, receiptAckRequired: false });
      recordFixture('events/savers.order.collected.json', batch);
      fails(await ack(order.publicId), 409, 'SAVERS_RECEIPT_ACK_NOT_REQUIRED');
    });

    it('a stranger gets 404 for status and swipe; no consumer header → 401', async () => {
      const { order } = await paidOrder();
      t.clock.at = OPEN;
      expect((await status(order.publicId, OTHER)).status).toBe(404);
      expect((await swipe(order.publicId, OTHER)).status).toBe(404);
      expect((await internal('POST', `/api/v1/internal/savers/orders/${order.publicId}/redeem`, undefined, null, randomUUID())).status).toBe(401);
      expect((await swipe(order.publicId, BUYER, 'not-a-uuid')).status).toBe(400);
    });

    it('a revoked authorisation → SAVERS_NOT_AUTHORISED_COLLECTOR', async () => {
      const { order } = await paidOrder();
      t.clock.at = OPEN;
      await t.prisma.collectionAuthorisation.updateMany({ where: { orderId: order.id }, data: { status: 'REVOKED', revokedAt: OPEN } });
      fails(await swipe(order.publicId), 403, 'SAVERS_NOT_AUTHORISED_COLLECTOR');
    });

    it('E5: after a no-show → SAVERS_NO_SHOW_FINAL; cancelled → SAVERS_ORDER_CANCELLED; refunded → SAVERS_ORDER_REFUNDED', async () => {
      const a = await paidOrder();
      const b = await paidOrder();
      const c = await paidOrder();
      t.clock.at = OPEN;
      await t.prisma.saversOrder.update({ where: { id: a.order.id }, data: { status: 'NO_SHOW' } });
      await t.prisma.saversOrder.update({ where: { id: b.order.id }, data: { status: 'CANCELLED_BY_CONSUMER' } });
      await t.prisma.saversOrder.update({ where: { id: c.order.id }, data: { refundState: 'FULL' } });
      fails(await swipe(a.order.publicId), 409, 'SAVERS_NO_SHOW_FINAL');
      fails(await swipe(b.order.publicId), 409, 'SAVERS_ORDER_CANCELLED');
      fails(await swipe(c.order.publicId), 409, 'SAVERS_ORDER_REFUNDED');
    });
  });

  describe('E21: acknowledge receipt after a staff handover', () => {
    it('only the food recipient, only after RETAILER_CODE; twice → one event', async () => {
      const { order } = await paidOrder();
      t.clock.at = OPEN;
      fails(await ack(order.publicId), 409, 'SAVERS_RECEIPT_ACK_NOT_REQUIRED');
      await handover(order.publicId).expect(200);
      expect((await status(order.publicId).expect(200)).body).toMatchObject({ status: 'COLLECTED', receiptAckState: 'PENDING', redemptionMethod: 'RETAILER_CODE' });
      expect((await ack(order.publicId, OTHER)).status).toBe(404);

      const first = await ack(order.publicId).expect(200);
      expect(ReceiptAckSchema.parse(first.body)).toEqual({ receiptAckState: 'ACKNOWLEDGED' });
      recordFixture('internal/acknowledge-receipt.json', first.body, 'response200');
      await ack(order.publicId).expect(200);
      const rows = await t.prisma.outboxEvent.findMany({ where: { type: 'savers.order.receipt_acknowledged' } });
      expect(rows).toHaveLength(1);
      expect(ReceiptAcknowledgedDataSchema.parse((rows[0].payload as { data: unknown }).data)).toEqual({ orderId: order.publicId, foodRecipientRef: BUYER });
      const done = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id }, include: { events: true } });
      expect(done).toMatchObject({ receiptAckState: 'ACKNOWLEDGED', status: 'COLLECTED', payoutState: 'PENDING' });
      expect(done.events.filter((e) => e.type === 'RECEIPT_ACKNOWLEDGED')).toHaveLength(1);
    });
  });

  describe('B11.1 allow late (R-ORD-31)', () => {
    it('after the window: swipe refused, staff allow 15 min, swipe works; only extends; audited', async () => {
      t.ordersQueue.noShows = [];
      const { order } = await paidOrder();
      t.clock.at = new Date(END.getTime() + 10 * 60_000);
      fails(await swipe(order.publicId), 409, 'SAVERS_NOT_IN_WINDOW');
      const res = await allowLate(order.publicId, 15).expect(200);
      const expected = new Date(END.getTime() + 25 * 60_000).toISOString();
      expect(AllowLateSchema.parse(res.body)).toEqual({ orderId: order.publicId, lateUntil: expected });
      recordFixture('business/collections-allow-late.json', res.body, 'response200');
      expect((await allowLate(order.publicId, 15).expect(200)).body.lateUntil).toBe(expected);
      // S8b: the no-show check moves with the deadline (late time + 30 min grace).
      expect(t.ordersQueue.noShows.filter((n) => n.orderId === order.id).map((n) => n.dueAt)).toEqual([
        new Date(END.getTime() + 30 * 60_000).toISOString(),
        new Date(END.getTime() + 55 * 60_000).toISOString(),
      ]);
      expect((await status(order.publicId).expect(200)).body).toMatchObject({ canSwipeNow: true, lateUntil: expected });
      await swipe(order.publicId).expect(200);
      fails(await allowLate(order.publicId, 30), 409, 'SAVERS_ALREADY_COLLECTED');
      expect(await t.prisma.orderEvent.count({ where: { orderId: order.id, type: 'LATE_ALLOWED' } })).toBe(1);
      expect((await allowLate(order.publicId, 20)).status).toBe(400);
      fails(await allowLate(order.publicId, 15, staff2), 404, 'SAVERS_FORBIDDEN_SITE');
    });
  });

  describe('S8b no-show (R-ORD-30, E5)', () => {
    it('after window + grace: listed under no-shows, status NO_SHOW, swipe / code / late refused; event recorded', async () => {
      const { order, code } = await paidOrder();
      t.clock.at = new Date(END.getTime() + 30 * 60_000);
      expect(await t.app.get(NoShowService).markNoShow(order.id)).toBe(true);

      const view = CollectionsSchema.parse((await http().get(`/api/v1/savers/collections?siteId=${siteId}&date=2026-11-30`).set(as(staff)).expect(200)).body);
      expect(view.afterWindow.noShows.map((o) => o.orderId)).toEqual([order.publicId]);
      expect(view.afterWindow.inGrace).toEqual([]);
      expect(view.awaiting).toEqual([]);
      expectNoPii(view);
      expect(ConsumerOrderStatusSchema.parse((await status(order.publicId).expect(200)).body)).toMatchObject({ status: 'NO_SHOW', canSwipeNow: false });
      fails(await swipe(order.publicId), 409, 'SAVERS_NO_SHOW_FINAL');
      fails(await verify(code), 409, 'SAVERS_NO_SHOW_FINAL');
      fails(await handover(order.publicId), 409, 'SAVERS_NO_SHOW_FINAL');
      fails(await allowLate(order.publicId, 15), 409, 'SAVERS_NO_SHOW_FINAL');

      const events = await t.prisma.outboxEvent.findMany({ where: { type: 'savers.order.no_show' } });
      const batch = EventsBatchSchema.parse(JSON.parse(JSON.stringify({ events: [{ eventId: events[0].eventId, ...(events[0].payload as object) }] })));
      expect(NoShowDataSchema.parse(batch.events[0].data)).toEqual({ orderId: order.publicId, purchaserRef: BUYER });
      recordFixture('events/savers.order.no_show.json', batch);
    });
  });
});
