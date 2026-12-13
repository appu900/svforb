/**
 * S10a against the local test DB: the gift sweep (R-GFT-04/06): one unclaimed reminder per GIFT order once the window
 * is within 60 min (also when the gift was never sent; not for an order bought inside that hour; not once accepted),
 * expiry of READY invites, no `gift.updated` for a cancelled order's link; and concurrent accepts (claim once, E12).
 */
import { Consumer, OrgType, SaversOrder } from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { GiftReminderDueDataSchema } from '../../src/modules/internal-api/contract/internal-savers.contract';
import { ConsumerContextService } from '../../src/modules/internal-api/consumer-context.service';
import { CheckoutService } from '../../src/modules/savers/checkout/checkout.service';
import { foodRecipientId } from '../../src/modules/savers/collections/redemption.service';
import { InviteService } from '../../src/modules/savers/orders/invite.service';
import { OrderCancellationService } from '../../src/modules/savers/orders/order-cancellation.service';
import { OrderPaymentService } from '../../src/modules/savers/orders/order-payment.service';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

/** Window 04:00–06:00Z; reminder mark 03:00Z; AU no-show grace 30 min. */
const NOW = new Date('2026-11-30T00:00:00Z');
const START = new Date('2026-11-30T04:00:00Z');
const END = new Date('2026-11-30T06:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const key = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const minutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

describe('S10a gift sweep and claims (local test DB)', () => {
  let t: SaversTestApp;
  let siteId: number;
  let listingId: string;
  let buyer: Consumer;
  let alex: Consumer;
  let jo: Consumer;
  const invites = () => t.app.get(InviteService);

  const paidOrder = async (n: number, fulfilmentType: 'GIFT' | 'SELF_COLLECT' = 'GIFT', at: Date = NOW): Promise<SaversOrder> => {
    t.clock.at = at;
    const res = await t.app.get(CheckoutService).checkout(buyer, key(n), {
      siteRef: `site_${siteId}`, lines: [{ listingId, quantity: 1 }], fulfilmentType, termsAccepted: true, saveCard: false, expectedTotalMinor: 600,
    });
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await t.app.get(OrderPaymentService).onPaymentSignal(pending.paymentIntentId!, 'SUCCEEDED');
    // createdAt is the database clock; stamp the simulated purchase time (the reminder rule reads it).
    return t.prisma.saversOrder.update({ where: { id: pending.id }, data: { createdAt: at } });
  };
  const reminders = () => t.prisma.outboxEvent.findMany({ where: { type: 'savers.gift.reminder_due' }, orderBy: { id: 'asc' } });
  const token = (url: string) => url.split('/').pop() as string;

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
    listingId = (await insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 20 })).publicId;
    const consumers = t.app.get(ConsumerContextService);
    buyer = await consumers.resolve('usr_665f1c2ab3d4e5f6a7b8c9d0', 'Sam');
    alex = await consumers.resolve('usr_665f1c2ab3d4e5f6a7b8c9d1', 'Alex');
    jo = await consumers.resolve('usr_665f1c2ab3d4e5f6a7b8c9d2', 'Jo');
  });

  it('R-GFT-06: one reminder 60 min before the window, unsent or unclaimed gifts only', async () => {
    const neverSent = await paidOrder(1);
    const unclaimed = await paidOrder(2);
    await invites().create(buyer, unclaimed.publicId, { kind: 'GIFT', recipientName: 'Alex' });
    const accepted = await paidOrder(3);
    const inv = await invites().create(buyer, accepted.publicId, { kind: 'GIFT', recipientName: 'Alex' });
    await invites().accept(alex, token(inv.url));
    await paidOrder(4, 'SELF_COLLECT');
    const lateBuy = await paidOrder(5, 'GIFT', minutes(START, -30));

    t.clock.at = minutes(START, -61);
    expect((await invites().sweep()).reminded).toBe(0);
    t.clock.at = minutes(START, -60);
    expect((await invites().sweep()).reminded).toBe(2);
    t.clock.at = minutes(START, -10);
    expect((await invites().sweep()).reminded).toBe(0);

    const sent = await reminders();
    const data = sent.map((e) => GiftReminderDueDataSchema.parse((e.payload as { data: unknown }).data));
    expect(data.map((d) => d.orderId).sort()).toEqual([neverSent.publicId, unclaimed.publicId].sort());
    expect(data.every((d) => d.purchaserRef === buyer.consumerRef)).toBe(true);
    expect(data.map((d) => d.orderId)).not.toContain(lateBuy.publicId);
    const [first] = sent;
    recordFixture('events/savers.gift.reminder_due.json', { events: [{ eventId: first.eventId, ...(first.payload as object) }] });
  });

  it('expiry: READY invites expire at collectionEnd + grace; a cancelled order sends no gift.updated', async () => {
    const live = await paidOrder(1);
    const a = await invites().create(buyer, live.publicId, { kind: 'GIFT', recipientName: 'Alex' });
    const cancelled = await paidOrder(2);
    await invites().create(buyer, cancelled.publicId, { kind: 'GIFT', recipientName: 'Jo' });
    await t.app.get(OrderCancellationService).cancelByConsumer(buyer, cancelled.publicId, null);
    const nominee = await paidOrder(3, 'SELF_COLLECT');
    await invites().create(buyer, nominee.publicId, { kind: 'NOMINEE' });

    t.clock.at = minutes(END, 29);
    expect((await invites().sweep()).expired).toBe(0);
    t.clock.at = minutes(END, 30);
    expect((await invites().sweep()).expired).toBe(3);
    expect((await invites().sweep()).expired).toBe(0);

    const orders = await t.prisma.saversOrder.findMany({ where: { id: { in: [live.id, cancelled.id, nominee.id] } }, orderBy: { id: 'asc' } });
    expect(orders.map((o) => o.giftState)).toEqual(['EXPIRED', 'EXPIRED', null]);
    const updates = await t.prisma.outboxEvent.findMany({ where: { type: 'savers.gift.updated' } });
    expect(updates.map((e) => (e.payload as { data: { orderId: string; state: string } }).data)).toEqual([
      { orderId: live.publicId, purchaserRef: buyer.consumerRef, state: 'EXPIRED' },
    ]);
    expect((await t.prisma.collectionInvite.findUniqueOrThrow({ where: { publicId: a.inviteId } })).status).toBe('EXPIRED');
  });

  it('claim once: two consumers accept at the same moment → exactly one wins; the food recipient is the winner', async () => {
    const o = await paidOrder(1);
    const inv = await invites().create(buyer, o.publicId, { kind: 'GIFT', recipientName: 'Alex' });
    const results = await Promise.allSettled([invites().accept(alex, token(inv.url)), invites().accept(jo, token(inv.url))]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as { response: { code: string } }).response.code).toBe('SAVERS_INVITE_ALREADY_CLAIMED');

    const row = await t.prisma.collectionInvite.findUniqueOrThrow({ where: { publicId: inv.inviteId } });
    const order = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: o.id }, include: { authorisations: true } });
    expect(order.authorisations.filter((a) => a.holderType === 'GIFT_RECIPIENT')).toHaveLength(1);
    expect(foodRecipientId(order, order.authorisations)).toBe(row.acceptedByConsumerId);
    expect(order.authorisations.find((a) => a.holderType === 'PURCHASER')?.status).toBe('REVOKED');
  });
});
