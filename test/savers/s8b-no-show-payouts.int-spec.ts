/**
 * S8b against the local test DB: no-show (R-ORD-30, E5, E8), consumer flags (R-ORD-35) and the exactly-once payout
 * (R-PAY-01/06/08): one transfer per order across parallel runs and retries, amounts = allocate(), the ledger split,
 * held payouts while the account is not ready, and Connect bank payout webhooks.
 */
import { Consumer, OrgType, PaymentProviderKey, SaversOrder } from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { ConsumerContextService } from '../../src/modules/internal-api/consumer-context.service';
import { allocate } from '../../src/modules/marketplace-core/money/allocation';
import { fakeFeeMinor } from '../../src/modules/payments/fake-payment.provider';
import { CheckoutService } from '../../src/modules/savers/checkout/checkout.service';
import { NoShowService } from '../../src/modules/savers/collections/no-show.service';
import { RedemptionService } from '../../src/modules/savers/collections/redemption.service';
import { WindowStartingService } from '../../src/modules/savers/collections/window-starting.service';
import { OrderPaymentService } from '../../src/modules/savers/orders/order-payment.service';
import { PayoutService } from '../../src/modules/savers/payouts/payout.service';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const OPEN = new Date('2026-11-30T04:30:00Z');
const END = new Date('2026-11-30T06:00:00Z');
const DUE = new Date(END.getTime() + 30 * 60_000); // AU grace 30 min
const HERE = { lat: -37.8396, lng: 144.9924 };
const key = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const minutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

