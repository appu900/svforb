/**
 * S10a over HTTP: nominated collectors and gifts (CONTRACT C.6; SPEC R-GFT-01..08). E12 (gift: create → accept →
 * recipient swipes; declined → resend; expired; reassigned), E13 (nominee revoke, then the old link →
 * SAVERS_INVITE_INVALID), switching an order (R-GFT-08), and that no recipient response ever carries a price
 * (R-GFT-03: the JSON is grepped). Responses are checked against the zod contract and written as fixtures.
 */
import { randomUUID } from 'crypto';
import { CollectionAuthorisationStatus, CollectionHolderType, OrgType, SaversOrder } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import {
  ConsumerOrderStatusSchema,
  ErrorBodySchema,
  EventsBatchSchema,
  GiftUpdatedDataSchema,
  InviteAcceptedSchema,
  InviteCreatedSchema,
  InviteResolvedSchema,
  InviteStatusSchema,
} from '../../src/modules/internal-api/contract/internal-savers.contract';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { hashInviteToken, InviteService } from '../../src/modules/savers/orders/invite.service';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { internalHeaders } from './utils/internal-sign';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

/** Monday 30 Nov 2026, 11:00 in Melbourne; the window is 15:00–17:00 local (04:00–06:00Z); AU no-show grace 30 min. */
const NOW = new Date('2026-11-30T00:00:00Z');
const OPEN = new Date('2026-11-30T04:30:00Z');
const END = new Date('2026-11-30T06:00:00Z');
const EXPIRES = new Date(END.getTime() + 30 * 60_000);
const HERE = { lat: -37.8396, lng: 144.9924 };
const BUYER = 'usr_665f1c2ab3d4e5f6a7b8c9d0';
const FRIEND = 'usr_665f1c2ab3d4e5f6a7b8c9d1';
const OTHER = 'usr_665f1c2ab3d4e5f6a7b8c9d2';
const NAMES: Record<string, string> = { [BUYER]: 'Sam', [FRIEND]: 'Alex', [OTHER]: 'Jo' };
/** Any money field or value a gift recipient must never see (R-GFT-03). */
const PRICE = /minor|price|total|saving|amount|"\$|AUD/i;

