import { randomUUID } from 'crypto';
import { SaversTestApp } from '../savers/utils/savers-app';
import { NOW, TestBusiness, adminToken, api, approve, business, buyBody, createSellMoreApp, expectNoSecrets, expectStockAddsUp, offerBody, publishedListing, resetSellMore, runJob, secretsOf, setNow } from './utils/sell-more-app';

const HOUR = 3_600_000;

describe('SM6 buying', () => {
  let t: SaversTestApp;
  let seller: TestBusiness;
  let buyer: TestBusiness;
  let other: TestBusiness;
  let sell: ReturnType<typeof api>;
  let shop: ReturnType<typeof api>;
  let shop2: ReturnType<typeof api>;

  beforeAll(async () => {
    t = await createSellMoreApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await resetSellMore(t);
    setNow(t, NOW);
    seller = await business(t, { name: 'Fresh Valley Dairy' });
    await approve(t, seller);
    buyer = await business(t, { name: 'Green Leaf Catering', address: '80 Bay Street, Port Melbourne VIC 3207', postcode: '3207' });
    other = await business(t, { name: 'North Coast Foods', address: '4 High Street, Kew VIC 3101', postcode: '3101' });
    for (const b of [buyer, other]) await approve(t, b, { seller: false, type: 'FOOD_SERVICE' });
    [sell, shop, shop2] = [seller, buyer, other].map((b) => api(t, b.token));
  });
  afterEach(() => expectStockAddsUp(t));
  const listing = (id: string) => t.prisma.sellMoreListing.findUniqueOrThrow({ where: { publicId: id } });

  it('scenario 1: 40 cartons are held, then confirmed', async () => {
    const { listing: l } = await publishedListing(t, seller);
    const { body: o } = await shop.post(`/sell-more/market/${l.id}/buy`, buyBody(buyer)).expect(201);
    expect(o).toMatchObject({ role: 'BUYER', status: 'REQUESTED', statusLabel: 'Awaiting seller', money: { goodsMinor: 48000, taxMinor: 4800 }, commission: null, contact: null, batchNumber: null, other: { hidden: true, name: null }, actions: ['CANCEL', 'MESSAGE'] });
    expect(o.deadline.secondsLeft).toBe(86400);
    expect(await listing(l.id)).toMatchObject({ heldUnits: 480 });

    const mine = (await sell.get(`/sell-more/orders/${o.id}`).expect(200)).body;
    expect(mine).toMatchObject({ role: 'SELLER', other: { name: 'Green Leaf Catering' }, commission: { amountMinor: 4800, state: 'EXPECTED' } });
    await sell.post(`/sell-more/orders/${o.id}/confirm`, { version: mine.version, agreedFor: '2026-12-16', agreedFrom: '08:00', agreedTo: '10:00' }).expect(200);
    const after = (await shop.get(`/sell-more/orders/${o.id}`).expect(200)).body;
    expect(after).toMatchObject({ status: 'CONFIRMED', other: { hidden: false, name: 'Fresh Valley Dairy' }, batchNumber: 'L2391', deliveryText: '16 Dec, 8 am to 10 am', contact: { name: 'Sam Seller' } });
    expect(await t.prisma.sellMoreNotice.count({ where: { type: 'SELL_MORE_ORDER_CONFIRMED', organisationId: buyer.org.id } })).toBe(1);
  });

  it('scenario 2: $8,000 → $7,000 → $7,600 → accepted, and the listing is sold out', async () => {
    const { listing: l } = await publishedListing(t, seller);
    const { body: o } = await shop.post(`/sell-more/market/${l.id}/offers`, offerBody(buyer)).expect(201);
    expect(o).toMatchObject({ askingMinor: 800000, currentMinor: 700000, turn: 'SELLER', round: 1, actions: ['WITHDRAW', 'REPLY'], other: { hidden: true } });
    expect((await listing(l.id)).status).toBe('SOLD_OUT');
    const countered = (await sell.post(`/sell-more/offers/${o.id}/counter`, { version: 0, priceMinor: 760000 }).expect(200)).body;
    expect(countered).toMatchObject({ currentMinor: 760000, turn: 'BUYER' });
    const { body: order } = await shop.post(`/sell-more/offers/${o.id}/accept`, { version: 1, expectedTotalMinor: 760000 }).expect(200);
    expect(order).toMatchObject({ status: 'CONFIRMED', money: { goodsMinor: 760000 }, other: { name: 'Fresh Valley Dairy' } });
    expect(await listing(l.id)).toMatchObject({ status: 'SOLD_OUT', heldUnits: 9600 });
    expect((await shop.get(`/sell-more/offers/${o.id}`)).body).toMatchObject({ status: 'ACCEPTED', orderId: order.id, actions: [], other: { name: 'Fresh Valley Dairy' } });
    expect((await sell.get(`/sell-more/orders/${order.id}`)).body.commission.amountMinor).toBe(76000);
  });

  it('T7: 20 buyers want the last pallets and only the stock there is gets sold', async () => {
    const { listing: l } = await publishedListing(t, seller, {}, { pallets: 3 });
    const buyers = await Promise.all(Array.from({ length: 20 }, () => business(t)));
    for (const b of buyers) await approve(t, b, { seller: false });
    const results = await Promise.all(buyers.map((b) => api(t, b.token).post(`/sell-more/market/${l.id}/buy`, buyBody(b, { format: 'PALLET', quantity: 1, expectedGoodsMinor: 44000 }))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    for (const r of results.filter((x) => x.status !== 201)) expect(r.body.code).toMatch(/^SELL_MORE_(INSUFFICIENT_STOCK|NOT_AVAILABLE)$/);
    expect(await listing(l.id)).toMatchObject({ status: 'SOLD_OUT', heldUnits: 1440 });
  });

  it('the same request twice makes one order; another body with the same key is refused', async () => {
    const { listing: l } = await publishedListing(t, seller);
    const key = randomUUID();
    const url = `/sell-more/market/${l.id}/buy`;
    const [a, b] = await Promise.all([shop.post(url, buyBody(buyer), key), shop.post(url, buyBody(buyer), key)]);
    expect([a.status, b.status, a.body.id]).toEqual([201, 201, b.body.id]);
    expect(await t.prisma.sellMoreOrder.count()).toBe(1);
    expect((await shop.post(url, buyBody(buyer, { quantity: 45, expectedGoodsMinor: 54000 }), key).expect(409)).body.code).toBe('SELL_MORE_IDEMPOTENCY_CONFLICT');
  });

  it('T9: accept and withdraw at the same moment: one wins', async () => {
    const { listing: l } = await publishedListing(t, seller);
    const { body: o } = await shop.post(`/sell-more/market/${l.id}/offers`, offerBody(buyer)).expect(201);
    const [a, w] = await Promise.all([sell.post(`/sell-more/offers/${o.id}/accept`, { version: 0, expectedTotalMinor: 700000 }), shop.post(`/sell-more/offers/${o.id}/withdraw`, { version: 0 })]);
    expect([a.status, w.status].filter((s) => s === 200)).toHaveLength(1);
    expect(await t.prisma.sellMoreOrder.count()).toBe(a.status === 200 ? 1 : 0);
    expect((await listing(l.id)).heldUnits).toBe(a.status === 200 ? 9600 : 0);
  });

  it('T10: unanswered requests and offers expire, free the stock and tell both sides', async () => {
    const { listing: l } = await publishedListing(t, seller);
    const { body: order } = await shop.post(`/sell-more/market/${l.id}/buy`, buyBody(buyer)).expect(201);
    const { body: offer } = await shop2.post(`/sell-more/market/${l.id}/offers`, offerBody(other, { format: 'CARTON', quantity: 30, priceMinor: 1050 })).expect(201);
    setNow(t, new Date(NOW.getTime() + 21 * HOUR));
    await runJob(t, 'orders.reminders');
    await runJob(t, 'offers.timers');
    await runJob(t, 'offers.timers');
    expect(await t.prisma.sellMoreNotice.count({ where: { organisationId: seller.org.id, dedupeKey: { contains: 'reminder' } } })).toBe(2);
    setNow(t, new Date(NOW.getTime() + 24 * HOUR));
    // Late answers are refused even before the timer runs.
    expect((await sell.post(`/sell-more/orders/${order.id}/confirm`, { version: 0 }).expect(409)).body.code).toBe('SELL_MORE_EXPIRED');
    expect((await sell.post(`/sell-more/offers/${offer.id}/accept`, { version: 0, expectedTotalMinor: 31500 }).expect(409)).body.code).toBe('SELL_MORE_EXPIRED');
    await runJob(t, 'orders.timers');
    await runJob(t, 'offers.timers');
    expect((await listing(l.id)).heldUnits).toBe(0);
    expect((await shop.get(`/sell-more/orders/${order.id}`)).body.status).toBe('EXPIRED');
    expect((await shop2.get(`/sell-more/offers/${offer.id}`)).body.status).toBe('EXPIRED');
    expect(await t.prisma.sellMoreNotice.count({ where: { type: { in: ['SELL_MORE_ORDER_EXPIRED', 'SELL_MORE_OFFER_EXPIRED'] } } })).toBe(4);
  });

  it('refuses what the buyer did not agree to or may not do', async () => {
    const { listing: l } = await publishedListing(t, seller, { buyerStates: ['VIC', 'NSW'] });
    const url = `/sell-more/market/${l.id}`;
    const code = async (path: string, body: object, who = shop) => (await who.post(`${url}/${path}`, body)).body.code;
    expect(await code('buy', buyBody(buyer, { expectedGoodsMinor: 40000 }))).toBe('SELL_MORE_PRICE_CHANGED');
    expect(await code('buy', buyBody(buyer, { format: 'WHOLE_LOT', quantity: 1, expectedGoodsMinor: 800000, expectedUnits: 480 }))).toBe('SELL_MORE_PRICE_CHANGED');
    expect(await code('buy', buyBody(buyer, { acceptedResaleLimits: [] }))).toBe('SELL_MORE_RESALE_LIMIT_REQUIRED');
    expect(await code('buy', buyBody(buyer, { quantity: 12, expectedGoodsMinor: 14400 }))).toBe('SELL_MORE_INVALID_QUANTITY');
    expect(await code('buy', buyBody(buyer, { note: 'Call me on 0412 345 678' }))).toBe('SELL_MORE_CONTACT_IN_TEXT');
    expect(await code('offers', offerBody(buyer, { priceMinor: 800000 }))).toBe('SELL_MORE_INVALID_PRICE');
    expect(await code('buy', buyBody(other))).toBe('SELL_MORE_NOT_FOUND');
    expect((await sell.post(`${url}/buy`, buyBody(seller))).body.code).toBe('SELL_MORE_OWN_LISTING');
    await shop.post(`${url}/offers`, offerBody(buyer, { format: 'CARTON', quantity: 30, priceMinor: 1050 })).expect(201);
    expect(await code('offers', offerBody(buyer, { format: 'CARTON', quantity: 40, priceMinor: 1000 }))).toBe('SELL_MORE_OFFER_EXISTS');
    await t.prisma.sellMoreProfile.update({ where: { organisationId: buyer.org.id }, data: { termsVersion: 'OLD' } });
    expect(await code('buy', buyBody(buyer))).toBe('SELL_MORE_TERMS_REQUIRED');
  });

  it('ending a listing closes what is open on it; suspending a buyer withdraws theirs', async () => {
    const { listing: l } = await publishedListing(t, seller);
    const { body: order } = await shop.post(`/sell-more/market/${l.id}/buy`, buyBody(buyer)).expect(201);
    const { body: offer } = await shop2.post(`/sell-more/market/${l.id}/offers`, offerBody(other, { format: 'CARTON', quantity: 30, priceMinor: 1050 })).expect(201);
    const admin = await adminToken(t);
    await api(t, admin.token).post(`/admin/sell-more/businesses/${other.org.id}/suspend`, { reason: 'Unpaid invoices' }).expect(200);
    expect(await t.prisma.sellMoreOffer.findUnique({ where: { publicId: offer.id } })).toMatchObject({ status: 'WITHDRAWN' });
    const current = (await sell.get(`/sell-more/listings/${l.id}`)).body;
    await sell.post(`/sell-more/listings/${l.id}/end`, { version: current.version }).expect(200);
    expect((await shop.get(`/sell-more/orders/${order.id}`)).body).toMatchObject({ status: 'DECLINED', closeReason: 'The seller ended the listing.' });
  });

  it('a request from a buyer Saveful has paused can’t be confirmed', async () => {
    const { listing: l } = await publishedListing(t, seller);
    const { body: order } = await shop.post(`/sell-more/market/${l.id}/buy`, buyBody(buyer)).expect(201);
    await t.prisma.organisationVerification.update({ where: { organisationId: buyer.org.id }, data: { sellMoreStatus: 'SUSPENDED' } });
    const res = await sell.post(`/sell-more/orders/${order.id}/confirm`, { version: order.version }).expect(409);
    expect(res.body.code).toBe('SELL_MORE_NOT_AVAILABLE');
    await sell.post(`/sell-more/orders/${order.id}/decline`, { version: order.version }).expect(200);
  });

  it('messages: no contact details, no hidden name, unread counts, and nobody else can read them', async () => {
    const { listing: l, lot, product } = await publishedListing(t, seller);
    const { body: th } = await shop.post(`/sell-more/market/${l.id}/question`, { siteId: buyer.site.id, text: 'Is 2391 cartons at 12.50 possible?' }).expect(201);
    expect(th).toMatchObject({ kind: 'LISTING', other: { hidden: true }, messages: [{ mine: true, senderLabel: 'You' }], actions: ['REPLY'] });
    expect((await sell.get('/sell-more/threads?role=SELLER')).body.rows[0]).toMatchObject({ unread: 1, other: { name: 'Green Leaf Catering' } });
    const reply = (text: string) => sell.post(`/sell-more/threads/${th.id}/messages`, { text });
    expect((await reply('Mail sam@example.com')).body.code).toBe('SELL_MORE_CONTACT_IN_TEXT');
    expect((await reply('This is Fresh Valley Dairy')).body.code).toBe('SELL_MORE_CONTACT_IN_TEXT');
    setNow(t, new Date(new Date(NOW).getTime() + 60_000));
    await reply('Yes, that works.').expect(201);
    const seen = (await shop.get(`/sell-more/threads/${th.id}`)).body;
    expect(seen).toMatchObject({ unread: 1, messages: [{ mine: true }, { mine: false, senderLabel: 'Victorian dairy manufacturer · Head office' }] });
    expectNoSecrets(seen, secretsOf(seller, lot, product));
    await shop.post(`/sell-more/threads/${th.id}/read`).expect(204);
    expect((await shop.get(`/sell-more/threads/${th.id}`)).body.unread).toBe(0);
    await shop2.get(`/sell-more/threads/${th.id}`).expect(404);
  });

  it('500 random steps never promise more than there is', async () => {
    const { listing: l } = await publishedListing(t, seller, {}, { pallets: 4 });
    let seed = 42;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 500; i++) {
      const [who, me] = random(2) ? ([buyer, shop] as const) : ([other, shop2] as const);
      const open = await t.prisma.sellMoreOrder.findMany({ where: { status: { in: ['REQUESTED', 'CONFIRMED', 'DELIVERED'] } } });
      const o = open[random(Math.max(1, open.length))];
      const step = random(5);
      if (!o || step === 0) await me.post(`/sell-more/market/${l.id}/buy`, buyBody(who, { quantity: 25 + 5 * random(4), expectedGoodsMinor: 0 })).then((r) => r.body.details?.goodsMinor && me.post(`/sell-more/market/${l.id}/buy`, buyBody(who, { quantity: r.body.details.goodsMinor / 1200, expectedGoodsMinor: r.body.details.goodsMinor })));
      else if (step === 1) await sell.post(`/sell-more/orders/${o.publicId}/confirm`, { version: o.version });
      else if (step === 2) await sell.post(`/sell-more/orders/${o.publicId}/decline`, { version: o.version });
      else if (step === 3) await sell.post(`/sell-more/orders/${o.publicId}/collected`, { version: o.version });
      else await sell.post(`/sell-more/orders/${o.publicId}/cancel`, { version: o.version, reason: 'Changed plans' });
      if (i % 50 === 0) await expectStockAddsUp(t);
    }
  }, 180_000);
});
