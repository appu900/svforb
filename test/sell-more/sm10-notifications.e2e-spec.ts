import { OrgRole } from '@prisma/client';
import { AddressInfo } from 'net';
import { io, Socket } from 'socket.io-client';
import { createUser } from '../utils/db';
import { SaversTestApp } from '../savers/utils/savers-app';
import { NOW, TestBusiness, api, approve, business, buyBody, createSellMoreApp, expectNoSecrets, finishedOrder, publishedListing, resetSellMore, secretsOf, sendNotices, sent, setNow, tokenFor } from './utils/sell-more-app';

describe('SM10 notifications and live updates', () => {
  let t: SaversTestApp;
  let seller: TestBusiness;
  let buyer: TestBusiness;
  let sell: ReturnType<typeof api>;
  let shop: ReturnType<typeof api>;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    t = await createSellMoreApp();
  });
  afterAll(() => t.close());
  afterEach(() => {
    while (sockets.length) sockets.pop()?.close();
  });
  beforeEach(async () => {
    await resetSellMore(t);
    setNow(t, NOW);
    seller = await business(t, { name: 'Fresh Valley Dairy' });
    await approve(t, seller);
    buyer = await business(t, { name: 'Green Leaf Catering' });
    await approve(t, buyer, { seller: false, type: 'FOOD_SERVICE' });
    [sell, shop] = [seller, buyer].map((b) => api(t, b.token));
  });

  /** A colleague with these permissions at the business's site. */
  async function colleague(b: TestBusiness, over: { canSell?: boolean; canBuy?: boolean; site?: boolean } = {}) {
    const user = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: b.org.id, orgRole: OrgRole.ORG_MEMBER, canSell: over.canSell ?? false, canBuy: over.canBuy ?? false } });
    if (over.site !== false) await t.prisma.siteAccess.create({ data: { userId: user.id, siteId: b.site.id, organisationId: b.org.id, grantedBy: b.user.id } });
    return { user, token: tokenFor(t, user, b.org, b.site) };
  }
  const buy = async (listingId: string) => (await shop.post(`/sell-more/market/${listingId}/buy`, buyBody(buyer)).expect(201)).body;

  it('R-SM-NOT-01: only people with the permission and the site, and head office; sent once', async () => {
    const right = await colleague(seller, { canSell: true });
    await colleague(seller, { canSell: false });
    await colleague(seller, { canSell: true, site: false });
    await colleague(seller, { canBuy: true });
    const { listing } = await publishedListing(t, seller);
    const order = await buy(listing.id);
    await sendNotices(t);
    await sendNotices(t);
    expect(sent.push).toEqual([expect.objectContaining({ type: 'SELL_MORE_ORDER_REQUESTED', users: [seller.user.id, right.user.id].map(String).sort(), deepLink: `savefulbusiness://sell-more/orders/${order.id}` })]);
    expect(sent.email.map((e) => e.to).sort()).toEqual([seller.user.email, right.user.email].map((e) => e.toLowerCase()).sort());
    expect(sent.email[0].text).toContain(`/business/sell-more/orders?order=${order.id}`);
  });

  it('someone who lost access before sending gets nothing', async () => {
    const gone = await colleague(seller, { canSell: true });
    const { listing } = await publishedListing(t, seller);
    await buy(listing.id);
    await t.prisma.orgMemeberShip.updateMany({ where: { userId: gone.user.id }, data: { canSell: false } });
    await sendNotices(t);
    expect(sent.push[0].users).toEqual([String(seller.user.id)]);
  });

  it('T18: a hidden seller stays hidden in push and email', async () => {
    const { listing, product } = await publishedListing(t, seller);
    const order = await buy(listing.id);
    await sell.post(`/sell-more/orders/${order.id}/decline`, { version: order.version }).expect(200);
    sent.clear();
    await sendNotices(t);
    const toBuyer = { push: sent.push.filter((p) => p.type === 'SELL_MORE_ORDER_DECLINED'), email: sent.email.filter((e) => e.to === buyer.user.email.toLowerCase()) };
    expect(toBuyer.push).toHaveLength(1);
    expect(toBuyer.email).toHaveLength(1);
    expectNoSecrets(toBuyer, secretsOf(seller, { batchNumber: 'L2391' }, product).filter((s) => s !== buyer.user.email));
  });

  it('preferences: grouped, locked types can’t be switched off, choices are followed', async () => {
    const mine = (await shop.get('/savers/notification-preferences').expect(200)).body;
    expect(mine.types.SAVERS_NEW_ORDER).toBe('PUSH');
    const row = (type: string) => mine.sellMore.find((x: { type: string }) => x.type === type);
    expect(row('SELL_MORE_ORDER_CONFIRMED')).toEqual({ type: 'SELL_MORE_ORDER_CONFIRMED', label: 'Orders confirmed', group: 'SELL_MORE', locked: false, channel: 'BOTH' });
    expect(row('SELL_MORE_RECALL')).toMatchObject({ locked: true, channel: 'BOTH' });
    await shop.put('/savers/notification-preferences', { types: { SELL_MORE_RECALL: 'OFF' } }).expect(400);
    await shop.put('/savers/notification-preferences', { types: { SELL_MORE_ORDER_CONFIRMED: 'OFF' } }).expect(200);
    const { listing } = await publishedListing(t, seller);
    const order = await buy(listing.id);
    await sell.post(`/sell-more/orders/${order.id}/confirm`, { version: order.version }).expect(200);
    await sendNotices(t);
    // The seller also hears that the whole lot needs a new price; the buyer switched “Orders confirmed” off.
    expect(sent.push.map((p) => p.type)).toEqual(['SELL_MORE_ORDER_REQUESTED', 'SELL_MORE_WHOLE_LOT_PRICE_NEEDED']);
    // A colleague without any Sell More permission sees only the Savers types.
    const other = await colleague(buyer);
    expect((await api(t, other.token).get('/savers/notification-preferences').expect(200)).body.sellMore).toBeUndefined();
  });

  it('a recall is always emailed, also to the contact address; one bad address is retried, the others are not repeated', async () => {
    const { listing, product } = await publishedListing(t, seller);
    await finishedOrder(t, seller, buyer, listing.id);
    await t.prisma.sellMoreProfile.update({ where: { organisationId: buyer.org.id }, data: { contactEmail: 'kitchen@green.example' } });
    await sendNotices(t);
    sent.clear();
    sent.failFor = 'kitchen@green.example';
    await sell
      .post('/sell-more/recalls', { productId: product.publicId, batchNumber: 'L2391', reason: 'Glass', instructions: 'Do not use it.', contact: { name: 'Sam', phone: '0390000000', email: 'r@x.example' }, legalConfirmed: true })
      .expect(201);
    await sendNotices(t);
    expect(sent.email.map((e) => e.to)).toEqual([buyer.user.email.toLowerCase()]);
    sent.failFor = null;
    await sendNotices(t);
    expect(sent.email.map((e) => e.to)).toEqual([buyer.user.email.toLowerCase(), 'kitchen@green.example']);
    expect(sent.push.filter((p) => p.type === 'SELL_MORE_RECALL')).toHaveLength(1);
    expect(await t.prisma.sellMoreNotice.count({ where: { type: 'SELL_MORE_RECALL', status: 'SENT' } })).toBe(1);
  });

  it('socket: own organisation only; refused without a valid login', async () => {
    const { port } = t.app.getHttpServer().address() as AddressInfo;
    const connect = (token?: string) => {
      const s = io(`http://127.0.0.1:${port}/sell-more`, { transports: ['websocket'], forceNew: true, reconnection: false, ...(token ? { auth: { token } } : {}) });
      sockets.push(s);
      return s;
    };
    const once = (s: Socket, event: string) => new Promise<unknown>((resolve) => s.once(event, resolve));
    await once(connect(), 'disconnect');
    const [mine, theirs] = [connect(seller.token), connect(buyer.token)];
    await Promise.all([once(mine, 'ready'), once(theirs, 'ready')]);
    const seen: string[] = [];
    theirs.onAny((event: string) => seen.push(event));
    const { listing } = await publishedListing(t, seller);
    const changed = once(mine, 'order.changed');
    const order = await buy(listing.id);
    expect(await changed).toEqual({ orderId: order.id, status: 'REQUESTED' });
    await new Promise((r) => setTimeout(r, 200));
    expect(seen).toContain('order.changed');
    expect(seen).not.toContain('listing.changed');
  });
});
