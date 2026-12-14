/**
 * S7b over HTTP: the paid path (signed Stripe webhooks → AWAITING_COLLECTION, code, authorisation, `savers.order.paid`),
 * payment-status on app return, reservation expiry (E2, E22), late success after expiry (both branches), duplicate
 * webhooks (E3), and saved cards. Responses are checked against the zod contract and written to the contract fixtures
 * under savers:contract:write.
 */
import { randomUUID } from 'crypto';
import {
  CollectionAuthorisationStatus,
  OrgType,
  OutboxEvent,
  PaymentFailureReason,
  SaversListingStatus,
  SaversOrderStatus,
  StockReservationStatus,
  VenueType,
} from '@prisma/client';
import * as request from 'supertest';
// No esModuleInterop: a default import of stripe is undefined at runtime (see billing/services/stripe.service.ts).
// eslint-disable-next-line @typescript-eslint/no-require-imports
import Stripe = require('stripe');
import { seedSavers } from '../../prisma/seed-savers';
import {
  ErrorBodySchema,
  EventsBatchSchema,
  OrderPaidDataSchema,
  PaymentStatusSchema,
  SavedCardsSchema,
} from '../../src/modules/internal-api/contract/internal-savers.contract';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { fakeFeeMinor } from '../../src/modules/payments/fake-payment.provider';
import { CollectionCodeCrypto } from '../../src/modules/savers/orders/collection-code.crypto';
import { OrderPaymentService } from '../../src/modules/savers/orders/order-payment.service';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { internalHeaders } from './utils/internal-sign';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const BUYER = 'usr_665f1c2ab3d4e5f6a7b8c9d0';
const OTHER = 'usr_665f1c2ab3d4e5f6a7b8c9d1';
/** ATO's published example ABN (valid checksum). */
const ABN = '51824753556';
const signer = new Stripe('sk_test_signing_only');

