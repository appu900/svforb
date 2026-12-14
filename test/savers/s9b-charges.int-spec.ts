/**
 * S9b against the local test DB: business charges netted from payouts (R-PAY-04: oldest first, never below 0, carried
 * over), a refund after netting (reversal up to what the transfer holds, the rest a new charge), the 30-day charge to the
 * saved payment method with its admin task, and the S9a gaps closed: pending refunds never shrink a payout, a refund
 * during a transfer never edits the payout row, and the S7b stock-gone refund is tracked.
 */
import { BusinessCharge, Consumer, OrgType, PaymentProviderKey, SaversOrder } from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { ConsumerContextService } from '../../src/modules/internal-api/consumer-context.service';
import { CheckoutService } from '../../src/modules/savers/checkout/checkout.service';
import { RedemptionService } from '../../src/modules/savers/collections/redemption.service';
import { OrderPaymentService } from '../../src/modules/savers/orders/order-payment.service';
import { BusinessChargesService } from '../../src/modules/savers/payouts/business-charges.service';
import { PayoutService } from '../../src/modules/savers/payouts/payout.service';
import { RefundService } from '../../src/modules/savers/refunds/refund.service';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const OPEN = new Date('2026-11-30T04:30:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const SHARE = 447; // allocate(600, fee, 20 %, donation 10 %) — S8b
const DAY = 24 * 60 * 60_000;
const key = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

describe('S9b business charges and payouts (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let listingId: string;
  let buyer: Consumer;
  let accountId: string;
  const payouts = () => t.app.get(PayoutService);
  const refunds = () => t.app.get(RefundService);
  const charges = () => t.app.get(BusinessChargesService);
  const reload = (id: number) => t.prisma.saversOrder.findUniqueOrThrow({ where: { id } });
  const charge = (id: number) => t.prisma.businessCharge.findUniqueOrThrow({ where: { id } });
  const adminRefund = (orderId: number, amountMinor: number | undefined, idempotencyKey: string) =>
    refunds().refund(orderId, { amountMinor, reason: 'ADMIN', businessCaused: false, actor: { type: 'ADMIN', ref: '1' }, idempotencyKey });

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
  const openCharge = (amountMinor: number, createdAt = NOW): Promise<BusinessCharge> =>
    t.prisma.businessCharge.create({ data: { organisationId: orgId, reason: 'STORE_CLOSED', amountMinor, currency: 'AUD', createdAt } });
  const payout = (orderId: number) => t.prisma.payout.findFirstOrThrow({ where: { orderId, kind: 'PAYOUT' } });
  const transferAmount = async (orderId: number) => {
    const p = await payout(orderId);
    return p.providerTransferId ? t.payments.transfers.get(p.providerTransferId)!.amountMinor : null;
  };
  const saveCard = () =>
    t.prisma.businessPaymentMethod.create({
      data: { organisationId: orgId, provider: PaymentProviderKey.FAKE, providerCustomerId: 'cus_fake_org', providerPaymentMethodId: 'pm_fake_org', brand: 'visa', last4: '4242' },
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
    await truncateSavers(t.prisma);
    await truncateTables(t.prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(t.prisma);
    orgId = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE, region: 'AU' })).id;
    siteId = (await createSite(t.prisma, orgId, { name: 'South Yarra', marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng })).id;
    await t.prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    listingId = (await insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 10 })).publicId;
    buyer = await t.app.get(ConsumerContextService).resolve('usr_665f1c2ab3d4e5f6a7b8c9d0', 'Sam');
    const state = await t.payments.createConnectedAccount({ organisationId: orgId, country: 'AU', idempotencyKey: `acct-${orgId}` });
    accountId = state.accountId;
    t.payments.fakeVerify(accountId);
    await t.prisma.payoutAccount.create({
      data: { organisationId: orgId, provider: PaymentProviderKey.FAKE, providerAccountId: accountId, country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
    });
  });

  describe('netting (R-PAY-04)', () => {
    it('open charges come off the next payout, oldest first; recovery rows and ledger', async () => {
      const older = await openCharge(30, new Date(NOW.getTime() - DAY));
      const newer = await openCharge(50);
      const order = await collected(1);
      expect(await payouts().pay(order.id)).toBe('TRANSFERRED');
      expect(await payout(order.id)).toMatchObject({ amountMinor: SHARE - 80, nettedMinor: 80 });
      expect(await transferAmount(order.id)).toBe(SHARE - 80);
      expect(await charge(older.id)).toMatchObject({ status: 'NETTED', recoveredMinor: 30 });
      expect(await charge(newer.id)).toMatchObject({ status: 'NETTED', recoveredMinor: 50 });
      const p = await payout(order.id);
      expect(await t.prisma.businessChargeRecovery.findMany({ orderBy: { id: 'asc' } })).toEqual([
        expect.objectContaining({ chargeId: older.id, method: 'NETTED', amountMinor: 30, payoutId: p.id }),
        expect.objectContaining({ chargeId: newer.id, method: 'NETTED', amountMinor: 50, payoutId: p.id }),
      ]);
      const ledger = await t.prisma.ledgerEntry.findMany({ where: { orderId: order.id, type: 'BUSINESS_CHARGE_NETTED' }, orderBy: { id: 'asc' } });
      expect(ledger.map((l) => [l.amountMinor, l.providerRef])).toEqual([[30, `business-charge:${older.id}`], [50, `business-charge:${newer.id}`]]);
      expect((await t.prisma.ledgerEntry.findFirstOrThrow({ where: { orderId: order.id, type: 'TRANSFER' } })).amountMinor).toBe(SHARE - 80);
    });

    it('a charge larger than the payout carries over: payout 0 (nothing to transfer), rest from the next one', async () => {
      const big = await openCharge(500);
      const first = await collected(1);
      expect(await payouts().pay(first.id)).toBe('NOTHING_TO_PAY');
      expect(await payout(first.id)).toMatchObject({ amountMinor: 0, nettedMinor: SHARE, status: 'PAID' });
      expect(await charge(big.id)).toMatchObject({ status: 'OPEN', recoveredMinor: SHARE });
      const second = await collected(2);
      expect(await payouts().pay(second.id)).toBe('TRANSFERRED');
      expect(await payout(second.id)).toMatchObject({ amountMinor: SHARE - (500 - SHARE), nettedMinor: 500 - SHARE });
      expect(await charge(big.id)).toMatchObject({ status: 'NETTED', recoveredMinor: 500 });
    });

    it('parallel payouts never take the same money twice', async () => {
      const c = await openCharge(100);
      const [a, b] = [await collected(1), await collected(2)];
      await Promise.all([payouts().pay(a.id), payouts().pay(b.id)]);
      const netted = (await payout(a.id)).nettedMinor + (await payout(b.id)).nettedMinor;
      expect(netted).toBe(100);
      expect(await charge(c.id)).toMatchObject({ status: 'NETTED', recoveredMinor: 100 });
    });

    it('a refund after netting: reversal up to what the transfer holds, the rest becomes a new charge', async () => {
      await openCharge(400);
      const order = await collected(1);
      await payouts().pay(order.id);
      expect(await transferAmount(order.id)).toBe(SHARE - 400); // 47
      await adminRefund(order.id, undefined, 'r-1'); // all of it: the business share becomes 0
      const reversals = await t.prisma.payout.findMany({ where: { orderId: order.id, kind: 'REVERSAL' } });
      expect(reversals.map((r) => [r.amountMinor, r.status])).toEqual([[SHARE - 400, 'PAID']]);
      const shortfall = await t.prisma.businessCharge.findFirstOrThrow({ where: { reason: 'REVERSAL_SHORTFALL' } });
      expect(shortfall).toMatchObject({ orderId: order.id, amountMinor: 400, status: 'OPEN', refundId: null });
    });
  });

  describe('S9a gaps', () => {
    it('a pending refund never shrinks the payout; when it succeeds later the difference is reversed', async () => {
      const order = await collected(1);
      t.payments.refundStatus = 'pending';
      const refund = await adminRefund(order.id, 200, 'r-1');
      expect(refund.status).toBe('PENDING');
      expect(await payouts().pay(order.id)).toBe('TRANSFERRED');
      expect(await transferAmount(order.id)).toBe(SHARE);

      t.payments.fakeSetRefundStatus(refund.providerRefundId!, 'succeeded');
      await refunds().onRefundUpdated(refund.providerRefundId!);
      const [reversal] = await t.prisma.payout.findMany({ where: { orderId: order.id, kind: 'REVERSAL' } });
      expect(reversal).toMatchObject({ amountMinor: SHARE - 287, status: 'PAID' });
    });

    it('a pending refund that fails changes no money: the business keeps its full share', async () => {
      const order = await collected(1);
      t.payments.refundStatus = 'pending';
      const refund = await adminRefund(order.id, 200, 'r-1');
      await payouts().pay(order.id);
      t.payments.fakeSetRefundStatus(refund.providerRefundId!, 'failed', 'expired_or_canceled_card');
      await refunds().onRefundUpdated(refund.providerRefundId!);
      expect(await reload(order.id)).toMatchObject({ refundedMinor: 0, refundState: 'NONE', businessShareMinor: SHARE });
      expect(await transferAmount(order.id)).toBe(SHARE);
      expect(await t.prisma.payout.count({ where: { kind: 'REVERSAL' } })).toBe(0);
    });

    it('a refund settling while the payout is held never edits the payout row; the reversal waits for the transfer', async () => {
      t.payments.fakeSetAccount(accountId, { payoutsEnabled: false });
      await t.prisma.payoutAccount.updateMany({ data: { payoutsEnabled: false } });
      const order = await collected(1);
      expect(await payouts().pay(order.id)).toBe('HELD');
      await adminRefund(order.id, 200, 'r-1');
      expect(await payout(order.id)).toMatchObject({ amountMinor: SHARE, status: 'PENDING' });
      const [reversal] = await t.prisma.payout.findMany({ where: { orderId: order.id, kind: 'REVERSAL' } });
      expect(reversal).toMatchObject({ amountMinor: SHARE - 287, status: 'PENDING', attempts: 0 });

      t.payments.fakeVerify(accountId);
      await t.prisma.payoutAccount.updateMany({ data: { payoutsEnabled: true } });
      expect(await payouts().pay(order.id)).toBe('TRANSFERRED');
      expect(await transferAmount(order.id)).toBe(SHARE);
      await refunds().sweep();
      expect(await t.prisma.payout.findUniqueOrThrow({ where: { id: reversal.id } })).toMatchObject({ status: 'PAID' });
      expect(await reload(order.id)).toMatchObject({ payoutState: 'ADJUSTED', businessShareMinor: 287 });
    });
  });

  describe('30 days → the saved payment method', () => {
    const later = (days: number) => new Date(NOW.getTime() + days * DAY);

    it('overdue charges are charged together once a day; recovery rows and ledger', async () => {
      await saveCard();
      const a = await openCharge(30);
      const b = await openCharge(20);
      await openCharge(99, later(5)); // not overdue yet
      t.clock.at = later(29);
      await charges().collectOverdue();
      expect(t.payments.savedMethodCharges.size).toBe(0);

      t.clock.at = later(30);
      await Promise.all([charges().collectOverdue(), charges().collectOverdue()]);
      await charges().collectOverdue();
      expect([...t.payments.savedMethodCharges.values()]).toEqual([
        expect.objectContaining({ customerId: 'cus_fake_org', paymentMethodId: 'pm_fake_org', amountMinor: 50, currency: 'AUD', organisationId: orgId }),
      ]);
      expect(await charge(a.id)).toMatchObject({ status: 'CHARGED', recoveredMinor: 30 });
      expect(await charge(b.id)).toMatchObject({ status: 'CHARGED', recoveredMinor: 20 });
      expect(await t.prisma.businessChargeCollection.findFirstOrThrow()).toMatchObject({ status: 'SUCCEEDED', amountMinor: 50 });
      expect(await t.prisma.businessChargeRecovery.count({ where: { method: 'CHARGED' } })).toBe(2);
      expect(await t.prisma.ledgerEntry.findFirstOrThrow({ where: { type: 'BUSINESS_CHARGE_COLLECTED' } })).toMatchObject({ organisationId: orgId, amountMinor: 50, orderId: null });
    });

    it('only what is left after netting is charged', async () => {
      await saveCard();
      const c = await openCharge(500);
      const order = await collected(1);
      await payouts().pay(order.id); // nets 447
      t.clock.at = later(31);
      await charges().collectOverdue();
      expect([...t.payments.savedMethodCharges.values()][0].amountMinor).toBe(500 - SHARE);
      expect(await charge(c.id)).toMatchObject({ status: 'CHARGED', recoveredMinor: 500 });
    });

    it('declined → admin task + alert, charges free for netting again, tried again the next day (one open task)', async () => {
      await saveCard();
      const c = await openCharge(30);
      t.payments.savedMethodOutcome = 'declined';
      t.clock.at = later(31);
      await charges().collectOverdue();
      expect(await t.prisma.businessChargeCollection.findFirstOrThrow()).toMatchObject({ status: 'FAILED', failureReason: 'card_declined' });
      expect(await charge(c.id)).toMatchObject({ status: 'OPEN', collectionId: null });
      const [task] = await t.prisma.adminTask.findMany();
      expect(task).toMatchObject({ type: 'BUSINESS_CHARGE_FAILED', status: 'OPEN', ref: `org:${orgId}`, organisationId: orgId, details: expect.objectContaining({ amountMinor: 30, reason: 'card_declined' }) });

      await charges().collectOverdue(); // same day: not tried again
      expect(t.payments.savedMethodCharges.size).toBe(1);

      t.clock.at = later(32);
      await charges().collectOverdue();
      expect(t.payments.savedMethodCharges.size).toBe(2);
      expect(await t.prisma.adminTask.count()).toBe(1);

      t.payments.savedMethodOutcome = 'succeeded';
      t.clock.at = later(33);
      await charges().collectOverdue();
      expect(await charge(c.id)).toMatchObject({ status: 'CHARGED' });
    });

    it('no saved payment method → admin task; processing (direct debit) settles on a later run', async () => {
      const c = await openCharge(30);
      t.clock.at = later(31);
      await charges().collectOverdue();
      expect((await t.prisma.adminTask.findFirstOrThrow()).details).toMatchObject({ reason: 'NO_PAYMENT_METHOD' });

      await saveCard();
      t.payments.savedMethodOutcome = 'processing';
      t.clock.at = later(32);
      await charges().collectOverdue();
      const collection = await t.prisma.businessChargeCollection.findFirstOrThrow({ where: { status: 'PENDING' } });
      expect(await charge(c.id)).toMatchObject({ status: 'OPEN', collectionId: collection.id });
      // While it is being collected, a payout does not net it.
      const order = await collected(1);
      await payouts().pay(order.id);
      expect((await payout(order.id)).nettedMinor).toBe(0);

      t.payments.fakeSetSavedMethodCharge(collection.providerPaymentId!, 'succeeded');
      await charges().collectOverdue();
      expect(await charge(c.id)).toMatchObject({ status: 'CHARGED', recoveredMinor: 30 });
    });
  });
});
