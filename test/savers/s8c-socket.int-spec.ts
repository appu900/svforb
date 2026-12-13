/**
 * S8c `/savers` socket against the local test DB and Redis (ARCHITECTURE §7, CONTRACT §J): unauthenticated sockets are
 * dropped, staff of site A cannot join site B, and `order.created`, `order.collected`, `order.no_show`, `order.cancelled` (S9) and
 * `listing.updated` reach the site room after commit through the Redis fan-out.
 */
import { randomUUID } from 'crypto';
import { Consumer, OrgRole, OrgType, SaversOrder } from '@prisma/client';
import { AddressInfo } from 'net';
import { io, Socket as ClientSocket } from 'socket.io-client';
import { seedSavers } from '../../prisma/seed-savers';
import { ConsumerContextService } from '../../src/modules/internal-api/consumer-context.service';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { CheckoutService } from '../../src/modules/savers/checkout/checkout.service';
import { NoShowService } from '../../src/modules/savers/collections/no-show.service';
import { RedemptionService } from '../../src/modules/savers/collections/redemption.service';
import { OrderCancellationService } from '../../src/modules/savers/orders/order-cancellation.service';
import { OrderPaymentService } from '../../src/modules/savers/orders/order-payment.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp, SiteRole } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const OPEN = new Date('2026-11-30T04:30:00Z');
const END = new Date('2026-11-30T06:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };

describe('S8c /savers socket (local test DB + Redis)', () => {
  let t: SaversTestApp;
  let url: string;
  let orgId: number;
  let siteA: number;
  let siteB: number;
  let listingId: string;
  let staffA: string;
  let buyer: Consumer;
  const clients: ClientSocket[] = [];

  const connect = (token?: string): ClientSocket => {
    const socket = io(url, { transports: ['websocket'], forceNew: true, reconnection: false, ...(token ? { auth: { token } } : {}) });
    clients.push(socket);
    return socket;
  };
  const connected = (socket: ClientSocket) =>
    new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
  const disconnected = (socket: ClientSocket) => new Promise<string>((resolve) => socket.once('disconnect', resolve));
  const subscribe = (socket: ClientSocket, siteId: unknown) =>
    socket.timeout(3000).emitWithAck('subscribe', { siteId }) as Promise<{ ok: boolean; code?: string }>;
  const next = <T>(socket: ClientSocket, event: string) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${event} within 3 s`)), 3000);
      socket.once(event, (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

  const paidOrder = async (): Promise<SaversOrder> => {
    const res = await t.app.get(CheckoutService).checkout(buyer, randomUUID(), {
      siteRef: `site_${siteA}`, lines: [{ listingId, quantity: 1 }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600,
    });
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await t.app.get(OrderPaymentService).onPaymentSignal(pending.paymentIntentId!, 'SUCCEEDED');
    return t.prisma.saversOrder.findUniqueOrThrow({ where: { id: pending.id } });
  };

  beforeAll(async () => {
    process.env.SAVERS_ENABLED = 'true';
    t = await createSaversApp(NOW, { realSocket: true });
    const { port } = t.app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}/savers`;
  });

  afterEach(() => {
    while (clients.length) clients.pop()?.close();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    process.env.SAVERS_ENABLED = 'true';
    t.payments.fakeReset();
    await truncateSavers(t.prisma);
    await truncateTables(t.prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(t.prisma);
    await t.prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    await t.app.get(MarketSettingsService).invalidateMarket('AU');
    orgId = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_MULTI, region: 'AU' })).id;
    const siteData = { marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng };
    siteA = (await createSite(t.prisma, orgId, { name: 'South Yarra', ...siteData })).id;
    siteB = (await createSite(t.prisma, orgId, { name: 'Richmond', ...siteData })).id;
    for (const s of [siteA, siteB]) await t.prisma.saversSite.create({ data: { organisationId: orgId, siteId: s } });
    listingId = (await insertListing(t.prisma, { organisationId: orgId, siteId: siteA, lat: HERE.lat, lng: HERE.lng, quantityTotal: 10 })).publicId;
    const owner = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: owner.id, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    const staff = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: staff.id, organisationId: orgId } });
    await t.prisma.siteAccess.create({ data: { userId: staff.id, siteId: siteA, organisationId: orgId, siteRole: SiteRole.STAFF, grantedBy: owner.id } });
    staffA = t.token({ sub: staff.id, orgId, orgType: OrgType.BUSINESS_MULTI, siteId: siteA, siteRole: SiteRole.STAFF });
    buyer = await t.app.get(ConsumerContextService).resolve('usr_665f1c2ab3d4e5f6a7b8c9d0', 'Sam');
  });

  it('no token, a bad token or an inactive user → disconnected', async () => {
    for (const token of [undefined, 'not-a-jwt', t.token({ sub: 999_999, orgId })]) {
      const socket = connect(token);
      expect(await disconnected(socket)).toBe('io server disconnect');
    }
  });

  it('SAVERS_ENABLED off → disconnected even with a valid token', async () => {
    process.env.SAVERS_ENABLED = 'false';
    expect(await disconnected(connect(staffA))).toBe('io server disconnect');
  });

  it('staff of site A can subscribe to A, not to B or another org’s site; bad bodies refused', async () => {
    const socket = connect(staffA);
    await connected(socket);
    expect(await subscribe(socket, siteA)).toEqual({ ok: true });
    expect(await subscribe(socket, siteB)).toEqual({ ok: false, code: 'SAVERS_FORBIDDEN_SITE' });
    recordFixture('business/socket-events.json', { ok: true }, 'subscribeAckOk');
    recordFixture('business/socket-events.json', { ok: false, code: 'SAVERS_FORBIDDEN_SITE' }, 'subscribeAckForbidden');
    const otherOrg = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE, region: 'AU' })).id;
    const foreign = (await createSite(t.prisma, otherOrg, { name: 'Elsewhere', marketCode: 'AU' })).id;
    expect(await subscribe(socket, foreign)).toEqual({ ok: false, code: 'SAVERS_FORBIDDEN_SITE' });
    expect(await subscribe(socket, 'x')).toEqual({ ok: false, code: 'SAVERS_FORBIDDEN_SITE' });
    expect(await (socket.timeout(3000).emitWithAck('unsubscribe', { siteId: siteA }) as Promise<unknown>)).toEqual({ ok: true });
  });

  it('order.created, listing.updated, order.collected reach the site room after commit; other rooms get nothing', async () => {
    const socket = connect(staffA);
    await connected(socket);
    expect(await subscribe(socket, siteA)).toEqual({ ok: true });
    const outsider = connect(staffA);
    await connected(outsider);
    let leaked = 0;
    outsider.onAny(() => leaked++);

    const created = next<Record<string, unknown>>(socket, 'order.created');
    const listing = next<Record<string, unknown>>(socket, 'listing.updated');
    const order = await paidOrder();
    expect(await created).toEqual({ siteId: siteA, orderId: order.publicId, shortRef: `#${order.reference.slice(-4)}` });
    expect(await listing).toEqual({ siteId: siteA, listingId, sold: 0, reserved: 1, remaining: 9, status: 'LIVE' });
    recordFixture('business/socket-events.json', await created, 'order.created');
    recordFixture('business/socket-events.json', await listing, 'listing.updated');

    t.clock.at = OPEN;
    const collected = next<Record<string, unknown>>(socket, 'order.collected');
    await t.app.get(RedemptionService).redeem(order.publicId, { type: 'CONSUMER', consumer: buyer }, randomUUID());
    expect(await collected).toEqual({
      siteId: siteA, orderId: order.publicId, shortRef: `#${order.reference.slice(-4)}`,
      lines: [{ name: expect.any(String), quantity: 1 }], collectedAt: OPEN.toISOString(), method: 'CONSUMER_SWIPE',
    });
    expect(JSON.stringify(await collected)).not.toContain('usr_');
    recordFixture('business/socket-events.json', await collected, 'order.collected');
    expect(leaked).toBe(0);
  });

  it('order.no_show reaches the site room', async () => {
    const socket = connect(staffA);
    await connected(socket);
    await subscribe(socket, siteA);
    const order = await paidOrder();
    t.clock.at = new Date(END.getTime() + 30 * 60_000);
    const noShow = next<Record<string, unknown>>(socket, 'order.no_show');
    await t.app.get(NoShowService).markNoShow(order.id);
    expect(await noShow).toEqual({ siteId: siteA, orderId: order.publicId, shortRef: `#${order.reference.slice(-4)}`, lines: [{ name: expect.any(String), quantity: 1 }] });
    recordFixture('business/socket-events.json', await noShow, 'order.no_show');
  });

  it('order.cancelled reaches the site room (S9)', async () => {
    const socket = connect(staffA);
    await connected(socket);
    await subscribe(socket, siteA);
    const order = await paidOrder();
    t.clock.at = NOW;
    const cancelled = next<Record<string, unknown>>(socket, 'order.cancelled');
    await t.app.get(OrderCancellationService).cancelByConsumer(buyer, order.publicId, null);
    expect(await cancelled).toEqual({ siteId: siteA, orderId: order.publicId, shortRef: `#${order.reference.slice(-4)}`, by: 'CONSUMER' });
    recordFixture('business/socket-events.json', await cancelled, 'order.cancelled');
  });
});
