/**
 * S10b over HTTP: My Orders list and detail (CONTRACT C.7: scopes, C12 labels, role-aware fields, the gift recipient
 * never sees money: the JSON is grepped), ratings (C.8, R-PST-02: only the food recipient of a collected order) and
 * account deletion (C.9, R-SEC-02). Responses are checked against the zod contract and written as fixtures.
 */
import { randomUUID } from 'crypto';
import { OrgType, SaversOrder } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import {
  AnonymiseResultSchema,
  ConsumerOrderDetailSchema,
  ConsumerOrdersPageSchema,
  ErrorBodySchema,
  InviteCreatedSchema,
  RatingResultSchema,
} from '../../src/modules/internal-api/contract/internal-savers.contract';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { internalHeaders } from './utils/internal-sign';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

/** Today's window 04:00–06:00Z (cut-off 02:00Z); tomorrow's 04:00–06:00Z on 1 Dec. */
const NOW = new Date('2026-11-30T00:00:00Z');
const OPEN = new Date('2026-11-30T04:30:00Z');
const PAST_CUTOFF = new Date('2026-11-30T03:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const BUYER = 'usr_665f1c2ab3d4e5f6a7b8c9d0';
const FRIEND = 'usr_665f1c2ab3d4e5f6a7b8c9d1';
const OTHER = 'usr_665f1c2ab3d4e5f6a7b8c9d2';
const NAMES: Record<string, string> = { [BUYER]: 'Sam', [FRIEND]: 'Alex', [OTHER]: 'Jo' };
/** Any money key or value (`…Minor`, price, saving, amount, currency); `totalPages` is pagination, not money. */
const PRICE = /Minor"|price|saving|amount|"currency"|AUD|\$/i;

describe('S10b My Orders, ratings, anonymise over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let siteId: number;
  let bag: string;
  let tomorrowBag: string;
  const http = () => request(t.app.getHttpServer());

  const internal = (method: 'GET' | 'POST' | 'PUT', path: string, body: unknown, consumer: string | null, key?: string) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const headers = internalHeaders(method, path, raw, t.clock.now(), consumer ? { consumer, consumerName: NAMES[consumer] } : {});
    if (key) headers['Idempotency-Key'] = key;
    const req = method === 'GET' ? http().get(path) : method === 'PUT' ? http().put(path) : http().post(path);
    return raw ? req.set(headers).set('Content-Type', 'application/json').send(raw) : req.set(headers);
  };
  const list = (scope: string, consumer: string, extra = '') => internal('GET', `/api/v1/internal/savers/orders?scope=${scope}${extra}`, undefined, consumer);
  const detail = (orderId: string, consumer: string) => internal('GET', `/api/v1/internal/savers/orders/${orderId}`, undefined, consumer);
  const rate = (lineId: string, score: unknown, consumer: string) => internal('PUT', `/api/v1/internal/savers/order-lines/${lineId}/rating`, { score }, consumer);
  const anonymise = (consumer: string) => internal('POST', '/api/v1/internal/savers/consumers/anonymise', undefined, consumer);
  const invite = async (orderId: string, body: unknown) =>
    InviteCreatedSchema.parse((await internal('POST', `/api/v1/internal/savers/orders/${orderId}/invites`, body, BUYER).expect(201)).body);
  const accept = (url: string, consumer: string) => internal('POST', '/api/v1/internal/savers/invites/accept', { token: url.split('/').pop() }, consumer).expect(200);
  const redeem = (orderId: string, consumer: string) => internal('POST', `/api/v1/internal/savers/orders/${orderId}/redeem`, undefined, consumer, randomUUID()).expect(200);
  const fails = (res: request.Response, statusCode: number, code: string) => {
    expect(res.status).toBe(statusCode);
    expect(ErrorBodySchema.parse(res.body).code).toBe(code);
    return res.body as unknown;
  };
  const noMoney = (res: request.Response) => expect(JSON.stringify(res.body)).not.toMatch(PRICE);

  const order = async (opts: { fulfilmentType?: string; listingId?: string; consumer?: string; pay?: boolean } = {}): Promise<SaversOrder> => {
    const at = t.clock.at;
    t.clock.at = NOW;
    const consumer = opts.consumer ?? BUYER;
    const body = {
      siteRef: `site_${siteId}`, lines: [{ listingId: opts.listingId ?? bag, quantity: 1 }], fulfilmentType: opts.fulfilmentType ?? 'SELF_COLLECT',
      termsAccepted: true, saveCard: false, expectedTotalMinor: 600,
    };
    const res = (await internal('POST', '/api/v1/internal/savers/checkout', body, consumer, randomUUID()).expect(201)).body as { orderId: string };
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    if (opts.pay !== false) {
      t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
      await internal('POST', `/api/v1/internal/savers/orders/${res.orderId}/payment-status`, undefined, consumer).expect(200);
    }
    t.clock.at = at;
    return t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
  };
  const lineOf = async (o: SaversOrder) => (await t.prisma.saversOrderLine.findFirstOrThrow({ where: { orderId: o.id } })).publicId;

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
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    await prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    await t.app.get(MarketSettingsService).invalidateMarket('AU');
    const orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_SINGLE, name: 'Local Bakery', region: 'AU' })).id;
    siteId = (await createSite(prisma, orgId, { name: 'South Yarra', marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng })).id;
    await prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    bag = (await insertListing(prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 20 })).publicId;
    tomorrowBag = (
      await insertListing(prisma, {
        organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 20,
        collectionStart: new Date('2026-12-01T04:00:00Z'), collectionEnd: new Date('2026-12-01T06:00:00Z'),
      })
    ).publicId;
  });

  it('scopes: ACTIVE / PAST / GIFTS (sent and received); unpaid hidden; pagination', async () => {
    const mine = await order();
    const sentGift = await order({ fulfilmentType: 'GIFT' });
    const gi = await invite(sentGift.publicId, { kind: 'GIFT', recipientName: 'Alex', message: 'For you' });
    await accept(gi.url, FRIEND);
    const later = await order({ listingId: tomorrowBag });
    await internal('POST', `/api/v1/internal/savers/orders/${later.publicId}/cancel`, {}, BUYER, randomUUID()).expect(200);
    await order({ pay: false });

    const active = ConsumerOrdersPageSchema.parse((await list('ACTIVE', BUYER).expect(200)).body);
    expect(active.rows.map((r) => [r.orderId, r.consumerStatusLabel])).toEqual(
      expect.arrayContaining([[mine.publicId, 'COLLECTION_NOT_OPEN'], [sentGift.publicId, 'GIFT_ACCEPTED']]),
    );
    expect(active.pagination).toEqual({ page: 1, pageSize: 25, total: 2, totalPages: 1 });
    recordFixture('internal/orders-list.json', active, 'response200Active');
    const past = ConsumerOrdersPageSchema.parse((await list('PAST', BUYER).expect(200)).body);
    expect(past.rows.map((r) => [r.orderId, r.consumerStatusLabel])).toEqual([[later.publicId, 'REFUNDED']]);
    const gifts = ConsumerOrdersPageSchema.parse((await list('GIFTS', BUYER).expect(200)).body);
    expect(gifts.rows).toHaveLength(1);
    expect(gifts.rows[0]).toMatchObject({ role: 'PURCHASER', gift: { state: 'ACCEPTED', recipientName: 'Alex' }, totalMinor: 600, currency: 'AUD' });
    recordFixture('internal/orders-list.json', gifts, 'response200GiftsSent');

    // The recipient: the gift is in their ACTIVE and GIFTS lists, without any money; labels are theirs, not the purchaser's.
    const received = await list('GIFTS', FRIEND).expect(200);
    const row = ConsumerOrdersPageSchema.parse(received.body).rows[0];
    expect(row).toMatchObject({ orderId: sentGift.publicId, role: 'GIFT_RECIPIENT', consumerStatusLabel: 'COLLECTION_NOT_OPEN' });
    noMoney(received);
    recordFixture('internal/orders-list.json', received.body, 'response200GiftsReceived');
    t.clock.at = OPEN;
    expect(ConsumerOrdersPageSchema.parse((await list('ACTIVE', FRIEND).expect(200)).body).rows.map((r) => r.consumerStatusLabel)).toEqual(['READY_TO_COLLECT']);
    expect(ConsumerOrdersPageSchema.parse((await list('ACTIVE', OTHER).expect(200)).body).rows).toEqual([]);

    const page2 = ConsumerOrdersPageSchema.parse((await list('ACTIVE', BUYER, '&page=2&pageSize=1').expect(200)).body);
    expect(page2.pagination).toEqual({ page: 2, pageSize: 1, total: 2, totalPages: 2 });
    expect((await list('SOON', BUYER)).status).toBe(400);
    expect((await list('ACTIVE', BUYER, '&pageSize=101')).status).toBe(400);
    expect((await internal('GET', '/api/v1/internal/savers/orders?scope=ACTIVE', undefined, null)).status).toBe(401);
  });

  it('detail is role-aware: purchaser (code, savings, cancel), gift recipient (no money at all), nominee (code, no gift note)', async () => {
    const o = await order({ fulfilmentType: 'GIFT' });
    const purchaserBefore = ConsumerOrderDetailSchema.parse((await detail(o.publicId, BUYER).expect(200)).body);
    expect(purchaserBefore).toMatchObject({
      role: 'PURCHASER', consumerStatusLabel: 'GIFT_AWAITING_ACCEPTANCE', totalMinor: 600, currency: 'AUD', canCancel: true,
      gift: { state: 'UNCLAIMED', recipientName: null, message: null }, refund: { state: 'NONE', refundedMinor: 0 }, receiptUrl: null,
    });
    expect(purchaserBefore.code).toMatch(/^\d{6}$/);
    expect(purchaserBefore.savingMinor).toBeGreaterThan(0);
    recordFixture('internal/orders-detail.json', purchaserBefore, 'response200Purchaser');

    const gi = await invite(o.publicId, { kind: 'GIFT', recipientName: 'Alex', message: 'For you' });
    await accept(gi.url, FRIEND);
    const purchaserAfter = ConsumerOrderDetailSchema.parse((await detail(o.publicId, BUYER).expect(200)).body);
    expect(purchaserAfter).toMatchObject({ consumerStatusLabel: 'GIFT_ACCEPTED', code: null, gift: { state: 'ACCEPTED', recipientName: 'Alex', message: 'For you' } });

    const res = await detail(o.publicId, FRIEND).expect(200);
    const recipient = ConsumerOrderDetailSchema.parse(res.body);
    expect(recipient).toMatchObject({ role: 'GIFT_RECIPIENT', canCancel: false, cancelCutoffAt: null, refund: null, consumerStatusLabel: 'COLLECTION_NOT_OPEN' });
    expect(recipient.code).toMatch(/^\d{6}$/);
    expect(recipient).not.toHaveProperty('totalMinor');
    expect(recipient.lines[0]).not.toHaveProperty('unitPriceMinor');
    noMoney(res);
    recordFixture('internal/orders-detail.json', res.body, 'response200GiftRecipient');

    const n = await order();
    const ni = await invite(n.publicId, { kind: 'NOMINEE', recipientName: 'Jo' });
    await accept(ni.url, OTHER);
    const nominee = ConsumerOrderDetailSchema.parse((await detail(n.publicId, OTHER).expect(200)).body);
    expect(nominee).toMatchObject({ role: 'NOMINEE', gift: null, canCancel: false, totalMinor: 600 });
    expect(nominee).not.toHaveProperty('savingMinor');
    expect(nominee.code).toMatch(/^\d{6}$/);

    expect((await detail(o.publicId, OTHER)).status).toBe(404);
    const unpaid = await order({ pay: false });
    expect((await detail(unpaid.publicId, BUYER)).status).toBe(404);
  });

  it('R-PST-02 ratings: only the food recipient of a collected order; editable; nominees and a gift’s purchaser refused', async () => {
    const g = await order({ fulfilmentType: 'GIFT' });
    const gi = await invite(g.publicId, { kind: 'GIFT', recipientName: 'Alex' });
    await accept(gi.url, FRIEND);
    const line = await lineOf(g);
    recordFixture('internal/rating.json', fails(await rate(line, 4, FRIEND), 403, 'SAVERS_RATING_NOT_ALLOWED'), 'response403NotAllowed');
    t.clock.at = OPEN;
    await redeem(g.publicId, FRIEND);

    const first = await rate(line, 4, FRIEND).expect(200);
    expect(RatingResultSchema.parse(first.body)).toEqual({ lineId: line, score: 4 });
    recordFixture('internal/rating.json', { score: 4 }, 'request');
    recordFixture('internal/rating.json', first.body, 'response200');
    await rate(line, 5, FRIEND).expect(200);
    expect(await t.prisma.itemRating.findMany({ select: { score: true } })).toEqual([{ score: 5 }]);
    const after = ConsumerOrderDetailSchema.parse((await detail(g.publicId, FRIEND).expect(200)).body);
    expect(after).toMatchObject({ consumerStatusLabel: 'COLLECTED', rating: { allowed: true } });
    expect(after.lines[0].rating).toBe(5);
    recordFixture('internal/orders-detail.json', after, 'response200Collected');

    fails(await rate(line, 3, BUYER), 403, 'SAVERS_RATING_NOT_ALLOWED');
    expect(ConsumerOrderDetailSchema.parse((await detail(g.publicId, BUYER).expect(200)).body).rating).toEqual({ allowed: false });
    expect((await rate(line, 3, OTHER)).status).toBe(404);
    expect((await rate(line, 6, FRIEND)).status).toBe(400);
    expect((await rate(line, 2.5, FRIEND)).status).toBe(400);
    expect((await rate('no-such-line', 3, FRIEND)).status).toBe(404);

    // Nominee collects: the purchaser is the food recipient; the nominee may not rate.
    t.clock.at = NOW;
    const n = await order();
    const ni = await invite(n.publicId, { kind: 'NOMINEE' });
    await accept(ni.url, OTHER);
    t.clock.at = OPEN;
    await redeem(n.publicId, OTHER);
    const nl = await lineOf(n);
    fails(await rate(nl, 4, OTHER), 403, 'SAVERS_RATING_NOT_ALLOWED');
    await rate(nl, 4, BUYER).expect(200);
  });

  it('R-SEC-02 anonymise: cancels before the cut-off only, revokes invites and held access, detaches cards, clears names; repeat = same', async () => {
    const today = await order();
    const todayInvite = await invite(today.publicId, { kind: 'GIFT', recipientName: 'Alex', message: 'Hi Alex' });
    const tomorrow = await order({ listingId: tomorrowBag });
    // An accepted gift on BUYER's order past its cut-off: the recipient keeps access and can still collect.
    const accepted = await order({ fulfilmentType: 'GIFT' });
    const acceptedInvite = await invite(accepted.publicId, { kind: 'GIFT', recipientName: 'Jo', message: 'Lunch on me' });
    await accept(acceptedInvite.url, OTHER);
    // BUYER holds an accepted gift on OTHER's order.
    const theirs = await order({ fulfilmentType: 'GIFT', consumer: OTHER });
    const ti = InviteCreatedSchema.parse(
      (await internal('POST', `/api/v1/internal/savers/orders/${theirs.publicId}/invites`, { kind: 'GIFT', recipientName: 'Sam' }, OTHER).expect(201)).body,
    );
    await accept(ti.url, BUYER);
    const buyer = await t.prisma.consumer.findUniqueOrThrow({ where: { consumerRef: BUYER } });
    t.payments.fakeAddCustomerCard(buyer.providerCustomerId!, { paymentMethodId: 'pm_fake_sam', brand: 'visa', last4: '4242', expMonth: 1, expYear: 2030 });

    t.clock.at = PAST_CUTOFF;
    const res = await anonymise(BUYER).expect(200);
    const result = AnonymiseResultSchema.parse(res.body);
    expect(result).toEqual({ anonymisedAt: PAST_CUTOFF.toISOString(), cancelledOrders: 1 });
    recordFixture('internal/anonymise.json', res.body, 'response200');
    expect((await anonymise(BUYER).expect(200)).body).toEqual(res.body);

    const orders = await t.prisma.saversOrder.findMany({ where: { id: { in: [today.id, tomorrow.id, theirs.id] } }, orderBy: { id: 'asc' } });
    // Today's order is past its cut-off: kept (collect or no-show). Tomorrow's: cancelled and refunded.
    expect(orders.map((o) => o.status)).toEqual(['AWAITING_COLLECTION', 'CANCELLED_BY_CONSUMER', 'AWAITING_COLLECTION']);
    expect(orders[1].refundState).toBe('FULL');
    expect(orders[0]).toMatchObject({ fulfilmentType: 'SELF_COLLECT', giftState: 'CANCELLED' });
    // The gift BUYER held goes back to its purchaser.
    expect(orders[2]).toMatchObject({ fulfilmentType: 'SELF_COLLECT', giftState: 'CANCELLED' });
    t.clock.at = OPEN;
    await redeem(theirs.publicId, OTHER);
    const kept = await t.prisma.collectionInvite.findUniqueOrThrow({ where: { publicId: acceptedInvite.inviteId } });
    expect(kept).toMatchObject({ status: 'ACCEPTED', recipientName: null, message: null });
    expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: accepted.id } })).giftState).toBe('ACCEPTED');
    await redeem(accepted.publicId, OTHER);

    const consumer = await t.prisma.consumer.findUniqueOrThrow({ where: { consumerRef: BUYER } });
    expect(consumer).toMatchObject({ displayName: null, providerCustomerId: null });
    expect(t.payments.cards.get('pm_fake_sam')?.detached).toBe(true);
    const sent = await t.prisma.collectionInvite.findUniqueOrThrow({ where: { publicId: todayInvite.inviteId } });
    expect(sent).toMatchObject({ status: 'REVOKED', recipientName: null, message: null });
    // A later call with the name header does not bring the name back.
    await list('PAST', BUYER).expect(200);
    expect((await t.prisma.consumer.findUniqueOrThrow({ where: { consumerRef: BUYER } })).displayName).toBeNull();
    const cancelled = await t.prisma.outboxEvent.findMany({ where: { type: 'savers.order.cancelled' } });
    expect(cancelled.map((e) => (e.payload as { data: { orderId: string; reason: unknown } }).data)).toEqual([
      expect.objectContaining({ orderId: tomorrow.publicId, by: 'CONSUMER', reason: null }),
    ]);
  });
});
