/**
 * S7b races against the local test DB: the success webhook, the app's payment-status check and reservation expiry all
 * hitting one order at once (one confirmation, one code, one event), and collection codes unique among a site's
 * ACTIVE codes (R-COL-02).
 */
import { Consumer, OrgType, SaversOrder, SaversOrderStatus } from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { ConsumerContextService } from '../../src/modules/internal-api/consumer-context.service';
import { CheckoutService } from '../../src/modules/savers/checkout/checkout.service';
import { CollectionCodeCrypto } from '../../src/modules/savers/orders/collection-code.crypto';
import { OrderPaymentService } from '../../src/modules/savers/orders/order-payment.service';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const ref = (n: number) => `usr_${n.toString(16).padStart(24, '0')}`;
const key = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

describe('S7b payment races (local test DB)', () => {
  let t: SaversTestApp;
  let siteId: number;
  let listingId: string;
  const payments = () => t.app.get(OrderPaymentService);
  const consumer = (n: number): Promise<Consumer> => t.app.get(ConsumerContextService).resolve(ref(n), `Buyer ${n}`);
  const buy = async (n: number): Promise<SaversOrder> => {
    const res = await t.app.get(CheckoutService).checkout(await consumer(n), key(n), {
      siteRef: `site_${siteId}`, lines: [{ listingId, quantity: 1 }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600,
    });
    return t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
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
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('E3 in parallel: 5 webhooks + 5 status checks + 2 expiry runs → one confirmation, one code, one order.paid', async () => {
    const order = await buy(1);
    t.payments.fakeSetPaymentStatus(order.paymentIntentId!, 'succeeded');
    t.clock.at = new Date(NOW.getTime() + 600_000);
    const buyer = await consumer(1);
    await Promise.all([
      ...Array.from({ length: 5 }, () => payments().onPaymentSignal(order.paymentIntentId!, 'SUCCEEDED')),
      ...Array.from({ length: 5 }, () => payments().paymentStatus(buyer, order.publicId)),
      payments().expire(order.id),
      payments().expire(order.id),
    ]);
    expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(SaversOrderStatus.AWAITING_COLLECTION);
    expect(await t.prisma.collectionCode.count({ where: { orderId: order.id } })).toBe(1);
    expect(await t.prisma.collectionAuthorisation.count({ where: { orderId: order.id } })).toBe(1);
    expect(await t.prisma.orderEvent.count({ where: { orderId: order.id, type: 'PAID' } })).toBe(1);
    expect(await t.prisma.outboxEvent.count({ where: { type: 'savers.order.paid' } })).toBe(1);
    expect(await t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: listingId } })).toMatchObject({ quantitySold: 1, quantityReserved: 0 });
  });

  it('a decline racing a success: the provider state wins (paid)', async () => {
    const order = await buy(1);
    t.payments.fakeSetPaymentStatus(order.paymentIntentId!, 'succeeded');
    await Promise.all([payments().onPaymentSignal(order.paymentIntentId!, 'FAILED'), payments().onPaymentSignal(order.paymentIntentId!, 'SUCCEEDED')]);
    expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(SaversOrderStatus.AWAITING_COLLECTION);
  });

  it('R-COL-02: a code already ACTIVE at the site is never issued again; a USED one may be', async () => {
    const codes = t.app.get(CollectionCodeCrypto);
    const spy = jest.spyOn(codes, 'generate');
    spy.mockReturnValueOnce('123456');
    const first = await buy(1);
    t.payments.fakeSetPaymentStatus(first.paymentIntentId!, 'succeeded');
    await payments().onPaymentSignal(first.paymentIntentId!, 'SUCCEEDED');

    spy.mockReturnValueOnce('123456').mockReturnValueOnce('654321');
    const second = await buy(2);
    t.payments.fakeSetPaymentStatus(second.paymentIntentId!, 'succeeded');
    await payments().onPaymentSignal(second.paymentIntentId!, 'SUCCEEDED');
    const issued = await t.prisma.collectionCode.findMany({ orderBy: { id: 'asc' } });
    expect(issued.map((c) => codes.decrypt(c.codeCipher))).toEqual(['123456', '654321']);

    await t.prisma.collectionCode.update({ where: { id: issued[0].id }, data: { status: 'USED' } });
    spy.mockReturnValueOnce('123456');
    const third = await buy(3);
    t.payments.fakeSetPaymentStatus(third.paymentIntentId!, 'succeeded');
    await payments().onPaymentSignal(third.paymentIntentId!, 'SUCCEEDED');
    const last = await t.prisma.collectionCode.findUniqueOrThrow({ where: { orderId: third.id } });
    expect(codes.decrypt(last.codeCipher)).toBe('123456');
  });
});
