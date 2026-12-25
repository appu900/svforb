import { SaversTestApp } from '../savers/utils/savers-app';
import { NOW, TestBusiness, api, approve, business, confirmedOrder, createSellMoreApp, expectStockAddsUp, finishedOrder, publishedListing, resetSellMore, runJob, setNow } from './utils/sell-more-app';

describe('SM7 orders and delivery', () => {
  let t: SaversTestApp;
  let seller: TestBusiness;
  let buyer: TestBusiness;
  let sell: ReturnType<typeof api>;
  let shop: ReturnType<typeof api>;

  beforeAll(async () => {
    t = await createSellMoreApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await resetSellMore(t);
    setNow(t, NOW);
    seller = await business(t, { name: 'Fresh Valley Dairy' });
    await approve(t, seller);
    buyer = await business(t, { name: 'Green Leaf Catering' });
    await approve(t, buyer, { seller: false, type: 'FOOD_SERVICE' });
    [sell, shop] = [seller, buyer].map((b) => api(t, b.token));
  });
  afterEach(() => expectStockAddsUp(t));
  const lot = () => t.prisma.stockLot.findFirstOrThrow();
  const pallets = { format: 'PALLET', quantity: 5, expectedGoodsMinor: 220000 };

  it('T1 (scenario 1): everything accepted → $480, commission $48, food recorded once', async () => {
    const { listing } = await publishedListing(t, seller);
    const o = await finishedOrder(t, seller, buyer, listing.id);
    expect(o).toMatchObject({ status: 'COMPLETED', statusLabel: 'Completed', delivery: { acceptedMinor: 48000, notAcceptedUnits: 0 } });
    const mine = (await sell.get(`/sell-more/orders/${o.id}`)).body;
    expect(mine.commission.amountMinor).toBe(4800);
    expect(mine.steps.map((s: { state: string }) => s.state)).toEqual(['DONE', 'TO_DO', 'DONE', 'DONE', 'DONE']);
    expect(await t.prisma.foodOutcome.findMany({ where: { sourceType: 'SELL_MORE_ORDER' } })).toMatchObject([{ units: 480, pathway: 'SOLD_TO_BUSINESS' }]);
    expect(await lot()).toMatchObject({ listedUnits: 9120, soldUnits: 480, pendingReturnUnits: 0 });
  });

  it('T3 (scenario 3): 12 of 200 cartons damaged → $2,068, commission $206.80, then the returns', async () => {
    const { listing } = await publishedListing(t, seller);
    const order = await confirmedOrder(t, seller, buyer, listing.id, pallets);
    const collected = (await sell.post(`/sell-more/orders/${order.id}/collected`, { version: order.version }).expect(200)).body;
    const seen = (await shop.get(`/sell-more/orders/${order.id}`)).body;
    expect(seen.receive).toEqual({ format: 'CARTON', orderedQuantity: 200, pricePerFormatMinor: 1100 });
    expect((await shop.post(`/sell-more/orders/${order.id}/receive/preview`, { format: 'CARTON', acceptedQuantity: 188 }).expect(200)).body).toMatchObject({ acceptedMinor: 206800, text: '188 × $11.00 = $2,068.00' });
    const body = { version: collected.version, format: 'CARTON', acceptedQuantity: 188 };
    expect((await shop.post(`/sell-more/orders/${order.id}/receive`, body).expect(400)).body.code).toBe('SELL_MORE_REASON_REQUIRED');
    const { body: done } = await shop.post(`/sell-more/orders/${order.id}/receive`, { ...body, reason: 'DAMAGED', details: 'Crushed in transit' }).expect(200);
    expect(done).toMatchObject({ status: 'COMPLETED', statusLabel: 'Part delivery', delivery: { acceptedMinor: 206800, notAcceptedUnits: 144, reason: 'DAMAGED' } });
    const mine = (await sell.get(`/sell-more/orders/${order.id}`)).body;
    expect(mine.commission.amountMinor).toBe(20680);
    expect(mine.actions).toContain('RETURNS');
    expect((await sell.post(`/sell-more/orders/${order.id}/returns`, { version: mine.version, returnedUnits: 100, notReturned: [] }).expect(400)).body.code).toBe('SELL_MORE_INVALID_QUANTITY');
    await sell.post(`/sell-more/orders/${order.id}/returns`, { version: mine.version, returnedUnits: 120, notReturned: [{ units: 24, reason: 'COMPOST' }] }).expect(200);
    expect(await lot()).toMatchObject({ soldUnits: 2256, movedOutUnits: 24, pendingReturnUnits: 0, listedUnits: 7200 });
    expect(await t.prisma.foodOutcome.aggregate({ _sum: { units: true } })).toEqual({ _sum: { units: 2280 } });
  });

  it('T4 (scenario 4), T11: reminders on business days 1, 3 and 5, then confirmed at the start of 19 Dec', async () => {
    const { listing } = await publishedListing(t, seller);
    setNow(t, '2026-12-12T02:00:00Z');
    await t.prisma.sellMoreListing.updateMany({ data: { startsAt: new Date('2026-12-11T13:00:00Z') } });
    const order = await confirmedOrder(t, seller, buyer, listing.id);
    const o = (await sell.post(`/sell-more/orders/${order.id}/collected`, { version: order.version }).expect(200)).body;
    expect(o.autoConfirmsAt).toBe('2026-12-18T13:00:00.000Z');
    for (const day of ['13', '14', '14', '15', '16', '17', '18']) {
      setNow(t, `2026-12-${day}T00:00:00Z`);
      await runJob(t, 'orders.reminders');
    }
    expect(await t.prisma.sellMoreNotice.count({ where: { type: 'SELL_MORE_CONFIRM_REMINDER' } })).toBe(3);
    setNow(t, '2026-12-18T12:59:00Z');
    await runJob(t, 'orders.timers');
    expect((await shop.get(`/sell-more/orders/${o.id}`)).body.status).toBe('DELIVERED');
    setNow(t, '2026-12-18T13:00:00Z');
    await Promise.all([runJob(t, 'orders.timers'), runJob(t, 'orders.timers')]);
    expect((await shop.get(`/sell-more/orders/${o.id}`)).body).toMatchObject({ status: 'COMPLETED', delivery: { automatic: true, acceptedMinor: 48000 } });
    expect(await t.prisma.foodOutcome.count()).toBe(1);
  });

  it('T12: the buyer confirms before the seller marks the delivery; a rejection costs nothing', async () => {
    const { listing } = await publishedListing(t, seller);
    const early = await confirmedOrder(t, seller, buyer, listing.id);
    const { body: done } = await shop.post(`/sell-more/orders/${early.id}/receive`, { version: early.version, format: 'CARTON', acceptedQuantity: 40 }).expect(200);
    expect(done.status).toBe('COMPLETED');
    const second = await confirmedOrder(t, seller, buyer, listing.id);
    const at = (await sell.post(`/sell-more/orders/${second.id}/collected`, { version: second.version }).expect(200)).body;
    const { body: refused } = await shop.post(`/sell-more/orders/${second.id}/reject`, { version: at.version, reason: 'QUALITY' }).expect(200);
    expect(refused).toMatchObject({ status: 'REJECTED', delivery: { acceptedMinor: 0, notAcceptedUnits: 480 } });
    expect((await sell.get(`/sell-more/orders/${second.id}`)).body.commission).toMatchObject({ amountMinor: 0, state: 'NONE' });
  });

  it('freight: dispatched, then delivered; cancelling only before dispatch and only with a reason', async () => {
    const { listing } = await publishedListing(t, seller);
    const freight = { deliveryMethod: 'THIRD_PARTY_FREIGHT' };
    const a = await confirmedOrder(t, seller, buyer, listing.id, freight);
    expect(a.actions).toEqual(['DISPATCHED', 'INVOICE', 'CANCEL', 'MESSAGE', 'RECALL']);
    const sent = (await sell.post(`/sell-more/orders/${a.id}/dispatched`, { version: a.version, carrier: 'Cool Freight', tracking: 'CF-1' }).expect(200)).body;
    expect((await shop.post(`/sell-more/orders/${a.id}/cancel`, { version: sent.version, reason: 'Too late' }).expect(409)).body.code).toBe('SELL_MORE_WRONG_STATUS');
    await sell.post(`/sell-more/orders/${a.id}/delivered`, { version: sent.version }).expect(200);
    const b = await confirmedOrder(t, seller, buyer, listing.id, freight);
    expect((await shop.post(`/sell-more/orders/${b.id}/cancel`, { version: b.version }).expect(400)).body.code).toBe('SELL_MORE_REASON_REQUIRED');
    const { body } = await shop.post(`/sell-more/orders/${b.id}/cancel`, { version: b.version, reason: 'Event was cancelled' }).expect(200);
    expect(body).toMatchObject({ status: 'CANCELLED', closedBy: 'BUYER' });
    expect((await t.prisma.sellMoreListing.findFirstOrThrow()).heldUnits).toBe(480);
  });

  it('the invoice is attached once and only the two sides can open it', async () => {
    const { listing } = await publishedListing(t, seller);
    const o = await confirmedOrder(t, seller, buyer, listing.id);
    const doc = await t.prisma.sellMoreDocument.create({ data: { organisationId: seller.org.id, purpose: 'INVOICE', kind: 'INVOICE', status: 'READY', filename: 'INV-2207.pdf', contentType: 'application/pdf', sizeBytes: 1000, key: 'sell-more/files/a.pdf', uploadedByUserId: seller.user.id } });
    const { body } = await sell.put(`/sell-more/orders/${o.id}/invoice`, { version: o.version, number: 'INV-2207', terms: '14-day terms', documentId: doc.publicId }).expect(200);
    expect(body).toMatchObject({ status: 'INVOICED', invoice: { number: 'INV-2207', documentId: doc.publicId } });
    await shop.get(`/sell-more/documents/${doc.publicId}/link`).expect(200);
    const stranger = await business(t);
    await approve(t, stranger, { seller: false });
    await api(t, stranger.token).get(`/sell-more/documents/${doc.publicId}/link`).expect(404);
    await api(t, stranger.token).get(`/sell-more/orders/${o.id}`).expect(404);
  });

  it('an old screen gets a version conflict, and each side only has its own actions', async () => {
    const { listing } = await publishedListing(t, seller);
    const o = await confirmedOrder(t, seller, buyer, listing.id);
    expect((await sell.post(`/sell-more/orders/${o.id}/collected`, { version: 0 }).expect(409)).body.code).toBe('SELL_MORE_VERSION_CONFLICT');
    await shop.post(`/sell-more/orders/${o.id}/collected`, { version: o.version }).expect(404);
    await sell.post(`/sell-more/orders/${o.id}/receive`, { version: o.version, format: 'CARTON', acceptedQuantity: 40 }).expect(404);
    expect((await sell.get('/sell-more/orders?role=SELLER')).body).toMatchObject({ counts: { active: 1, completed: 0 }, rows: [{ id: o.id }] });
  });

  it('orders can be narrowed to one listing, and only the seller gets the product id', async () => {
    const { listing } = await publishedListing(t, seller);
    const o = await confirmedOrder(t, seller, buyer, listing.id);
    const mine = (await sell.get(`/sell-more/orders?role=SELLER&listingId=${listing.id}`).expect(200)).body;
    expect(mine).toMatchObject({ counts: { active: 1, completed: 0 }, rows: [{ id: o.id }] });
    expect(mine.rows[0].productId).toEqual(expect.any(String));
    expect((await sell.get('/sell-more/orders?role=SELLER&listingId=another').expect(200)).body).toMatchObject({ counts: { active: 0, completed: 0 }, rows: [] });
    expect((await shop.get(`/sell-more/orders/${o.id}`).expect(200)).body.productId).toBeNull();
  });

  it('scenario 6: 16 of 20 pallets sold → the whole-lot price is withdrawn', async () => {
    const { listing } = await publishedListing(t, seller);
    await finishedOrder(t, seller, buyer, listing.id, { format: 'PALLET', quantity: 16, expectedGoodsMinor: 704000 });
    expect((await sell.get(`/sell-more/listings/${listing.id}`)).body.formats.find((f: { format: string }) => f.format === 'WHOLE_LOT').status).toBe('PRICE_NEEDED');
  });
});
