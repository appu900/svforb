/**
 * S9a against the local test DB: consumer cancellation (R-ORD-20/21, E7), refunds tracked by the provider and its
 * webhook (R-PAY-02/08), the split recomputed after a partial refund with a transfer reversal (R-PAY-03, E10), the
 * business fee charge (R-PAY-04), stock returned to sale (R-INV-04), and admin remove → REMOVED cancelling open orders.
 */
import { Consumer, OrgType, PaymentProviderKey, SaversOrder } from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { ConsumerContextService } from '../../src/modules/internal-api/consumer-context.service';
import { EVENT_DATA_SCHEMAS } from '../../src/modules/internal-api/contract/internal-savers.contract';
import { allocate } from '../../src/modules/marketplace-core/money/allocation';
import { fakeFeeMinor } from '../../src/modules/payments/fake-payment.provider';
import { CheckoutService } from '../../src/modules/savers/checkout/checkout.service';
import { RedemptionService } from '../../src/modules/savers/collections/redemption.service';
import { OrderCancellationService } from '../../src/modules/savers/orders/order-cancellation.service';
import { OrderPaymentService } from '../../src/modules/savers/orders/order-payment.service';
import { PayoutService } from '../../src/modules/savers/payouts/payout.service';
import { RefundService } from '../../src/modules/savers/refunds/refund.service';
import { createOrganisation, createPlatformAdmin, createSite, truncateSavers, truncateTables } from '../utils/db';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const START = new Date('2026-11-30T04:00:00Z');
const CUTOFF = new Date(START.getTime() - 120 * 60_000); // AU cancellation cut-off 120 min
const OPEN = new Date('2026-11-30T04:30:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const FEE = fakeFeeMinor(600);
const key = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const seconds = (d: Date, s: number) => new Date(d.getTime() + s * 1000);

describe('S9a refunds and cancellation (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let listingId: string;
  let buyer: Consumer;
  const cancellation = () => t.app.get(OrderCancellationService);
  const refunds = () => t.app.get(RefundService);
  const reload = (id: number) => t.prisma.saversOrder.findUniqueOrThrow({ where: { id } });
  const listing = () => t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: listingId } });
  const ledger = async (orderId: number) =>
    (await t.prisma.ledgerEntry.findMany({ where: { orderId }, orderBy: { id: 'asc' } })).map((l) => [l.type, l.amountMinor]);

  const paidOrder = async (n: number, consumer: Consumer = buyer): Promise<SaversOrder> => {
    const at = t.clock.at;
    t.clock.at = NOW;
    const res = await t.app.get(CheckoutService).checkout(consumer, key(n), {
      siteRef: `site_${siteId}`, lines: [{ listingId, quantity: 1 }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600,
    });
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await t.app.get(OrderPaymentService).onPaymentSignal(pending.paymentIntentId!, 'SUCCEEDED');
    t.clock.at = at;
    return reload(pending.id);
  };

  /** Collected and paid out (the transfer is made). */
  const paidOut = async (n: number): Promise<SaversOrder> => {
    const state = await t.payments.createConnectedAccount({ organisationId: orgId, country: 'AU', idempotencyKey: `acct-${orgId}` });
    t.payments.fakeVerify(state.accountId);
    await t.prisma.payoutAccount.create({
      data: { organisationId: orgId, provider: PaymentProviderKey.FAKE, providerAccountId: state.accountId, country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
    });
    const order = await paidOrder(n);
    t.clock.at = OPEN;
    await t.app.get(RedemptionService).redeem(order.publicId, { type: 'CONSUMER', consumer: buyer }, key(n + 500));
    expect(await t.app.get(PayoutService).pay(order.id)).toBe('TRANSFERRED');
    return reload(order.id);
  };

  const refundEvent = (type: string, refundId: string) =>
    t.queue.processor!.process({
      source: 'PLATFORM',
      event: { id: `evt_${type}_${refundId}_${Math.random()}`, type, created: 0, data: { object: { id: refundId, metadata: { source: 'saveful-savers' } } } },
    });

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    t.payments.fakeReset();
    t.notifier.sent = [];
    t.realtime.cancelled = [];
    t.realtime.events = [];
    t.payoutsQueue.enqueued = [];
    t.payoutsQueue.refunds = [];
    await truncateSavers(t.prisma);
    await truncateTables(t.prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(t.prisma);
    orgId = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE, region: 'AU' })).id;
    siteId = (await createSite(t.prisma, orgId, { name: 'South Yarra', marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng })).id;
    await t.prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    listingId = (await insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 10 })).publicId;
    buyer = await t.app.get(ConsumerContextService).resolve('usr_665f1c2ab3d4e5f6a7b8c9d0', 'Sam');
  });

  describe('consumer cancel (C12.1)', () => {
    it('E7: 1 s before the cut-off → cancelled; 1 s after → SAVERS_CANCEL_TOO_LATE; the cut-off itself is allowed', async () => {
      const early = await paidOrder(1);
      const exact = await paidOrder(2);
      const late = await paidOrder(3);

      t.clock.at = seconds(CUTOFF, -1);
      expect(await cancellation().preview(buyer, early.publicId)).toEqual({
        orderId: early.publicId, canCancel: true, cancelCutoffAt: CUTOFF.toISOString(), refundMinor: 600, currency: 'AUD', siteTimezone: 'Australia/Melbourne', blockedReason: null,
      });
      expect(await cancellation().cancelByConsumer(buyer, early.publicId, 'Plans changed')).toEqual({
        orderId: early.publicId, status: 'CANCELLED_BY_CONSUMER', refundMinor: 600, currency: 'AUD',
      });

      t.clock.at = CUTOFF;
      await cancellation().cancelByConsumer(buyer, exact.publicId, null);

      t.clock.at = seconds(CUTOFF, 1);
      expect(await cancellation().preview(buyer, late.publicId)).toMatchObject({ canCancel: false, refundMinor: 0, blockedReason: 'TOO_LATE' });
      await expect(cancellation().cancelByConsumer(buyer, late.publicId, null)).rejects.toMatchObject({
        response: { statusCode: 409, code: 'SAVERS_CANCEL_TOO_LATE', details: { cancelCutoffAt: CUTOFF.toISOString() } },
      });
      expect((await reload(late.id)).status).toBe('AWAITING_COLLECTION');
      expect(await cancellation().preview(buyer, early.publicId)).toMatchObject({ canCancel: false, blockedReason: 'NOT_CANCELLABLE' });
    });

    it('full refund (Saveful absorbs the fee), codes voided, stock back on sale, events, socket, push', async () => {
      const order = await paidOrder(1);
      expect((await listing()).quantitySold).toBe(1);
      t.realtime.events = [];
      t.notifier.sent = [];
      await cancellation().cancelByConsumer(buyer, order.publicId, 'Plans changed');

      expect(await reload(order.id)).toMatchObject({
        status: 'CANCELLED_BY_CONSUMER', cancelReason: 'Plans changed', refundedMinor: 600, refundState: 'FULL', cancelledAt: NOW,
      });
      expect(await t.prisma.collectionAuthorisation.count({ where: { orderId: order.id, status: 'ACTIVE' } })).toBe(0);
      expect(await t.prisma.collectionCode.count({ where: { orderId: order.id, status: 'ACTIVE' } })).toBe(0);

      const [refund] = await t.prisma.refund.findMany();
      expect(refund).toMatchObject({ amountMinor: 600, reason: 'CONSUMER_CANCEL', businessCaused: false, status: 'SUCCEEDED', createdByType: 'CONSUMER', idempotencyKey: `cancel:${order.id}` });
      expect(t.payments.refunds.get(refund.providerRefundId!)).toMatchObject({ amountMinor: 600, idempotencyKey: `savers-refund:${refund.id}` });
      expect(await ledger(order.id)).toEqual([['CHARGE', 600], ['FEE', FEE], ['REFUND', 600]]);
      expect(await t.prisma.businessCharge.count()).toBe(0);

      expect(await listing()).toMatchObject({ quantitySold: 0, status: 'LIVE' });
      expect(t.realtime.events.at(-1)).toMatchObject({ siteId, remaining: 10 });
      expect(t.realtime.cancelled).toEqual([{ siteId, orderId: order.publicId, shortRef: expect.any(String), by: 'CONSUMER' }]);
      expect(t.notifier.sent).toEqual([{ type: 'SAVERS_ORDER_CANCELLED', organisationId: orgId, orderId: order.publicId, reference: order.reference }]);

      const events = (await t.prisma.orderEvent.findMany({ where: { orderId: order.id }, orderBy: { id: 'asc' } })).map((e) => e.type);
      expect(events.slice(-3)).toEqual(['CANCELLED', 'REFUND_REQUESTED', 'REFUNDED']);
      const outbox = await t.prisma.outboxEvent.findMany({ where: { type: { in: ['savers.order.cancelled', 'savers.order.refunded'] } }, orderBy: { id: 'asc' } });
      expect(outbox.map((o) => [o.type, (o.payload as { data: unknown }).data])).toEqual([
        ['savers.order.cancelled', { orderId: order.publicId, purchaserRef: buyer.consumerRef, by: 'CONSUMER', reason: 'Plans changed', refundMinor: 600 }],
        ['savers.order.refunded', { orderId: order.publicId, purchaserRef: buyer.consumerRef, refundMinor: 600, totalRefundedMinor: 600, partial: false }],
      ]);
      for (const o of outbox) EVENT_DATA_SCHEMAS[o.type].parse((o.payload as { data: unknown }).data);
    });

    it('a repeat returns the same answer: one refund, one provider call, one event', async () => {
      const order = await paidOrder(1);
      const [a, b] = await Promise.all([
        cancellation().cancelByConsumer(buyer, order.publicId, null),
        cancellation().cancelByConsumer(buyer, order.publicId, null),
      ]);
      expect(a).toEqual(b);
      expect(await cancellation().cancelByConsumer(buyer, order.publicId, null)).toEqual(a);
      expect(await t.prisma.refund.count()).toBe(1);
      expect(t.payments.refunds.size).toBe(1);
      expect(await t.prisma.orderEvent.count({ where: { orderId: order.id, type: 'CANCELLED' } })).toBe(1);
      expect(await t.prisma.outboxEvent.count({ where: { type: 'savers.order.cancelled' } })).toBe(1);
    });

    it('only the purchaser: anyone else gets 404; collected orders → the state error', async () => {
      const order = await paidOrder(1);
      const other = await t.app.get(ConsumerContextService).resolve('usr_aaaaaaaaaaaaaaaaaaaaaaaa', 'Alex');
      await expect(cancellation().preview(other, order.publicId)).rejects.toMatchObject({ status: 404 });
      await expect(cancellation().cancelByConsumer(other, order.publicId, null)).rejects.toMatchObject({ status: 404 });

      t.clock.at = OPEN;
      await t.app.get(RedemptionService).redeem(order.publicId, { type: 'CONSUMER', consumer: buyer }, key(60));
      t.clock.at = NOW;
      await expect(cancellation().cancelByConsumer(buyer, order.publicId, null)).rejects.toMatchObject({ response: { code: 'SAVERS_ALREADY_COLLECTED' } });
      expect(await t.prisma.refund.count()).toBe(0);
    });

    it('R-INV-04: no stock back after the window ended or to a listing no longer selling; SOLD_OUT → LIVE', async () => {
      const soldOut = await paidOrder(1);
      await t.prisma.saversListing.update({ where: { publicId: listingId }, data: { quantityTotal: 1, status: 'SOLD_OUT' } });
      await cancellation().cancel(soldOut.id, { by: 'ADMIN', reason: 'test', actor: { type: 'ADMIN', ref: '1' } });
      expect(await listing()).toMatchObject({ quantitySold: 0, status: 'LIVE' });

      await t.prisma.saversListing.update({ where: { publicId: listingId }, data: { quantityTotal: 10 } });
      const ended = await paidOrder(2);
      const paused = await paidOrder(3);
      t.clock.at = new Date('2026-11-30T06:00:00Z'); // window end
      await cancellation().cancel(ended.id, { by: 'ADMIN', reason: 'test', actor: { type: 'ADMIN', ref: '1' } });
      expect((await listing()).quantitySold).toBe(2);

      t.clock.at = NOW;
      await t.prisma.saversListing.update({ where: { publicId: listingId }, data: { status: 'ENDED' } });
      await cancellation().cancel(paused.id, { by: 'ADMIN', reason: 'test', actor: { type: 'ADMIN', ref: '1' } });
      expect((await listing()).quantitySold).toBe(2);
    });
  });

  describe('refunds', () => {
    it('provider outage → queued, sent once later; counted at once so a second refund cannot exceed the charge', async () => {
      const order = await paidOut(1);
      t.payments.failRefunds = true;
      const refund = await refunds().refund(order.id, { amountMinor: 500, reason: 'ADMIN', businessCaused: false, actor: { type: 'ADMIN', ref: '1' }, idempotencyKey: 'r-1' });
      expect(refund).toMatchObject({ status: 'PENDING', providerRefundId: null });
      expect(t.payoutsQueue.refunds).toEqual([refund.id]);
      expect(await reload(order.id)).toMatchObject({ refundedMinor: 500, refundState: 'PARTIAL' });
      await expect(
        refunds().refund(order.id, { amountMinor: 101, reason: 'ADMIN', businessCaused: false, actor: { type: 'ADMIN', ref: '1' }, idempotencyKey: 'r-2' }),
      ).rejects.toMatchObject({ response: { statusCode: 400, code: 'SAVERS_REFUND_EXCEEDS_REMAINING', details: { remainingMinor: 100 } } });

      t.payments.failRefunds = false;
      await Promise.all([refunds().execute(refund.id), refunds().execute(refund.id)]);
      expect(t.payments.refunds.size).toBe(1);
      expect((await t.prisma.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe('SUCCEEDED');
      expect(await t.prisma.ledgerEntry.count({ where: { orderId: order.id, type: 'REFUND' } })).toBe(1);
    });

    it('same idempotency key → one refund; another amount with it → SAVERS_IDEMPOTENCY_CONFLICT', async () => {
      const order = await paidOut(1);
      const req = { amountMinor: 100, reason: 'ADMIN' as const, businessCaused: false, actor: { type: 'ADMIN' as const, ref: '1' }, idempotencyKey: 'r-1' };
      const a = await refunds().refund(order.id, req);
      const b = await refunds().refund(order.id, req);
      expect(b.id).toBe(a.id);
      expect(await t.prisma.refund.count()).toBe(1);
      expect((await reload(order.id)).refundedMinor).toBe(100);
      await expect(refunds().refund(order.id, { ...req, amountMinor: 200 })).rejects.toMatchObject({ response: { code: 'SAVERS_IDEMPOTENCY_CONFLICT' } });
    });

    it('E10: partial refund after the transfer → split on what is left, reversal of the difference, adjustments', async () => {
      const order = await paidOut(1);
      const before = allocate({ grossMinor: 600, feeMinor: FEE, commissionBps: 2000, donationEnabled: true, donationShareBps: 1000 });
      const after = allocate({ grossMinor: 400, feeMinor: FEE, commissionBps: 2000, donationEnabled: true, donationShareBps: 1000 });
      expect(after).toMatchObject({ businessShareMinor: 287, savefulShareMinor: 72, donationMinor: 7 });

      await refunds().refund(order.id, { amountMinor: 200, reason: 'ISSUE_RESOLUTION', businessCaused: false, actor: { type: 'ADMIN', ref: '1' }, idempotencyKey: 'r-1' });
      const back = before.businessShareMinor - after.businessShareMinor; // 447 − 287 = 160
      expect(back).toBe(160);
      const [transfer] = [...t.payments.transfers.values()];
      expect([...t.payments.reversals.values()]).toEqual([expect.objectContaining({ transferId: transfer.id, amountMinor: back })]);
      const reversal = await t.prisma.payout.findFirstOrThrow({ where: { orderId: order.id, kind: 'REVERSAL' } });
      expect(reversal).toMatchObject({ status: 'PAID', amountMinor: back, idempotencyKey: expect.stringMatching(/^reversal:\d+$/) });
      expect(await reload(order.id)).toMatchObject({
        refundedMinor: 200, refundState: 'PARTIAL', payoutState: 'ADJUSTED', businessShareMinor: 287, savefulShareMinor: 72, donationMinor: 7,
      });
      expect((await ledger(order.id)).slice(-4)).toEqual([['REFUND', 200], ['COMMISSION_ADJUSTMENT', 40], ['DONATION_ADJUSTMENT', 4], ['REVERSAL', back]]);
      expect(((await t.prisma.outboxEvent.findFirstOrThrow({ where: { type: 'savers.order.refunded' } })).payload as { data: unknown }).data).toEqual({
        orderId: order.publicId, purchaserRef: buyer.consumerRef, refundMinor: 200, totalRefundedMinor: 200, partial: true,
      });

      // Refunding the rest: the business keeps 0 (the fee is not covered, R-PAY-02); the commission goes to 0, not below.
      await refunds().refund(order.id, { reason: 'ADMIN', businessCaused: false, actor: { type: 'ADMIN', ref: '1' }, idempotencyKey: 'r-2' });
      const reversed = await t.prisma.payout.aggregate({ where: { orderId: order.id, kind: 'REVERSAL' }, _sum: { amountMinor: true } });
      expect(reversed._sum.amountMinor).toBe(447);
      expect((await ledger(order.id)).slice(-4)).toEqual([['REFUND', 400], ['COMMISSION_ADJUSTMENT', 72], ['DONATION_ADJUSTMENT', 7], ['REVERSAL', 287]]);
      expect(await reload(order.id)).toMatchObject({ refundedMinor: 600, refundState: 'FULL', businessShareMinor: 0, donationMinor: 0 });
    });

    it('refund before the payout: the payout goes out at the new share, no reversal', async () => {
      const order = await paidOrder(1);
      t.clock.at = OPEN;
      await t.app.get(RedemptionService).redeem(order.publicId, { type: 'CONSUMER', consumer: buyer }, key(60));
      await refunds().refund(order.id, { amountMinor: 200, reason: 'ADMIN', businessCaused: false, actor: { type: 'ADMIN', ref: '1' }, idempotencyKey: 'r-1' });
      const state = await t.payments.createConnectedAccount({ organisationId: orgId, country: 'AU', idempotencyKey: `acct-${orgId}` });
      t.payments.fakeVerify(state.accountId);
      await t.prisma.payoutAccount.create({
        data: { organisationId: orgId, provider: PaymentProviderKey.FAKE, providerAccountId: state.accountId, country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
      });
      expect(await t.app.get(PayoutService).pay(order.id)).toBe('TRANSFERRED');
      expect([...t.payments.transfers.values()][0].amountMinor).toBe(287);
      expect(t.payments.reversals.size).toBe(0);
      expect(await ledger(order.id)).toEqual([['CHARGE', 600], ['FEE', FEE], ['REFUND', 200], ['COMMISSION', 72], ['DONATION', 7], ['TRANSFER', 287]]);
    });

    it('R-PAY-04: a business-caused refund charges the business its fee share', async () => {
      const order = await paidOut(1);
      await refunds().refund(order.id, { amountMinor: 200, reason: 'BUSINESS_CANCEL', businessCaused: true, actor: { type: 'ADMIN', ref: '1' }, idempotencyKey: 'r-1' });
      const [charge] = await t.prisma.businessCharge.findMany();
      expect(charge).toMatchObject({ organisationId: orgId, orderId: order.id, reason: 'BUSINESS_CANCEL', status: 'OPEN', currency: 'AUD' });
      expect(charge.amountMinor).toBe(Math.round((FEE * 200) / 600)); // 41 × 200 / 600 = 13.67 → 14
      expect(charge.amountMinor).toBe(14);
    });

    it('pending at the provider → settled by refund.updated; a failed refund is uncounted again', async () => {
      const ok = await paidOrder(1);
      const bad = await paidOrder(2);
      t.payments.refundStatus = 'pending';
      await cancellation().cancelByConsumer(buyer, ok.publicId, null);
      await cancellation().cancelByConsumer(buyer, bad.publicId, null);
      const [r1, r2] = await t.prisma.refund.findMany({ orderBy: { id: 'asc' } });
      expect([r1.status, r2.status]).toEqual(['PENDING', 'PENDING']);
      expect(await t.prisma.outboxEvent.count({ where: { type: 'savers.order.refunded' } })).toBe(0);

      t.payments.fakeSetRefundStatus(r1.providerRefundId!, 'succeeded');
      await refundEvent('refund.updated', r1.providerRefundId!);
      await refundEvent('refund.updated', r1.providerRefundId!); // redelivery
      expect((await t.prisma.refund.findUniqueOrThrow({ where: { id: r1.id } })).status).toBe('SUCCEEDED');
      expect(await t.prisma.outboxEvent.count({ where: { type: 'savers.order.refunded' } })).toBe(1);

      t.payments.fakeSetRefundStatus(r2.providerRefundId!, 'failed', 'charge_for_pending_refund_disputed');
      await refundEvent('refund.failed', r2.providerRefundId!);
      expect(await t.prisma.refund.findUniqueOrThrow({ where: { id: r2.id } })).toMatchObject({ status: 'FAILED', failureReason: 'charge_for_pending_refund_disputed' });
      expect(await reload(bad.id)).toMatchObject({ status: 'CANCELLED_BY_CONSUMER', refundedMinor: 0, refundState: 'NONE' });
      expect(await t.prisma.orderEvent.count({ where: { orderId: bad.id, type: 'REFUND_FAILED' } })).toBe(1);
      expect(await ledger(bad.id)).toEqual([]);
    });

    it('sweep: sends refunds never sent and re-reads long-pending ones', async () => {
      const order = await paidOrder(1);
      t.payments.failRefunds = true;
      await cancellation().cancelByConsumer(buyer, order.publicId, null);
      t.payments.failRefunds = false;
      const [refund] = await t.prisma.refund.findMany();
      await refunds().sweep(); // too fresh: within a minute
      expect((await t.prisma.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe('PENDING');
      await t.prisma.refund.update({ where: { id: refund.id }, data: { updatedAt: new Date(NOW.getTime() - 2 * 60_000) } });
      await refunds().sweep();
      expect((await t.prisma.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe('SUCCEEDED');
    });
  });

  describe('admin remove (SPEC: REMOVED)', () => {
    it('removes the listing, withdraws what is left and cancels its open orders by ADMIN with a full refund', async () => {
      const admin = await createPlatformAdmin(t.prisma);
      const a = await paidOrder(1);
      const b = await paidOrder(2);
      t.clock.at = OPEN;
      await t.app.get(RedemptionService).redeem(b.publicId, { type: 'CONSUMER', consumer: buyer }, key(60));
      t.notifier.sent = [];

      const result = await cancellation().removeListing(listingId, 'Unsafe food', admin.id);
      expect(result.cancelledOrders).toBe(1);
      expect(await listing()).toMatchObject({ status: 'REMOVED', quantityWithdrawn: 8, quantitySold: 2 });
      expect(await reload(a.id)).toMatchObject({ status: 'CANCELLED_BY_ADMIN', cancelReason: 'Unsafe food', refundState: 'FULL' });
      expect((await reload(b.id)).status).toBe('COLLECTED');
      expect(await t.prisma.refund.findFirstOrThrow()).toMatchObject({ reason: 'ADMIN', businessCaused: false, createdByType: 'ADMIN', createdByRef: String(admin.id) });
      expect(t.realtime.cancelled).toEqual([expect.objectContaining({ orderId: a.publicId, by: 'ADMIN' })]);
      expect(t.notifier.sent.map((n) => n.type)).toEqual(['SAVERS_ORDER_CANCELLED']);

      expect(await cancellation().removeListing(listingId, 'again', admin.id)).toMatchObject({ cancelledOrders: 0 });
    });
  });
});
