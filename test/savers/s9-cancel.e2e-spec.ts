/**
 * S9a over HTTP: C12.1 cancel-preview and cancel (CONTRACT C.5): purchaser only, the cut-off (E7), a repeat returns
 * the same 200, the order's state errors, and the `savers.order.cancelled` / `savers.order.refunded` events.
 * Responses are checked against the zod contract and written to the contract fixtures under savers:contract:write.
 */
import { randomUUID } from 'crypto';
import { OrgType, SaversOrder } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import {
  CancelPreviewSchema,
  CancelResultSchema,
  ErrorBodySchema,
  EventsBatchSchema,
  OrderCancelledDataSchema,
  OrderRefundedDataSchema,
} from '../../src/modules/internal-api/contract/internal-savers.contract';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { internalHeaders } from './utils/internal-sign';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

/** Monday 30 Nov 2026, 11:00 in Melbourne; the window is 15:00–17:00 local (04:00–06:00Z); AU cut-off 120 min. */
const NOW = new Date('2026-11-30T00:00:00Z');
const CUTOFF = new Date('2026-11-30T02:00:00Z');
const OPEN = new Date('2026-11-30T04:30:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const BUYER = 'usr_665f1c2ab3d4e5f6a7b8c9d0';
const OTHER = 'usr_665f1c2ab3d4e5f6a7b8c9d1';

describe('S9a consumer cancel over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let siteId: number;
  let bag: string;
  const http = () => request(t.app.getHttpServer());

  const internal = (method: 'GET' | 'POST', path: string, body: unknown, consumer: string | null, key?: string) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const headers = internalHeaders(method, path, raw, t.clock.now(), consumer ? { consumer, consumerName: 'Sam' } : {});
    if (key) headers['Idempotency-Key'] = key;
    const req = method === 'GET' ? http().get(path) : http().post(path);
    return raw ? req.set(headers).set('Content-Type', 'application/json').send(raw) : req.set(headers);
  };
  const preview = (orderId: string, consumer = BUYER) => internal('GET', `/api/v1/internal/savers/orders/${orderId}/cancel-preview`, undefined, consumer);
  const cancel = (orderId: string, body: unknown = {}, consumer = BUYER, key: string | undefined = randomUUID()) =>
    internal('POST', `/api/v1/internal/savers/orders/${orderId}/cancel`, body, consumer, key);
  const fails = (res: request.Response, statusCode: number, code: string) => {
    expect(res.status).toBe(statusCode);
    expect(ErrorBodySchema.parse(res.body).code).toBe(code);
    return res.body as { details?: Record<string, unknown> };
  };

  const paidOrder = async (consumer = BUYER): Promise<SaversOrder> => {
    const at = t.clock.at;
    t.clock.at = NOW;
    const body = { siteRef: `site_${siteId}`, lines: [{ listingId: bag, quantity: 1 }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600 };
    const res = (await internal('POST', '/api/v1/internal/savers/checkout', body, consumer, randomUUID()).expect(201)).body as { orderId: string };
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await internal('POST', `/api/v1/internal/savers/orders/${res.orderId}/payment-status`, undefined, consumer).expect(200);
    t.clock.at = at;
    return t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
  };
  const eventBatch = async (type: string) => {
    const [e] = await t.prisma.outboxEvent.findMany({ where: { type } });
    return EventsBatchSchema.parse(JSON.parse(JSON.stringify({ events: [{ eventId: e.eventId, ...(e.payload as object) }] })));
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
    t.realtime.cancelled = [];
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    await prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    await t.app.get(MarketSettingsService).invalidateMarket('AU');
    const orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_SINGLE, name: 'Local Bakery', region: 'AU' })).id;
    siteId = (await createSite(prisma, orgId, { name: 'South Yarra', marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng })).id;
    await prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    bag = (await insertListing(prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 10 })).publicId;
  });

  it('preview → cancel → the same 200 again; events cancelled + refunded', async () => {
    const order = await paidOrder();
    const before = CancelPreviewSchema.parse((await preview(order.publicId).expect(200)).body);
    expect(before).toEqual({
      orderId: order.publicId, canCancel: true, cancelCutoffAt: CUTOFF.toISOString(), refundMinor: 600, currency: 'AUD', siteTimezone: 'Australia/Melbourne', blockedReason: null,
    });
    recordFixture('internal/cancel-preview.json', before, 'response200');

    const res = await cancel(order.publicId, { reason: 'Plans changed' });
    expect(res.status).toBe(200);
    expect(CancelResultSchema.parse(res.body)).toEqual({ orderId: order.publicId, status: 'CANCELLED_BY_CONSUMER', refundMinor: 600, currency: 'AUD' });
    recordFixture('internal/cancel.json', res.body, 'response200');
    expect((await cancel(order.publicId, {}).expect(200)).body).toEqual(res.body);
    expect(await t.prisma.refund.count()).toBe(1);

    const after = CancelPreviewSchema.parse((await preview(order.publicId).expect(200)).body);
    expect(after).toMatchObject({ canCancel: false, refundMinor: 0, blockedReason: 'NOT_CANCELLABLE' });
    recordFixture('internal/cancel-preview.json', after, 'response200Cancelled');

    const cancelled = await eventBatch('savers.order.cancelled');
    expect(OrderCancelledDataSchema.parse(cancelled.events[0].data)).toEqual({
      orderId: order.publicId, purchaserRef: BUYER, by: 'CONSUMER', reason: 'Plans changed', refundMinor: 600,
    });
    recordFixture('events/savers.order.cancelled.json', cancelled);
    const refunded = await eventBatch('savers.order.refunded');
    expect(OrderRefundedDataSchema.parse(refunded.events[0].data)).toEqual({
      orderId: order.publicId, purchaserRef: BUYER, refundMinor: 600, totalRefundedMinor: 600, partial: false,
    });
    recordFixture('events/savers.order.refunded.json', refunded);
  });

  it('E7: 1 s past the cut-off → 409 SAVERS_CANCEL_TOO_LATE { cancelCutoffAt }', async () => {
    const order = await paidOrder();
    t.clock.at = new Date(CUTOFF.getTime() + 1000);
    expect(CancelPreviewSchema.parse((await preview(order.publicId).expect(200)).body)).toMatchObject({ canCancel: false, blockedReason: 'TOO_LATE' });
    const res = await cancel(order.publicId);
    expect(fails(res, 409, 'SAVERS_CANCEL_TOO_LATE').details).toEqual({ cancelCutoffAt: CUTOFF.toISOString() });
    recordFixture('internal/cancel.json', res.body, 'response409TooLate');
  });

  it('not the purchaser → 404; no Idempotency-Key or a long reason → 400; no consumer → 401', async () => {
    const order = await paidOrder();
    expect((await preview(order.publicId, OTHER)).status).toBe(404);
    expect((await cancel(order.publicId, {}, OTHER)).status).toBe(404);
    expect((await cancel(order.publicId, {}, BUYER, '')).status).toBe(400);
    expect((await cancel(order.publicId, { reason: 'x'.repeat(501) })).status).toBe(400);
    expect((await internal('POST', `/api/v1/internal/savers/orders/${order.publicId}/cancel`, {}, null, randomUUID())).status).toBe(401);
    expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('AWAITING_COLLECTION');
  });

  it('a collected order → its state error', async () => {
    const order = await paidOrder();
    t.clock.at = OPEN;
    await internal('POST', `/api/v1/internal/savers/orders/${order.publicId}/redeem`, undefined, BUYER, randomUUID()).expect(200);
    const res = await cancel(order.publicId);
    fails(res, 409, 'SAVERS_ALREADY_COLLECTED');
    recordFixture('internal/cancel.json', res.body, 'response409AlreadyCollected');
  });
});