describe('S7b payments over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let bag: string;
  const http = () => request(t.app.getHttpServer());
  const service = () => t.app.get(OrderPaymentService);

  const internal = (method: 'GET' | 'POST' | 'DELETE', path: string, body: unknown, consumer: string | null, key?: string) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const headers = internalHeaders(method, path, raw, t.clock.now(), consumer ? { consumer, consumerName: 'Sam' } : {});
    if (key) headers['Idempotency-Key'] = key;
    const req = method === 'GET' ? http().get(path) : method === 'DELETE' ? http().delete(path) : http().post(path);
    return raw ? req.set(headers).send(raw) : req.set(headers);
  };
  const checkout = (quantity = 1, consumer = BUYER, key = randomUUID()) =>
    internal(
      'POST',
      '/api/v1/internal/savers/checkout',
      { siteRef: `site_${siteId}`, lines: [{ listingId: bag, quantity }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600 * quantity },
      consumer,
      key,
    );
  const paymentStatus = (orderId: string, consumer: string | null = BUYER) =>
    internal('POST', `/api/v1/internal/savers/orders/${orderId}/payment-status`, undefined, consumer);
  /** A Stripe-shaped `payment_intent.*` event, signed with the platform endpoint secret from .env.test. */
  const webhook = (type: string, paymentId: string, orderId: string, id = `evt_${randomUUID()}`, source = 'saveful-savers') => {
    const payload = JSON.stringify({
      id,
      object: 'event',
      type,
      created: Math.floor(NOW.getTime() / 1000),
      data: { object: { id: paymentId, object: 'payment_intent', metadata: { orderId, reference: 'SV-XXXXXX', source } } },
    });
    const signature = signer.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_PAYMENTS_WEBHOOK_SECRET! });
    return http().post('/api/v1/payments/webhook/stripe').set('Content-Type', 'application/json').set('stripe-signature', signature).send(payload);
  };
  const order = (publicId: string) => t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId } });
  const listing = () => t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: bag } });
  const paidEvents = () => t.prisma.outboxEvent.findMany({ where: { type: 'savers.order.paid' } });
  const restocks = () => t.prisma.outboxEvent.count({ where: { type: 'savers.listing.restocked' } });
  /** Checkout, then the consumer pays in the payment sheet (the provider now says succeeded). */
  const paidCheckout = async (quantity = 1, consumer = BUYER) => {
    const res = (await checkout(quantity, consumer).expect(201)).body as { orderId: string };
    const o = await order(res.orderId);
    t.payments.fakeSetPaymentStatus(o.paymentIntentId!, 'succeeded');
    return o;
  };
  const expectCountsInvariant = async () => {
    const l = await listing();
    const held = await t.prisma.stockReservation.aggregate({ _sum: { units: true }, where: { listingId: l.id, status: StockReservationStatus.HELD } });
    const sold = await t.prisma.saversOrderLine.aggregate({
      _sum: { quantity: true },
      where: { listingId: l.id, order: { status: { in: [SaversOrderStatus.AWAITING_COLLECTION, SaversOrderStatus.COLLECTED] } } },
    });
    expect(l.quantityReserved).toBe(held._sum.units ?? 0);
    expect(l.quantitySold).toBe(sold._sum.quantity ?? 0);
    expect(l.quantitySold + l.quantityReserved).toBeLessThanOrEqual(l.quantityTotal);
  };
  const envelope = (row: OutboxEvent) => ({ events: [{ eventId: row.eventId, ...(row.payload as Record<string, unknown>) }] });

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
    t.notifier.sent = [];
    t.realtime.events = [];
    t.realtime.orders = [];
    t.ordersQueue.scheduled = [];
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['stripe_webhook_events', 'audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    await prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    await t.app.get(MarketSettingsService).invalidateMarket('AU');
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_SINGLE, name: 'Local Bakery', venueType: VenueType.BAKERY, region: 'AU' })).id;
    await prisma.organisationVerification.create({ data: { organisationId: orgId, abn: ABN, gstRegistered: true } });
    siteId = (
      await createSite(prisma, orgId, { name: 'South Yarra', marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng })
    ).id;
    await prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    bag = (await insertListing(prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng })).publicId;
  });

  describe('paid (webhook)', () => {
    it('E3: payment_intent.succeeded ×3 (and a redelivery) → one confirmation, one code, one authorisation, one order.paid', async () => {
      const o = await paidCheckout(2);
      expect(t.ordersQueue.scheduled).toEqual([{ orderId: o.id, expiresAt: o.reservationExpiresAt.toISOString() }]);
      const redelivered = `evt_${randomUUID()}`;
      for (const id of [redelivered, redelivered, undefined, undefined]) {
        await webhook('payment_intent.succeeded', o.paymentIntentId!, o.publicId, id).expect(200);
      }

      const paid = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: o.id }, include: { events: true } });
      expect(paid).toMatchObject({ status: SaversOrderStatus.AWAITING_COLLECTION, feeMinor: fakeFeeMinor(1200), paymentFailureReason: null });
      expect(paid.events.map((e) => e.type)).toEqual(['CREATED', 'PAID', 'CONFIRMED']);
      expect(await listing()).toMatchObject({ quantityReserved: 0, quantitySold: 2 });
      expect(await t.prisma.stockReservation.findMany({ where: { orderId: o.id } })).toEqual([expect.objectContaining({ status: StockReservationStatus.CONVERTED, units: 2 })]);

      const codes = await t.prisma.collectionCode.findMany({ where: { orderId: o.id } });
      expect(codes).toHaveLength(1);
      const code = t.app.get(CollectionCodeCrypto).decrypt(codes[0].codeCipher);
      expect(code).toMatch(/^\d{6}$/);
      expect(codes[0].codeHash).toBe(t.app.get(CollectionCodeCrypto).hash(code));
      expect(codes[0].codeCipher).not.toContain(code);
      const auths = await t.prisma.collectionAuthorisation.findMany({ where: { orderId: o.id } });
      expect(auths).toEqual([expect.objectContaining({ holderType: 'PURCHASER', consumerId: o.purchaserId, status: CollectionAuthorisationStatus.ACTIVE })]);

      expect(await t.prisma.paymentRecord.findFirstOrThrow({ where: { orderId: o.id } })).toMatchObject({
        status: 'SUCCEEDED', feeMinor: fakeFeeMinor(1200), chargeId: expect.stringMatching(/^ch_fake_/), balanceTxnId: expect.stringMatching(/^txn_fake_/),
      });
      const events = await paidEvents();
      expect(events).toHaveLength(1);
      const batch = EventsBatchSchema.parse(JSON.parse(JSON.stringify(envelope(events[0]))));
      const data = OrderPaidDataSchema.parse(batch.events[0].data);
      expect(data).toMatchObject({
        orderId: o.publicId, reference: o.reference, purchaserRef: BUYER, fulfilmentType: 'SELF_COLLECT', siteName: 'South Yarra',
        totalMinor: 1200, savingMinor: 2400, currency: 'AUD', siteTimezone: 'Australia/Melbourne',
        receipt: { businessName: 'Local Bakery', abn: ABN, gstMinor: 109, gstRegistered: true },
      });
      expect(data.lines).toEqual([expect.objectContaining({ name: 'Bakery Bag', quantity: 2, unitPriceMinor: 600, referencePriceMinor: 1800, foodDate: '2026-12-02', productId: null })]);
      recordFixture('events/savers.order.paid.json', batch);

      expect(t.notifier.sent.filter((n) => n.type === 'SAVERS_NEW_ORDER')).toEqual([{ type: 'SAVERS_NEW_ORDER', organisationId: orgId, orderId: o.publicId }]);
      expect(t.realtime.orders).toEqual([{ orderId: o.publicId, siteId, shortRef: `#${o.reference.slice(-4)}` }]);
      await expectCountsInvariant();
    });

    it('a webhook for a payment the provider does not show as succeeded changes nothing (R-ORD-07)', async () => {
      const res = (await checkout().expect(201)).body as { orderId: string };
      const o = await order(res.orderId);
      await webhook('payment_intent.succeeded', o.paymentIntentId!, o.publicId).expect(200);
      expect((await order(o.publicId)).status).toBe(SaversOrderStatus.PENDING_PAYMENT);
    });

    it('intents that are not Savers orders are ignored', async () => {
      const o = await paidCheckout();
      await webhook('payment_intent.succeeded', o.paymentIntentId!, o.publicId, undefined, 'billing').expect(200);
      expect((await order(o.publicId)).status).toBe(SaversOrderStatus.PENDING_PAYMENT);
    });

    it('a paid checkout replayed with the same key still returns the original 201', async () => {
      const key = randomUUID();
      const first = (await checkout(1, BUYER, key).expect(201)).body as { orderId: string };
      const o = await order(first.orderId);
      t.payments.fakeSetPaymentStatus(o.paymentIntentId!, 'succeeded');
      await webhook('payment_intent.succeeded', o.paymentIntentId!, o.publicId).expect(200);
      expect((await checkout(1, BUYER, key).expect(201)).body.orderId).toBe(o.publicId);
    });
  });

  describe('payment-status (app return)', () => {
    it('pending, then paid from the provider state alone (webhook not arrived yet)', async () => {
      const res = (await checkout().expect(201)).body as { orderId: string };
      const pending = await paymentStatus(res.orderId).expect(200);
      expect(PaymentStatusSchema.parse(pending.body)).toMatchObject({ status: 'PENDING_PAYMENT', failureReason: null });
      recordFixture('internal/payment-status.json', pending.body, 'response200Pending');

      const o = await order(res.orderId);
      t.payments.fakeSetPaymentStatus(o.paymentIntentId!, 'succeeded');
      const paid = await paymentStatus(res.orderId).expect(200);
      expect(PaymentStatusSchema.parse(paid.body)).toEqual({ orderId: o.publicId, reference: o.reference, status: 'AWAITING_COLLECTION', failureReason: null });
      recordFixture('internal/payment-status.json', paid.body, 'response200Paid');
      // The webhook arriving afterwards is a no-op.
      await webhook('payment_intent.succeeded', o.paymentIntentId!, o.publicId).expect(200);
      expect(await paidEvents()).toHaveLength(1);
    });

    it("another consumer's order or an unknown id → 404; no consumer header → 401", async () => {
      const res = (await checkout().expect(201)).body as { orderId: string };
      expect((await paymentStatus(res.orderId, OTHER)).status).toBe(404);
      expect((await paymentStatus('cknotanorder')).status).toBe(404);
      const noConsumer = await paymentStatus(res.orderId, null);
      expect(noConsumer.status).toBe(401);
      expect(ErrorBodySchema.parse(noConsumer.body).code).toBe('INTERNAL_AUTH_INVALID');
    });

    it('a reservation past its expiry is expired on the spot when the app checks', async () => {
      const res = (await checkout().expect(201)).body as { orderId: string };
      t.clock.at = new Date(NOW.getTime() + 601_000);
      const body = (await paymentStatus(res.orderId).expect(200)).body;
      expect(body).toMatchObject({ status: 'PAYMENT_FAILED', failureReason: 'EXPIRED' });
      recordFixture('internal/payment-status.json', body, 'response200Expired');
      expect((await listing()).quantityReserved).toBe(0);
    });
  });

  describe('payment failed (R-ORD-08)', () => {
    it('payment_failed → PAYMENT_FAILED DECLINED, units back on sale; the same key then gets 409 SAVERS_RESERVATION_EXPIRED', async () => {
      const key = randomUUID();
      const res = (await checkout(5, BUYER, key).expect(201)).body as { orderId: string };
      expect((await listing()).status).toBe(SaversListingStatus.SOLD_OUT);
      const o = await order(res.orderId);
      await webhook('payment_intent.payment_failed', o.paymentIntentId!, o.publicId).expect(200);
      await webhook('payment_intent.payment_failed', o.paymentIntentId!, o.publicId).expect(200);

      expect(await order(o.publicId)).toMatchObject({ status: SaversOrderStatus.PAYMENT_FAILED, paymentFailureReason: PaymentFailureReason.DECLINED });
      expect(await listing()).toMatchObject({ quantityReserved: 0, status: SaversListingStatus.LIVE });
      expect(await restocks()).toBe(1);
      expect(await t.prisma.paymentRecord.findFirstOrThrow({ where: { orderId: o.id } })).toMatchObject({ status: 'FAILED' });
      const status = (await paymentStatus(o.publicId).expect(200)).body;
      expect(status).toMatchObject({ status: 'PAYMENT_FAILED', failureReason: 'DECLINED' });
      recordFixture('internal/payment-status.json', status, 'response200Failed');

      const replay = await checkout(5, BUYER, key);
      expect(replay.status).toBe(409);
      expect(ErrorBodySchema.parse(replay.body)).toMatchObject({ code: 'SAVERS_RESERVATION_EXPIRED', details: { orderId: o.publicId } });
      recordFixture('internal/checkout.json', replay.body, 'response409ReservationExpired');
      await expectCountsInvariant();
    });

    it('payment_intent.canceled → PAYMENT_FAILED CANCELLED', async () => {
      const res = (await checkout().expect(201)).body as { orderId: string };
      const o = await order(res.orderId);
      t.payments.fakeSetPaymentStatus(o.paymentIntentId!, 'canceled');
      await webhook('payment_intent.canceled', o.paymentIntentId!, o.publicId).expect(200);
      expect(await order(o.publicId)).toMatchObject({ status: SaversOrderStatus.PAYMENT_FAILED, paymentFailureReason: PaymentFailureReason.CANCELLED });
    });
  });

  describe('E2 / E22: reservation expiry', () => {
    it('unpaid at expiry → PaymentIntent cancelled, units released, order PAYMENT_FAILED EXPIRED; restock emitted once', async () => {
      const res = (await checkout(5).expect(201)).body as { orderId: string };
      const o = await order(res.orderId);
      t.clock.at = new Date(NOW.getTime() + 599_000);
      await service().expire(o.id);
      expect((await order(o.publicId)).status).toBe(SaversOrderStatus.PENDING_PAYMENT);

      t.clock.at = new Date(NOW.getTime() + 600_000);
      await service().expire(o.id);
      await service().expire(o.id);
      expect(await service().sweepExpired()).toBe(0);

      const expired = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: o.id }, include: { events: true } });
      expect(expired).toMatchObject({ status: SaversOrderStatus.PAYMENT_FAILED, paymentFailureReason: PaymentFailureReason.EXPIRED });
      expect(expired.events.map((e) => e.type)).toEqual(['CREATED', 'RESERVATION_EXPIRED']);
      expect(t.payments.payments.get(o.paymentIntentId!)?.status).toBe('canceled');
      expect(await listing()).toMatchObject({ quantityReserved: 0, status: SaversListingStatus.LIVE });
      expect(await restocks()).toBe(1);
      expect(t.realtime.events.at(-1)).toMatchObject({ status: 'LIVE', remaining: 5 });
      expect(await t.prisma.paymentRecord.findFirstOrThrow({ where: { orderId: o.id } })).toMatchObject({ status: 'CANCELLED' });
      await expectCountsInvariant();
    });

    it('the sweep expires orders whose job was missed', async () => {
      await checkout(1).expect(201);
      await checkout(1, OTHER).expect(201);
      t.clock.at = new Date(NOW.getTime() + 700_000);
      expect(await service().sweepExpired()).toBe(2);
      expect(await t.prisma.saversOrder.count({ where: { status: SaversOrderStatus.PAYMENT_FAILED } })).toBe(2);
      expect((await listing()).quantityReserved).toBe(0);
    });

    it('paid just before expiry but the webhook is late: expiry confirms instead of cancelling', async () => {
      const o = await paidCheckout();
      t.clock.at = new Date(NOW.getTime() + 600_000);
      await service().expire(o.id);
      expect((await order(o.publicId)).status).toBe(SaversOrderStatus.AWAITING_COLLECTION);
      expect(await listing()).toMatchObject({ quantityReserved: 0, quantitySold: 1 });
    });
  });

  describe('late success after expiry (both branches)', () => {
    const expireUnpaid = async (quantity: number) => {
      const res = (await checkout(quantity).expect(201)).body as { orderId: string };
      const o = await order(res.orderId);
      // The sheet was still open: Stripe could not cancel because the consumer paid at the same moment.
      t.clock.at = new Date(NOW.getTime() + 600_000);
      await service().expire(o.id);
      expect((await order(o.publicId)).status).toBe(SaversOrderStatus.PAYMENT_FAILED);
      t.payments.fakeSetPaymentStatus(o.paymentIntentId!, 'succeeded');
      return o;
    };

    it('stock still there and the offer still buyable → re-reserved and confirmed', async () => {
      const o = await expireUnpaid(2);
      await webhook('payment_intent.succeeded', o.paymentIntentId!, o.publicId).expect(200);
      const paid = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: o.id }, include: { events: true } });
      expect(paid).toMatchObject({ status: SaversOrderStatus.AWAITING_COLLECTION, paymentFailureReason: null });
      expect(paid.events.map((e) => e.type)).toEqual(['CREATED', 'RESERVATION_EXPIRED', 'LATE_PAYMENT_CONFIRMED', 'PAID', 'CONFIRMED']);
      expect(await listing()).toMatchObject({ quantityReserved: 0, quantitySold: 2 });
      expect(await paidEvents()).toHaveLength(1);
      expect(t.payments.refunds.size).toBe(0);
      await expectCountsInvariant();
    });

    it('stock gone → refunded in full once, PAYMENT_FAILED STOCK_GONE, never oversold', async () => {
      const o = await expireUnpaid(1);
      // Meanwhile someone else bought every unit.
      const other = await paidCheckout(5, OTHER);
      await webhook('payment_intent.succeeded', other.paymentIntentId!, other.publicId).expect(200);

      await webhook('payment_intent.succeeded', o.paymentIntentId!, o.publicId).expect(200);
      await webhook('payment_intent.succeeded', o.paymentIntentId!, o.publicId).expect(200);
      const late = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: o.id }, include: { events: true } });
      expect(late).toMatchObject({ status: SaversOrderStatus.PAYMENT_FAILED, paymentFailureReason: PaymentFailureReason.STOCK_GONE, refundState: 'FULL', refundedMinor: 600 });
      expect(late.events.map((e) => e.type)).toEqual(['CREATED', 'RESERVATION_EXPIRED', 'REFUND_REQUESTED', 'REFUNDED_STOCK_GONE', 'REFUNDED']);
      // S9b: a tracked refund with ledger rows; no `savers.order.refunded` (the order was never confirmed to sv1).
      expect(await t.prisma.refund.findMany({ where: { orderId: o.id } })).toEqual([expect.objectContaining({ reason: 'STOCK_GONE', status: 'SUCCEEDED', amountMinor: 600 })]);
      expect((await t.prisma.ledgerEntry.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' } })).map((l) => l.type)).toEqual(['CHARGE', 'FEE', 'REFUND']);
      expect(await t.prisma.outboxEvent.count({ where: { type: 'savers.order.refunded' } })).toBe(0);
      expect([...t.payments.refunds.values()]).toEqual([expect.objectContaining({ paymentId: o.paymentIntentId, reason: 'STOCK_GONE' })]);
      expect(await listing()).toMatchObject({ quantitySold: 5, quantityReserved: 0 });
      expect((await paymentStatus(o.publicId).expect(200)).body).toMatchObject({ status: 'PAYMENT_FAILED', failureReason: 'STOCK_GONE' });
      await expectCountsInvariant();
    });

    it('collection window over → refunded (STOCK_GONE), even with units left', async () => {
      const o = await expireUnpaid(1);
      t.clock.at = new Date('2026-11-30T06:00:00Z');
      await webhook('payment_intent.succeeded', o.paymentIntentId!, o.publicId).expect(200);
      expect(await order(o.publicId)).toMatchObject({ status: SaversOrderStatus.PAYMENT_FAILED, paymentFailureReason: PaymentFailureReason.STOCK_GONE, refundState: 'FULL' });
      expect((await listing()).quantitySold).toBe(0);
    });
  });

  describe('saved cards (R-ORD-09)', () => {
    const CARDS = '/api/v1/internal/savers/payment-methods';

    it('lists only the caller’s cards; deleting another consumer’s card is 404; own card 204', async () => {
      expect((await internal('GET', CARDS, undefined, BUYER).expect(200)).body).toEqual([]);
      await checkout().expect(201);
      await checkout(1, OTHER).expect(201);
      const mine = (await t.prisma.consumer.findUniqueOrThrow({ where: { consumerRef: BUYER } })).providerCustomerId!;
      const theirs = (await t.prisma.consumer.findUniqueOrThrow({ where: { consumerRef: OTHER } })).providerCustomerId!;
      t.payments.fakeAddCustomerCard(mine, { paymentMethodId: 'pm_fake_mine', brand: 'visa', last4: '4821', expMonth: 8, expYear: 2029 });
      t.payments.fakeAddCustomerCard(theirs, { paymentMethodId: 'pm_fake_theirs', brand: 'mastercard', last4: '4444', expMonth: 1, expYear: 2030 });

      const list = await internal('GET', CARDS, undefined, BUYER).expect(200);
      expect(SavedCardsSchema.parse(list.body)).toEqual([{ id: 'pm_fake_mine', brand: 'visa', last4: '4821', expMonth: 8, expYear: 2029 }]);
      recordFixture('internal/payment-methods.json', list.body, 'response200');

      expect((await internal('DELETE', `${CARDS}/pm_fake_theirs`, undefined, BUYER)).status).toBe(404);
      expect(t.payments.cards.get('pm_fake_theirs')?.detached).toBe(false);
      await internal('DELETE', `${CARDS}/pm_fake_mine`, undefined, BUYER).expect(204);
      expect((await internal('GET', CARDS, undefined, BUYER).expect(200)).body).toEqual([]);
      expect((await internal('GET', CARDS, undefined, null)).status).toBe(401);
    });
  });
});
