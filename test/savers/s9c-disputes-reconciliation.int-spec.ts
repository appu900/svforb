/**
 * S9c against the local test DB: disputes (R-PAY-05: payout held while open, admin task, ledger from the provider's
 * balance movements, won → released, lost → the business gives its share back, rest charged) and the daily
 * reconciliation (R-PAY-08) with injected mismatches.
 */
import { Consumer, OrgType, PaymentProviderKey, SaversOrder } from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { ConsumerContextService } from '../../src/modules/internal-api/consumer-context.service';
import { fakeFeeMinor } from '../../src/modules/payments/fake-payment.provider';
import { CheckoutService } from '../../src/modules/savers/checkout/checkout.service';
import { RedemptionService } from '../../src/modules/savers/collections/redemption.service';
import { OrderPaymentService } from '../../src/modules/savers/orders/order-payment.service';
import { PayoutService } from '../../src/modules/savers/payouts/payout.service';
import { ReconciliationService } from '../../src/modules/savers/payouts/reconciliation.service';
import { RefundService } from '../../src/modules/savers/refunds/refund.service';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const OPEN = new Date('2026-11-30T04:30:00Z');
const NEXT_DAY = new Date('2026-12-01T01:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const SHARE = 447;
const key = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

describe('S9c disputes and reconciliation (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let listingId: string;
  let buyer: Consumer;
  const payouts = () => t.app.get(PayoutService);
  const recon = () => t.app.get(ReconciliationService);
  const reload = (id: number) => t.prisma.saversOrder.findUniqueOrThrow({ where: { id } });
  const disputeEvent = (type: string, disputeId: string) =>
    t.queue.processor!.process({ source: 'PLATFORM', event: { id: `evt_${type}_${disputeId}_${Math.random()}`, type, created: 0, data: { object: { id: disputeId } } } });
  const ledger = async (orderId: number, types: string[]) =>
    (await t.prisma.ledgerEntry.findMany({ where: { orderId, type: { in: types } }, orderBy: { id: 'asc' } })).map((l) => [l.type, l.amountMinor]);

  const paidOrder = async (n: number): Promise<SaversOrder> => {
    const at = t.clock.at;
    t.clock.at = NOW;
    const res = await t.app.get(CheckoutService).checkout(buyer, key(n), {
      siteRef: `site_${siteId}`, lines: [{ listingId, quantity: 1 }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600,
    });
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await t.app.get(OrderPaymentService).onPaymentSignal(pending.paymentIntentId!, 'SUCCEEDED');
    t.clock.at = at;
    return reload(pending.id);
  };
  const collected = async (n: number): Promise<SaversOrder> => {
    const order = await paidOrder(n);
    const at = t.clock.at;
    t.clock.at = OPEN;
    await t.app.get(RedemptionService).redeem(order.publicId, { type: 'CONSUMER', consumer: buyer }, key(n + 500));
    t.clock.at = at;
    return reload(order.id);
  };

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    t.payments.fakeReset();
    t.payoutsQueue.enqueued = [];
    await truncateSavers(t.prisma);
    await truncateTables(t.prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(t.prisma);
    orgId = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE, region: 'AU' })).id;
    siteId = (await createSite(t.prisma, orgId, { name: 'South Yarra', marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng })).id;
    await t.prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    listingId = (await insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 10 })).publicId;
    buyer = await t.app.get(ConsumerContextService).resolve('usr_665f1c2ab3d4e5f6a7b8c9d0', 'Sam');
    const state = await t.payments.createConnectedAccount({ organisationId: orgId, country: 'AU', idempotencyKey: `acct-${orgId}` });
    t.payments.fakeVerify(state.accountId);
    await t.prisma.payoutAccount.create({
      data: { organisationId: orgId, provider: PaymentProviderKey.FAKE, providerAccountId: state.accountId, country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
    });
  });

  describe('disputes (R-PAY-05)', () => {
    it('opened before the payout: held, admin task, ledger once; won → released and paid', async () => {
      const order = await collected(1);
      const id = t.payments.fakeOpenDispute(order.paymentIntentId!, { feeMinor: 2500 });
      await disputeEvent('charge.dispute.created', id);
      await disputeEvent('charge.dispute.funds_withdrawn', id); // redelivery / follow-up: nothing twice
      expect(await t.prisma.dispute.findUniqueOrThrow({ where: { providerDisputeId: id } })).toMatchObject({
        orderId: order.id, status: 'OPEN', providerStatus: 'needs_response', amountMinor: 600, reason: 'fraudulent',
      });
      expect(await t.prisma.adminTask.findMany()).toEqual([expect.objectContaining({ type: 'DISPUTE_OPENED', status: 'OPEN', ref: `dispute:${id}`, orderId: order.id })]);
      expect(await ledger(order.id, ['DISPUTE_WITHDRAWN', 'DISPUTE_FEE'])).toEqual([['DISPUTE_WITHDRAWN', 600], ['DISPUTE_FEE', 2500]]);

      expect(await payouts().pay(order.id)).toBe('HELD');
      expect(await payouts().sweep()).toBe(0);
      expect(t.payments.transfers.size).toBe(0);

      t.payments.fakeCloseDispute(id, 'won');
      await disputeEvent('charge.dispute.closed', id);
      expect(await t.prisma.dispute.findUniqueOrThrow({ where: { providerDisputeId: id } })).toMatchObject({ status: 'WON', providerStatus: 'won', closedAt: NOW });
      expect(await ledger(order.id, ['DISPUTE_REINSTATED'])).toEqual([['DISPUTE_REINSTATED', 600]]);
      expect(t.payoutsQueue.enqueued).toContain(order.id);
      expect(await payouts().pay(order.id)).toBe('TRANSFERRED');
      expect([...t.payments.transfers.values()][0].amountMinor).toBe(SHARE);
    });

    it('lost after the payout: the business share is reversed', async () => {
      const order = await collected(1);
      await payouts().pay(order.id);
      const id = t.payments.fakeOpenDispute(order.paymentIntentId!);
      await disputeEvent('charge.dispute.created', id);
      t.payments.fakeCloseDispute(id, 'lost');
      await disputeEvent('charge.dispute.closed', id);
      await disputeEvent('charge.dispute.closed', id);
      const reversals = await t.prisma.payout.findMany({ where: { orderId: order.id, kind: 'REVERSAL' } });
      expect(reversals.map((r) => [r.amountMinor, r.status, r.idempotencyKey])).toEqual([[SHARE, 'PAID', `dispute:${id}`]]);
      expect(await reload(order.id)).toMatchObject({ payoutState: 'ADJUSTED', businessShareMinor: 0 });
      expect(await t.prisma.businessCharge.count()).toBe(0);
    });

    it('lost after a payout that had charges netted: what the transfer holds is reversed, the rest charged', async () => {
      await t.prisma.businessCharge.create({ data: { organisationId: orgId, reason: 'STORE_CLOSED', amountMinor: 400, currency: 'AUD', createdAt: NOW } });
      const order = await collected(1);
      await payouts().pay(order.id);
      const id = t.payments.fakeOpenDispute(order.paymentIntentId!);
      t.payments.fakeCloseDispute(id, 'lost');
      await disputeEvent('charge.dispute.closed', id); // created and lost in one sync
      expect((await t.prisma.payout.findFirstOrThrow({ where: { orderId: order.id, kind: 'REVERSAL' } })).amountMinor).toBe(SHARE - 400);
      expect(await t.prisma.businessCharge.findFirstOrThrow({ where: { reason: 'DISPUTE_LOST' } })).toMatchObject({ amountMinor: 400, orderId: order.id, status: 'OPEN' });
    });

    it('lost before the payout: the business is never paid', async () => {
      const order = await collected(1);
      const id = t.payments.fakeOpenDispute(order.paymentIntentId!);
      await disputeEvent('charge.dispute.created', id);
      t.payments.fakeCloseDispute(id, 'lost');
      await disputeEvent('charge.dispute.closed', id);
      expect(await reload(order.id)).toMatchObject({ payoutState: 'NOT_DUE' });
      expect(await payouts().pay(order.id)).toBe('NOT_DUE');
      expect(t.payments.transfers.size).toBe(0);
    });

    it('an inquiry closed without a chargeback counts as won; disputes on other charges are ignored', async () => {
      const order = await collected(1);
      const id = t.payments.fakeOpenDispute(order.paymentIntentId!, { status: 'warning_needs_response' });
      await disputeEvent('charge.dispute.created', id);
      t.payments.fakeCloseDispute(id, 'warning_closed');
      await disputeEvent('charge.dispute.closed', id);
      expect((await t.prisma.dispute.findFirstOrThrow()).status).toBe('WON');

      const other = await t.payments.createPayment({ amountMinor: 9900, currency: 'AUD', customerId: 'cus_x', orderId: 'billing', reference: 'INV-1', saveCard: false, idempotencyKey: 'billing-1' });
      t.payments.fakeSetPaymentStatus(other.id, 'succeeded');
      const foreign = t.payments.fakeOpenDispute(other.id);
      await disputeEvent('charge.dispute.created', foreign);
      expect(await t.prisma.dispute.count()).toBe(1);
    });
  });

  describe('daily reconciliation (R-PAY-08)', () => {
    /** A day with a charge, a transfer, a partial refund and its reversal, recorded at the provider that day. */
    const busyDay = async () => {
      const order = await collected(1);
      t.clock.at = OPEN;
      await payouts().pay(order.id);
      await t.app.get(RefundService).refund(order.id, { amountMinor: 200, reason: 'ADMIN', businessCaused: false, actor: { type: 'ADMIN', ref: '1' }, idempotencyKey: 'r-1' });
      t.payments.fakeRecordBalance(new Date('2026-11-30T12:00:00Z'));
      t.clock.at = NEXT_DAY;
      return order;
    };

    it('a clean day → OK, stored once; the hourly job does not run it again', async () => {
      await busyDay();
      // A charge of another product on the same account is not Savers.
      t.payments.balanceTxns.push({
        id: 'txn_billing', kind: 'charge', type: 'charge', amountMinor: 9900, feeMinor: 200, currency: 'AUD', createdAt: new Date('2026-11-30T13:00:00Z'),
        objectId: 'ch_billing', paymentIntentId: 'pi_billing', transferId: null, transferGroup: null,
      });
      const result = await recon().runDue();
      expect(result).toMatchObject({ day: '2026-11-30', status: 'OK', mismatches: [] });
      expect(result!.checked).toBe(4 + 3); // charge, transfer, refund, reversal; ledger TRANSFER, REFUND, REVERSAL
      expect(await t.prisma.reconciliationRun.findFirstOrThrow()).toMatchObject({ status: 'OK', mismatches: 0 });
      expect(await recon().runDue()).toBeNull();
    });

    it('injected mismatches: wrong amount, wrong fee, unknown Savers charge, a ledger row the provider lacks', async () => {
      const order = await busyDay();
      const transfer = t.payments.balanceTxns.find((b) => b.kind === 'transfer')!;
      transfer.amountMinor = -(SHARE + 1);
      const charge = t.payments.balanceTxns.find((b) => b.kind === 'charge')!;
      charge.feeMinor = fakeFeeMinor(600) + 5;
      t.payments.balanceTxns.push({
        id: 'txn_ghost', kind: 'charge', type: 'charge', amountMinor: 600, feeMinor: 41, currency: 'AUD', createdAt: new Date('2026-11-30T14:00:00Z'),
        objectId: 'ch_ghost', paymentIntentId: 'pi_ghost', transferId: null, transferGroup: 'SV-ABCDEF',
      });
      await t.prisma.ledgerEntry.create({
        data: { orderId: order.id, organisationId: orgId, type: 'TRANSFER', amountMinor: 10, currency: 'AUD', providerRef: 'tr_nowhere', createdAt: new Date('2026-11-30T15:00:00Z') },
      });

      const result = await recon().runDue();
      expect(result!.status).toBe('MISMATCH');
      expect(result!.mismatches).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'transfer', problem: 'AMOUNT', expected: SHARE, actual: SHARE + 1 }),
          expect.objectContaining({ kind: 'charge', problem: 'FEE', expected: fakeFeeMinor(600), actual: fakeFeeMinor(600) + 5 }),
          expect.objectContaining({ kind: 'charge', ref: 'ch_ghost', problem: 'MISSING_IN_SAVERS' }),
          expect.objectContaining({ kind: 'ledger', ref: 'tr_nowhere', problem: 'MISSING_AT_PROVIDER' }),
        ]),
      );
      // The transfer's ledger row also disagrees with the provider's amount.
      expect(result!.mismatches).toHaveLength(5);
      expect(await t.prisma.reconciliationRun.findFirstOrThrow()).toMatchObject({ status: 'MISMATCH', mismatches: 5 });
    });

    it('dispute movements reconcile against the ledger', async () => {
      const order = await collected(1);
      const id = t.payments.fakeOpenDispute(order.paymentIntentId!, { feeMinor: 2500 });
      await disputeEvent('charge.dispute.created', id);
      t.payments.fakeRecordBalance(new Date('2026-11-30T12:00:00Z'));
      t.clock.at = NEXT_DAY;
      expect(await recon().runDue()).toMatchObject({ status: 'OK' });
    });

    it('the provider is unreachable → FAILED, tried again on the next run', async () => {
      await busyDay();
      const list = t.payments.listBalanceTransactions.bind(t.payments);
      t.payments.listBalanceTransactions = () => Promise.reject(new Error('provider down'));
      expect(await recon().runDue()).toBeNull();
      expect(await t.prisma.reconciliationRun.findFirstOrThrow()).toMatchObject({ status: 'FAILED', details: expect.objectContaining({ error: 'provider down' }) });
      t.payments.listBalanceTransactions = list;
      expect(await recon().runDue()).toMatchObject({ status: 'OK' });
    });
  });
});