describe('S10a invites over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let siteId: number;
  let bag: string;
  const http = () => request(t.app.getHttpServer());

  const internal = (method: 'GET' | 'POST', path: string, body: unknown, consumer: string | null, key?: string) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const headers = internalHeaders(method, path, raw, t.clock.now(), consumer ? { consumer, consumerName: NAMES[consumer] } : {});
    if (key) headers['Idempotency-Key'] = key;
    const req = method === 'GET' ? http().get(path) : http().post(path);
    return raw ? req.set(headers).set('Content-Type', 'application/json').send(raw) : req.set(headers);
  };
  const createInvite = (orderId: string, body: unknown, consumer = BUYER) => internal('POST', `/api/v1/internal/savers/orders/${orderId}/invites`, body, consumer);
  const revoke = (inviteId: string, consumer = BUYER) => internal('POST', `/api/v1/internal/savers/invites/${inviteId}/revoke`, undefined, consumer);
  const resolve = (token: string, consumer: string | null = FRIEND) =>
    internal('GET', `/api/v1/internal/savers/invites/resolve?token=${encodeURIComponent(token)}`, undefined, consumer);
  const accept = (token: string, consumer = FRIEND) => internal('POST', '/api/v1/internal/savers/invites/accept', { token }, consumer);
  const decline = (token: string, consumer = FRIEND) => internal('POST', '/api/v1/internal/savers/invites/decline', { token }, consumer);
  const status = (orderId: string, consumer: string) => internal('GET', `/api/v1/internal/savers/orders/${orderId}/status`, undefined, consumer);
  const redeem = (orderId: string, consumer: string) => internal('POST', `/api/v1/internal/savers/orders/${orderId}/redeem`, undefined, consumer, randomUUID());
  const tokenOf = (url: string) => url.split('/').pop() as string;
  const fails = (res: request.Response, statusCode: number, code: string) => {
    expect(res.status).toBe(statusCode);
    expect(ErrorBodySchema.parse(res.body).code).toBe(code);
    return res.body as unknown;
  };
  const noPrice = (res: request.Response) => expect(JSON.stringify(res.body)).not.toMatch(PRICE);

  const paidOrder = async (fulfilmentType: 'SELF_COLLECT' | 'GIFT' | 'NOMINATED_COLLECTOR' = 'SELF_COLLECT'): Promise<SaversOrder> => {
    const at = t.clock.at;
    t.clock.at = NOW;
    const body = { siteRef: `site_${siteId}`, lines: [{ listingId: bag, quantity: 1 }], fulfilmentType, termsAccepted: true, saveCard: false, expectedTotalMinor: 600 };
    const res = (await internal('POST', '/api/v1/internal/savers/checkout', body, BUYER, randomUUID()).expect(201)).body as { orderId: string };
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await internal('POST', `/api/v1/internal/savers/orders/${res.orderId}/payment-status`, undefined, BUYER).expect(200);
    t.clock.at = at;
    return t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
  };
  const order = (id: number) => t.prisma.saversOrder.findUniqueOrThrow({ where: { id } });
  const giftEvents = async () => {
    const rows = await t.prisma.outboxEvent.findMany({ where: { type: 'savers.gift.updated' }, orderBy: { id: 'asc' } });
    return rows.map((e) => GiftUpdatedDataSchema.parse((e.payload as { data: unknown }).data));
  };
  const eventBatch = async (type: string) => {
    const [e] = await t.prisma.outboxEvent.findMany({ where: { type }, orderBy: { id: 'asc' } });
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

  it('E12 gift: create → resolve (no price) → accept → only the recipient can swipe → COLLECTED; purchaser notified', async () => {
    const o = await paidOrder('GIFT');
    expect(o.giftState).toBe('UNCLAIMED');
    const body = { kind: 'GIFT', recipientName: 'Alex', message: 'Enjoy the pastries!' };
    const created = await createInvite(o.publicId, body).expect(201);
    const invite = InviteCreatedSchema.parse(created.body);
    expect(invite.url).toMatch(/^https:\/\/admin\.saveful\.app\/savers\/gift\/[A-Za-z0-9_-]{43}$/);
    expect(invite.expiresAt).toBe(EXPIRES.toISOString());
    recordFixture('internal/invites-create.json', body, 'request');
    recordFixture('internal/invites-create.json', created.body, 'response201');
    const token = tokenOf(invite.url);
    // Only the hash is stored.
    const row = await t.prisma.collectionInvite.findUniqueOrThrow({ where: { publicId: invite.inviteId } });
    expect(row.tokenHash).toBe(hashInviteToken(token));
    expect(JSON.stringify(row)).not.toContain(token);

    const landing = await resolve(token).expect(200);
    const resolved = InviteResolvedSchema.parse(landing.body);
    expect(resolved).toMatchObject({
      inviteId: invite.inviteId, kind: 'GIFT', status: 'READY', senderName: 'Sam', recipientName: 'Alex', message: 'Enjoy the pastries!',
      orderReference: o.reference, siteTimezone: 'Australia/Melbourne', site: { name: 'South Yarra', businessName: 'Local Bakery' },
    });
    expect(resolved.lines).toHaveLength(1);
    noPrice(landing);
    recordFixture('internal/invites-resolve.json', landing.body, 'response200');

    const accepted = await accept(token).expect(200);
    expect(InviteAcceptedSchema.parse(accepted.body)).toEqual({ orderId: o.publicId, role: 'GIFT_RECIPIENT' });
    noPrice(accepted);
    recordFixture('internal/invites-accept.json', { token: '<token from the share url>' }, 'request');
    recordFixture('internal/invites-accept.json', accepted.body, 'response200');
    // A repeat by the recipient is the same 200; resolve now shows ACCEPTED to them, ALREADY_CLAIMED to anyone else.
    expect((await accept(token).expect(200)).body).toEqual(accepted.body);
    expect(InviteResolvedSchema.parse((await resolve(token).expect(200)).body).status).toBe('ACCEPTED');
    recordFixture('internal/invites-resolve.json', fails(await resolve(token, OTHER), 409, 'SAVERS_INVITE_ALREADY_CLAIMED'), 'response409AlreadyClaimed');
    fails(await accept(token, OTHER), 409, 'SAVERS_INVITE_ALREADY_CLAIMED');
    expect((await order(o.id)).giftState).toBe('ACCEPTED');

    t.clock.at = OPEN;
    const recipientStatus = await status(o.publicId, FRIEND).expect(200);
    expect(ConsumerOrderStatusSchema.parse(recipientStatus.body).canSwipeNow).toBe(true);
    noPrice(recipientStatus);
    expect(ConsumerOrderStatusSchema.parse((await status(o.publicId, BUYER).expect(200)).body).canSwipeNow).toBe(false);
    fails(await redeem(o.publicId, BUYER), 403, 'SAVERS_NOT_AUTHORISED_COLLECTOR');
    await redeem(o.publicId, FRIEND).expect(200);
    expect(await order(o.id)).toMatchObject({ status: 'COLLECTED', giftState: 'COLLECTED' });

    const [collected] = await t.prisma.outboxEvent.findMany({ where: { type: 'savers.order.collected' } });
    expect((collected.payload as { data: Record<string, unknown> }).data).toMatchObject({ purchaserRef: BUYER, foodRecipientRef: FRIEND, collectorRef: FRIEND });
    expect(await giftEvents()).toEqual([{ orderId: o.publicId, purchaserRef: BUYER, recipientRef: FRIEND, state: 'ACCEPTED' }]);
    recordFixture('events/savers.gift.updated.json', await eventBatch('savers.gift.updated'));
  });

  it('E12 declined → purchaser notified → resend to someone else; or "Collect it myself"', async () => {
    const o = await paidOrder('GIFT');
    const first = InviteCreatedSchema.parse((await createInvite(o.publicId, { kind: 'GIFT', recipientName: 'Alex' }).expect(201)).body);
    const declined = await decline(tokenOf(first.url)).expect(200);
    expect(InviteStatusSchema.parse(declined.body)).toEqual({ inviteId: first.inviteId, status: 'DECLINED' });
    recordFixture('internal/invites-decline.json', { token: '<token from the share url>' }, 'request');
    recordFixture('internal/invites-decline.json', declined.body, 'response200');
    expect((await decline(tokenOf(first.url)).expect(200)).body).toEqual(declined.body);
    expect((await order(o.id)).giftState).toBe('DECLINED');
    expect(await giftEvents()).toEqual([{ orderId: o.publicId, purchaserRef: BUYER, recipientRef: FRIEND, state: 'DECLINED' }]);
    fails(await accept(tokenOf(first.url)), 404, 'SAVERS_INVITE_INVALID');
    recordFixture('internal/invites-resolve.json', fails(await resolve(tokenOf(first.url)), 404, 'SAVERS_INVITE_INVALID'), 'response404Invalid');

    // Resend: a new gift invite; the new recipient accepts.
    const second = InviteCreatedSchema.parse((await createInvite(o.publicId, { kind: 'GIFT', recipientName: 'Jo' }).expect(201)).body);
    expect((await order(o.id)).giftState).toBe('UNCLAIMED');
    await accept(tokenOf(second.url), OTHER).expect(200);
    expect((await order(o.id)).giftState).toBe('ACCEPTED');

    // A second order: after the decline the purchaser collects it themself.
    const o2 = await paidOrder('GIFT');
    const inv = InviteCreatedSchema.parse((await createInvite(o2.publicId, { kind: 'GIFT', recipientName: 'Alex' }).expect(201)).body);
    await decline(tokenOf(inv.url)).expect(200);
    const revoked = await revoke(inv.inviteId).expect(200);
    expect(InviteStatusSchema.parse(revoked.body)).toEqual({ inviteId: inv.inviteId, status: 'REVOKED' });
    expect(await order(o2.id)).toMatchObject({ fulfilmentType: 'SELF_COLLECT', giftState: 'CANCELLED' });
    t.clock.at = OPEN;
    await redeem(o2.publicId, BUYER).expect(200);
  });

  it('E12 expired: past expiresAt → SAVERS_INVITE_EXPIRED; the sweep expires it and tells the purchaser', async () => {
    const o = await paidOrder('GIFT');
    const inv = InviteCreatedSchema.parse((await createInvite(o.publicId, { kind: 'GIFT', recipientName: 'Alex' }).expect(201)).body);
    t.clock.at = new Date(EXPIRES.getTime() + 1000);
    recordFixture('internal/invites-accept.json', fails(await accept(tokenOf(inv.url)), 410, 'SAVERS_INVITE_EXPIRED'), 'response410Expired');
    fails(await resolve(tokenOf(inv.url)), 410, 'SAVERS_INVITE_EXPIRED');
    expect(await t.app.get(InviteService).sweep()).toMatchObject({ expired: 1 });
    expect((await order(o.id)).giftState).toBe('EXPIRED');
    expect((await t.prisma.collectionInvite.findUniqueOrThrow({ where: { publicId: inv.inviteId } })).status).toBe('EXPIRED');
    expect(await giftEvents()).toEqual([{ orderId: o.publicId, purchaserRef: BUYER, state: 'EXPIRED' }]);
    fails(await decline(tokenOf(inv.url)), 410, 'SAVERS_INVITE_EXPIRED');
  });

  it('E12 reassigned: an accepted gift switched to a nominee → old link no longer available, purchaser can swipe again', async () => {
    const o = await paidOrder('GIFT');
    const gift = InviteCreatedSchema.parse((await createInvite(o.publicId, { kind: 'GIFT', recipientName: 'Alex' }).expect(201)).body);
    await accept(tokenOf(gift.url)).expect(200);
    const nominee = InviteCreatedSchema.parse((await createInvite(o.publicId, { kind: 'NOMINEE' }).expect(201)).body);
    expect(nominee.url).toContain('/savers/collect/');
    recordFixture('internal/invites-create.json', nominee, 'response201Nominee');
    expect(await order(o.id)).toMatchObject({ fulfilmentType: 'NOMINATED_COLLECTOR', giftState: 'REASSIGNED' });
    expect((await t.prisma.collectionInvite.findUniqueOrThrow({ where: { publicId: gift.inviteId } })).status).toBe('REVOKED');
    fails(await resolve(tokenOf(gift.url)), 404, 'SAVERS_INVITE_INVALID');
    // The old recipient lost access; the purchaser has theirs back.
    expect((await status(o.publicId, FRIEND)).status).toBe(404);
    t.clock.at = OPEN;
    expect(ConsumerOrderStatusSchema.parse((await status(o.publicId, BUYER).expect(200)).body).canSwipeNow).toBe(true);
  });

  it('E13 nominee: both may collect; revoke, then the old link → SAVERS_INVITE_INVALID', async () => {
    const o = await paidOrder();
    const inv = InviteCreatedSchema.parse((await createInvite(o.publicId, { kind: 'NOMINEE', recipientName: 'Alex' }).expect(201)).body);
    // R-GFT-08: a self-collect order switched to a nominee.
    expect(await order(o.id)).toMatchObject({ fulfilmentType: 'NOMINATED_COLLECTOR', giftState: null });
    const landing = await resolve(tokenOf(inv.url)).expect(200);
    expect(InviteResolvedSchema.parse(landing.body)).toMatchObject({ kind: 'NOMINEE', recipientName: 'Alex', message: null });
    noPrice(landing);
    recordFixture('internal/invites-resolve.json', landing.body, 'response200Nominee');
    expect(InviteAcceptedSchema.parse((await accept(tokenOf(inv.url)).expect(200)).body).role).toBe('NOMINEE');
    t.clock.at = OPEN;
    expect(ConsumerOrderStatusSchema.parse((await status(o.publicId, FRIEND).expect(200)).body).canSwipeNow).toBe(true);
    expect(ConsumerOrderStatusSchema.parse((await status(o.publicId, BUYER).expect(200)).body).canSwipeNow).toBe(true);
    expect(await giftEvents()).toEqual([]);

    const revoked = await revoke(inv.inviteId).expect(200);
    expect(InviteStatusSchema.parse(revoked.body)).toEqual({ inviteId: inv.inviteId, status: 'REVOKED' });
    recordFixture('internal/invites-revoke.json', revoked.body, 'response200');
    expect((await revoke(inv.inviteId).expect(200)).body).toEqual(revoked.body);
    expect(await order(o.id)).toMatchObject({ fulfilmentType: 'SELF_COLLECT' });
    recordFixture('internal/invites-accept.json', fails(await accept(tokenOf(inv.url), OTHER), 404, 'SAVERS_INVITE_INVALID'), 'response404Invalid');
    fails(await resolve(tokenOf(inv.url)), 404, 'SAVERS_INVITE_INVALID');
    fails(await redeem(o.publicId, FRIEND), 403, 'SAVERS_NOT_AUTHORISED_COLLECTOR');
    const auths = await t.prisma.collectionAuthorisation.findMany({ where: { orderId: o.id, holderType: CollectionHolderType.NOMINEE } });
    expect(auths.map((a) => a.status)).toEqual([CollectionAuthorisationStatus.REVOKED]);
  });

  it('a new invite revokes the previous one (R-GFT-01)', async () => {
    const o = await paidOrder();
    const a = InviteCreatedSchema.parse((await createInvite(o.publicId, { kind: 'NOMINEE' }).expect(201)).body);
    const b = InviteCreatedSchema.parse((await createInvite(o.publicId, { kind: 'NOMINEE' }).expect(201)).body);
    fails(await accept(tokenOf(a.url)), 404, 'SAVERS_INVITE_INVALID');
    await accept(tokenOf(b.url)).expect(200);
    expect(await t.prisma.collectionInvite.count({ where: { orderId: o.id, status: { in: ['READY', 'ACCEPTED'] } } })).toBe(1);
  });

  it('who may do what: purchaser only creates/revokes; purchaser cannot claim own link; validation; no consumer → 401', async () => {
    const o = await paidOrder();
    expect((await createInvite(o.publicId, { kind: 'NOMINEE' }, FRIEND)).status).toBe(404);
    expect((await createInvite(o.publicId, { kind: 'GIFT' })).status).toBe(400);
    expect((await createInvite(o.publicId, { kind: 'GIFT', recipientName: 'Alex', message: 'x'.repeat(151) })).status).toBe(400);
    expect((await createInvite(o.publicId, { kind: 'PARCEL' })).status).toBe(400);
    const inv = InviteCreatedSchema.parse((await createInvite(o.publicId, { kind: 'GIFT', recipientName: 'Alex' }).expect(201)).body);
    expect((await revoke(inv.inviteId, FRIEND)).status).toBe(404);
    fails(await accept(tokenOf(inv.url), BUYER), 404, 'SAVERS_INVITE_INVALID');
    fails(await resolve(tokenOf(inv.url), BUYER), 404, 'SAVERS_INVITE_INVALID');
    fails(await resolve('not-a-real-token'), 404, 'SAVERS_INVITE_INVALID');
    expect((await resolve(tokenOf(inv.url), null)).status).toBe(401);
    expect((await internal('POST', '/api/v1/internal/savers/invites/accept', {}, FRIEND)).status).toBe(400);
  });

  it('after collection or cancel: no new invites (state errors); open links are no longer available', async () => {
    const o = await paidOrder();
    const inv = InviteCreatedSchema.parse((await createInvite(o.publicId, { kind: 'NOMINEE' }).expect(201)).body);
    t.clock.at = OPEN;
    await redeem(o.publicId, BUYER).expect(200);
    recordFixture('internal/invites-create.json', fails(await createInvite(o.publicId, { kind: 'NOMINEE' }), 409, 'SAVERS_ALREADY_COLLECTED'), 'response409AlreadyCollected');
    fails(await accept(tokenOf(inv.url)), 404, 'SAVERS_INVITE_INVALID');
    fails(await revoke(inv.inviteId), 409, 'SAVERS_ALREADY_COLLECTED');

    t.clock.at = NOW;
    const o2 = await paidOrder();
    const inv2 = InviteCreatedSchema.parse((await createInvite(o2.publicId, { kind: 'NOMINEE' }).expect(201)).body);
    await internal('POST', `/api/v1/internal/savers/orders/${o2.publicId}/cancel`, {}, BUYER, randomUUID()).expect(200);
    fails(await resolve(tokenOf(inv2.url)), 404, 'SAVERS_INVITE_INVALID');
    fails(await createInvite(o2.publicId, { kind: 'GIFT', recipientName: 'Alex' }), 409, 'SAVERS_ORDER_CANCELLED');
  });
});
