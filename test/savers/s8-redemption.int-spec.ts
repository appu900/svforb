/**
 * S8a redemption races against the local test DB (E4, R-COL-05/09): 10 parallel redemptions, consumer swipes and
 * staff handovers mixed, collect exactly once: one REDEEMED event, one food outcome per line, one
 * `savers.order.collected`, the payout marked due once; every loser gets the actual state.
 */
import { Consumer, OrgType, SaversOrder } from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { ConsumerContextService } from '../../src/modules/internal-api/consumer-context.service';
import { CheckoutService } from '../../src/modules/savers/checkout/checkout.service';
import { RedemptionService } from '../../src/modules/savers/collections/redemption.service';
import { OrderPaymentService } from '../../src/modules/savers/orders/order-payment.service';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const OPEN = new Date('2026-11-30T04:30:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const key = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

describe('S8a redemption races (local test DB)', () => {
  let t: SaversTestApp;
  let siteId: number;
  let listingId: string;
  let buyer: Consumer;
  const redemption = () => t.app.get(RedemptionService);

  const paidOrder = async (n: number): Promise<SaversOrder> => {
    const res = await t.app.get(CheckoutService).checkout(buyer, key(n), {
      siteRef: `site_${siteId}`, lines: [{ listingId, quantity: 2 }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 1200,
    });
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await t.app.get(OrderPaymentService).onPaymentSignal(pending.paymentIntentId!, 'SUCCEEDED');
    return t.prisma.saversOrder.findUniqueOrThrow({ where: { id: pending.id } });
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
    await truncateSavers(t.prisma);
    await truncateTables(t.prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(t.prisma);
    await t.prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    const orgId = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE, region: 'AU' })).id;
    siteId = (await createSite(t.prisma, orgId, { name: 'South Yarra', marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng })).id;
    await t.prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    listingId = (await insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 10 })).publicId;
    buyer = await t.app.get(ConsumerContextService).resolve('usr_665f1c2ab3d4e5f6a7b8c9d0', 'Sam');
  });

  it('E4: 5 swipes + 5 handovers at once → exactly one collects; the rest see SAVERS_ALREADY_COLLECTED', async () => {
    const order = await paidOrder(1);
    t.clock.at = OPEN;
    const attempts = Array.from({ length: 10 }, (_, i) =>
      i % 2 === 0
        ? redemption().redeem(order.publicId, { type: 'CONSUMER', consumer: buyer }, key(100 + i))
        : redemption().redeem(order.publicId, { type: 'BUSINESS_USER', userId: 1, siteId }, key(100 + i)),
    );
    const results = await Promise.allSettled(attempts);
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(won).toHaveLength(1);
    for (const r of lost) expect((r.reason as { getResponse(): { code: string } }).getResponse().code).toBe('SAVERS_ALREADY_COLLECTED');

    const done = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id }, include: { authorisations: true, code: true } });
    expect(done).toMatchObject({ status: 'COLLECTED', payoutState: 'PENDING' });
    expect(await t.prisma.orderEvent.count({ where: { orderId: order.id, type: 'REDEEMED' } })).toBe(1);
    expect(await t.prisma.foodOutcome.count()).toBe(1);
    expect(await t.prisma.outboxEvent.count({ where: { type: 'savers.order.collected' } })).toBe(1);
    expect(done.authorisations.filter((a) => a.status === 'ACTIVE')).toHaveLength(0);
    expect(done.code?.status).not.toBe('ACTIVE');
  });

  it('the winning swipe retried with its key gets the same 200 even after others lost', async () => {
    const order = await paidOrder(1);
    t.clock.at = OPEN;
    const first = await redemption().redeem(order.publicId, { type: 'CONSUMER', consumer: buyer }, key(200));
    await expect(redemption().redeem(order.publicId, { type: 'BUSINESS_USER', userId: 1, siteId }, key(201))).rejects.toMatchObject({ response: { code: 'SAVERS_ALREADY_COLLECTED' } });
    expect(await redemption().redeem(order.publicId, { type: 'CONSUMER', consumer: buyer }, key(200))).toEqual(first);
  });

  it('two orders at once: each collects once, outcomes per order (weight unknown for bags)', async () => {
    const a = await paidOrder(1);
    const b = await paidOrder(2);
    t.clock.at = OPEN;
    await Promise.all([
      redemption().redeem(a.publicId, { type: 'CONSUMER', consumer: buyer }, key(300)),
      redemption().redeem(b.publicId, { type: 'BUSINESS_USER', userId: 1, siteId }, key(301)),
    ]);
    const outcomes = await t.prisma.foodOutcome.findMany({ orderBy: { id: 'asc' } });
    expect(outcomes.map((o) => [o.units, o.weightBasis, o.pathway])).toEqual([
      [2, 'UNKNOWN', 'SOLD_TO_CONSUMER'],
      [2, 'UNKNOWN', 'SOLD_TO_CONSUMER'],
    ]);
  });
});