describe('S8b no-show and payouts (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let listingId: string;
  let buyer: Consumer;
  const noShows = () => t.app.get(NoShowService);
  const payouts = () => t.app.get(PayoutService);

  const paidOrder = async (n: number, consumer: Consumer = buyer): Promise<SaversOrder> => {
    t.clock.at = NOW;
    const res = await t.app.get(CheckoutService).checkout(consumer, key(n), {
      siteRef: `site_${siteId}`, lines: [{ listingId, quantity: 1 }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600,
    });
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await t.app.get(OrderPaymentService).onPaymentSignal(pending.paymentIntentId!, 'SUCCEEDED');
    return t.prisma.saversOrder.findUniqueOrThrow({ where: { id: pending.id } });
  };

  const readyAccount = async () => {
    const state = await t.payments.createConnectedAccount({ organisationId: orgId, country: 'AU', idempotencyKey: `acct-${orgId}` });
    t.payments.fakeVerify(state.accountId);
    return t.prisma.payoutAccount.create({
      data: { organisationId: orgId, provider: PaymentProviderKey.FAKE, providerAccountId: state.accountId, country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
    });
  };

  const connectEvent = (type: string, account: string, object: Record<string, unknown>) =>
    t.queue.processor!.process({ source: 'CONNECT', event: { id: `evt_${type}_${object.id as string}`, type, account, created: 0, data: { object } } });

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
    t.realtime.noShows = [];
    t.payoutsQueue.enqueued = [];
    t.ordersQueue.noShows = [];
    await truncateSavers(t.prisma);
    await truncateTables(t.prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(t.prisma);
    await t.prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    orgId = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE, region: 'AU' })).id;
    siteId = (await createSite(t.prisma, orgId, { name: 'South Yarra', marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng })).id;
    await t.prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    listingId = (await insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 10 })).publicId;
    buyer = await t.app.get(ConsumerContextService).resolve('usr_665f1c2ab3d4e5f6a7b8c9d0', 'Sam');
  });

  describe('no-show', () => {
    it('paid → no-show check scheduled at window end + grace; a late time moves the deadline', async () => {
      const order = await paidOrder(1);
      expect(t.ordersQueue.noShows).toEqual([{ orderId: order.id, dueAt: DUE.toISOString() }]);
      await t.prisma.saversOrder.update({ where: { id: order.id }, data: { lateUntil: minutes(END, 40) } });
      t.clock.at = minutes(DUE, 5); // past the old due time, before window end + late + grace
      expect(await noShows().markNoShow(order.id)).toBe(false);
      expect(await noShows().sweep()).toBe(0);
      t.clock.at = minutes(END, 70);
      expect(await noShows().markNoShow(order.id)).toBe(true);
    });

    it('not due before the grace ends', async () => {
      const order = await paidOrder(1);
      t.clock.at = minutes(DUE, -1);
      expect(await noShows().markNoShow(order.id)).toBe(false);
      expect(await noShows().sweep()).toBe(0);
      expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('AWAITING_COLLECTION');
    });

    it('E8: job + sweep + job at once → one NO_SHOW, one event, one outbox row, payout enqueued once', async () => {
      const order = await paidOrder(1);
      t.clock.at = DUE;
      const results = await Promise.all([noShows().markNoShow(order.id), noShows().sweep(), noShows().markNoShow(order.id)]);
      expect(results.filter((r) => r === true || r === 1)).toHaveLength(1);

      const done = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id }, include: { authorisations: true, code: true } });
      expect(done).toMatchObject({ status: 'NO_SHOW', noShowAt: DUE, payoutState: 'PENDING', noShowConsumerId: buyer.id });
      expect(done.authorisations.every((a) => a.status === 'VOID')).toBe(true);
      expect(done.code?.status).toBe('VOID');
      expect(await t.prisma.orderEvent.count({ where: { orderId: order.id, type: 'NO_SHOW' } })).toBe(1);
      const outbox = await t.prisma.outboxEvent.findMany({ where: { type: 'savers.order.no_show' } });
      expect(outbox).toHaveLength(1);
      expect((outbox[0].payload as { data: unknown }).data).toEqual({ orderId: order.publicId, purchaserRef: buyer.consumerRef });
      const outcomes = await t.prisma.foodOutcome.findMany();
      expect(outcomes.map((o) => [o.pathway, o.units, o.valueMinor])).toEqual([['NO_SHOW', 1, 600]]);
      expect(t.payoutsQueue.enqueued).toEqual([order.id]);
      expect(t.notifier.sent.filter((n) => n.type === 'SAVERS_NO_SHOW')).toEqual([{ type: 'SAVERS_NO_SHOW', organisationId: orgId, orderId: order.publicId }]);
      expect(t.realtime.noShows).toEqual([{ orderId: order.publicId, siteId, shortRef: `#${order.reference.slice(-4)}`, lines: [{ name: expect.any(String), quantity: 1 }] }]);
    });

    it('E5: a swipe after the no-show → SAVERS_NO_SHOW_FINAL; a collected order is never made NO_SHOW', async () => {
      const a = await paidOrder(1);
      const b = await paidOrder(2);
      t.clock.at = OPEN;
      await t.app.get(RedemptionService).redeem(b.publicId, { type: 'CONSUMER', consumer: buyer }, key(50));
      t.clock.at = DUE;
      expect(await noShows().sweep()).toBe(1);
      await expect(t.app.get(RedemptionService).redeem(a.publicId, { type: 'CONSUMER', consumer: buyer }, key(51))).rejects.toMatchObject({
        response: { code: 'SAVERS_NO_SHOW_FINAL' },
      });
      expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('COLLECTED');
    });

    it('R-ORD-35: 3 no-shows in 90 days → one OPEN flag kept current; after review the count starts again', async () => {
      const orders: SaversOrder[] = [];
      for (let i = 1; i <= 6; i++) orders.push(await paidOrder(i));
      t.clock.at = DUE;
      await noShows().markNoShow(orders[0].id);
      await noShows().markNoShow(orders[1].id);
      expect(await t.prisma.consumerFlag.count()).toBe(0);
      await noShows().markNoShow(orders[2].id);
      await noShows().markNoShow(orders[3].id);
      let flags = await t.prisma.consumerFlag.findMany();
      expect(flags.map((f) => [f.consumerId, f.reason, f.status, f.count])).toEqual([[buyer.id, 'NO_SHOWS', 'OPEN', 4]]);

      await t.prisma.$executeRaw`UPDATE "consumer_flags" SET "status" = 'REVIEWED', "updatedAt" = ${DUE}`;
      t.clock.at = minutes(DUE, 60);
      await noShows().markNoShow(orders[4].id);
      await noShows().markNoShow(orders[5].id);
      flags = await t.prisma.consumerFlag.findMany({ orderBy: { id: 'asc' } });
      expect(flags.map((f) => [f.status, f.count])).toEqual([['REVIEWED', 4]]);
    });
  });

  describe('SAVERS_WINDOW_STARTING (S8c)', () => {
    const START = new Date('2026-11-30T04:00:00Z');
    const windowStarting = () => t.app.get(WindowStartingService);

    it('paid → notice scheduled 15 min before the window; sent with the orders still awaiting then', async () => {
      t.ordersQueue.windows = [];
      const a = await paidOrder(1);
      await paidOrder(2);
      expect(t.ordersQueue.windows[0]).toEqual({ siteId, windowStart: START.toISOString(), noticeAt: minutes(START, -15).toISOString() });

      t.clock.at = minutes(START, -15);
      expect(await windowStarting().notify(siteId, START.toISOString())).toBe(true);
      expect(t.notifier.sent.filter((n) => n.type === 'SAVERS_WINDOW_STARTING')).toEqual([
        { type: 'SAVERS_WINDOW_STARTING', organisationId: orgId, orders: 2, items: 2, windowStart: START.toISOString() },
      ]);

      t.notifier.sent = [];
      t.clock.at = OPEN;
      await t.app.get(RedemptionService).redeem(a.publicId, { type: 'CONSUMER', consumer: buyer }, key(90));
      expect(await windowStarting().notify(siteId, START.toISOString())).toBe(true);
      expect(t.notifier.sent.find((n) => n.type === 'SAVERS_WINDOW_STARTING')).toMatchObject({ orders: 1, items: 1 });
      expect(await windowStarting().notify(siteId, minutes(START, 60).toISOString())).toBe(false);
    });

    it('an order paid after the notice time schedules nothing', async () => {
      t.ordersQueue.windows = [];
      const order = await paidOrder(1);
      t.ordersQueue.windows = [];
      t.clock.at = minutes(START, -10);
      await windowStarting().schedule(order);
      expect(t.ordersQueue.windows).toEqual([]);
    });
  });

  describe('payouts', () => {
    it('collected → enqueued; parallel runs and restarts transfer once; amounts = allocate(); ledger split', async () => {
      const account = await readyAccount();
      const order = await paidOrder(1);
      t.clock.at = OPEN;
      await t.app.get(RedemptionService).redeem(order.publicId, { type: 'CONSUMER', consumer: buyer }, key(60));
      expect(t.payoutsQueue.enqueued).toEqual([order.id]);

      const results = await Promise.all([payouts().pay(order.id), payouts().pay(order.id), payouts().sweep()]);
      expect(results).toContain('TRANSFERRED');
      expect(await payouts().pay(order.id)).toBe('ALREADY_SENT'); // restart / redelivery

      const fee = fakeFeeMinor(600);
      const split = allocate({ grossMinor: 600, feeMinor: fee, commissionBps: 2000, donationEnabled: true, donationShareBps: 1000 });
      expect(split).toMatchObject({ businessShareMinor: 447, savefulShareMinor: 112, donationMinor: 11 });
      expect(t.payments.transfers.size).toBe(1);
      const [transfer] = [...t.payments.transfers.values()];
      expect(transfer).toMatchObject({
        amountMinor: split.businessShareMinor, currency: 'AUD', destination: account.providerAccountId,
        sourceTransaction: expect.stringMatching(/^ch_fake_/), transferGroup: order.reference, idempotencyKey: `payout:${order.id}`,
      });
      const rows = await t.prisma.payout.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: 'PAYOUT', status: 'PROCESSING', amountMinor: 447, providerTransferId: transfer.id, attempts: 1 });
      expect(await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
        payoutState: 'PROCESSING', feeMinor: fee, businessShareMinor: 447, savefulShareMinor: 112, donationMinor: 11,
      });
      const ledger = await t.prisma.ledgerEntry.findMany({ orderBy: { id: 'asc' } });
      expect(ledger.map((l) => [l.type, l.amountMinor])).toEqual([
        ['CHARGE', 600], ['FEE', fee], ['COMMISSION', 112], ['DONATION', 11], ['TRANSFER', 447],
      ]);
      expect(ledger[4].providerRef).toBe(transfer.id);
    });

    it('no-show orders are paid the standard split too (R-ORD-30)', async () => {
      await readyAccount();
      const order = await paidOrder(1);
      t.clock.at = DUE;
      await noShows().markNoShow(order.id);
      expect(await payouts().pay(order.id)).toBe('TRANSFERRED');
      expect([...t.payments.transfers.values()][0].amountMinor).toBe(447);
    });

    it('a failing transfer → FAILED, retried with the same key; only the last attempt notifies', async () => {
      await readyAccount();
      const order = await paidOrder(1);
      t.clock.at = OPEN;
      await t.app.get(RedemptionService).redeem(order.publicId, { type: 'CONSUMER', consumer: buyer }, key(61));
      t.payments.failTransfers = 2;
      await expect(payouts().pay(order.id)).rejects.toThrow('transfer failed');
      expect(await t.prisma.payout.findFirstOrThrow()).toMatchObject({ status: 'FAILED', failureCode: 'fake_transfer_failed', attempts: 1 });
      expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } })).payoutState).toBe('FAILED');
      await expect(payouts().pay(order.id, { finalAttempt: true })).rejects.toThrow('transfer failed');
      expect(t.notifier.sent.filter((n) => n.type === 'SAVERS_PAYOUT_FAILED')).toEqual([
        { type: 'SAVERS_PAYOUT_FAILED', organisationId: orgId, reference: order.reference },
      ]);
      expect(await payouts().pay(order.id)).toBe('TRANSFERRED');
      expect(t.payments.transferCalls).toBe(3);
      expect(t.payments.transfers.size).toBe(1);
      expect(await t.prisma.payout.findFirstOrThrow()).toMatchObject({ status: 'PROCESSING', failureCode: null, attempts: 3 });
      expect(await t.prisma.ledgerEntry.count({ where: { type: 'TRANSFER' } })).toBe(1);
      expect(await t.prisma.ledgerEntry.count({ where: { type: 'CHARGE' } })).toBe(1);
    });

    it('account not ready → held (no transfer, no push); account.updated restores → retried', async () => {
      const account = await readyAccount();
      await t.prisma.payoutAccount.update({ where: { id: account.id }, data: { payoutsEnabled: false } });
      t.payments.fakeSetAccount(account.providerAccountId, { payoutsEnabled: false });
      const order = await paidOrder(1);
      t.clock.at = OPEN;
      await t.app.get(RedemptionService).redeem(order.publicId, { type: 'CONSUMER', consumer: buyer }, key(62));
      t.payoutsQueue.enqueued = [];

      expect(await payouts().pay(order.id)).toBe('HELD');
      expect(await payouts().sweep()).toBe(0);
      expect(t.payments.transferCalls).toBe(0);
      expect(await t.prisma.payout.findFirstOrThrow()).toMatchObject({ status: 'PENDING', failureCode: 'ACCOUNT_NOT_READY' });
      expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } })).payoutState).toBe('PENDING');
      expect(t.notifier.sent.filter((n) => n.type === 'SAVERS_PAYOUT_FAILED')).toHaveLength(0);

      t.payments.fakeSetAccount(account.providerAccountId, { payoutsEnabled: true });
      await connectEvent('account.updated', account.providerAccountId, { id: account.providerAccountId });
      expect(t.payoutsQueue.enqueued).toEqual([order.id]);
      expect(await payouts().pay(order.id)).toBe('TRANSFERRED');
    });

    it('Connect payout.paid / payout.failed move the transfers it contained', async () => {
      const account = await readyAccount();
      const a = await paidOrder(1);
      const b = await paidOrder(2);
      t.clock.at = OPEN;
      for (const [i, o] of [a, b].entries()) {
        await t.app.get(RedemptionService).redeem(o.publicId, { type: 'CONSUMER', consumer: buyer }, key(70 + i));
        await payouts().pay(o.id);
      }
      const rows = await t.prisma.payout.findMany({ orderBy: { orderId: 'asc' } });
      const paid = t.payments.fakeCreatePayout(account.providerAccountId, [rows[0].providerTransferId!]);
      await connectEvent('payout.paid', account.providerAccountId, { id: paid });
      const failed = t.payments.fakeCreatePayout(account.providerAccountId, [rows[1].providerTransferId!]);
      await connectEvent('payout.failed', account.providerAccountId, { id: failed, failure_code: 'account_closed' });

      expect(await t.prisma.payout.findMany({ orderBy: { orderId: 'asc' }, select: { status: true, providerPayoutId: true, failureCode: true } })).toEqual([
        { status: 'PAID', providerPayoutId: paid, failureCode: null },
        { status: 'FAILED', providerPayoutId: failed, failureCode: 'account_closed' },
      ]);
      const states = await t.prisma.saversOrder.findMany({ where: { id: { in: [a.id, b.id] } }, orderBy: { id: 'asc' }, select: { payoutState: true } });
      expect(states.map((s) => s.payoutState)).toEqual(['PAID', 'FAILED']);
      expect(t.notifier.sent.filter((n) => n.type === 'SAVERS_PAYOUT_FAILED')).toEqual([{ type: 'SAVERS_PAYOUT_FAILED', organisationId: orgId, reference: null }]);
    });

    it('an unpaid or awaiting order is never paid out', async () => {
      await readyAccount();
      const order = await paidOrder(1);
      expect(await payouts().pay(order.id)).toBe('NOT_DUE');
      expect(await payouts().sweep()).toBe(0);
      expect(await t.prisma.payout.count()).toBe(0);
    });
  });
});
