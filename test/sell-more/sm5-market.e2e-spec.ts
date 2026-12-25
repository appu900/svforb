import { SaversTestApp } from '../savers/utils/savers-app';
import { NOW, TestBusiness, adminToken, api, approve, business, createSellMoreApp, expectNoSecrets, publishedListing, resetSellMore, runJob, secretsOf, setNow, yoghurt } from './utils/sell-more-app';

describe('SM5 marketplace', () => {
  let t: SaversTestApp;
  let seller: TestBusiness;
  let buyer: TestBusiness;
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
    buyer = await business(t, { name: 'Green Leaf Catering', address: '80 Bay Street, Port Melbourne VIC 3207', postcode: '3207', lat: -37.8399, lng: 144.9423 });
    await approve(t, buyer, { seller: false, type: 'FOOD_SERVICE' });
    shop = api(t, buyer.token);
  });
  const search = async (query = '') => (await shop.get(`/sell-more/market?siteId=${buyer.site.id}${query}`).expect(200)).body;

  it('M11: the client’s first card', async () => {
    await publishedListing(t, seller);
    const { rows, facets } = await search('&category[]=DAIRY_EGGS&format[]=CARTON&storage[]=CHILLED&distanceKm=100');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      title: 'Greek Yoghurt 1 kg',
      seller: { hidden: true, name: null, description: 'Victorian dairy manufacturer', suburb: 'Dandenong South', state: 'VIC', verified: true },
      price: { amountMinor: 1200, label: 'a carton of 12' },
      available: { label: '20 pallets' },
      foodDateLabel: 'BB 14 Jan',
      savingPercent: 33,
      deliveryLabel: 'Collect or freight',
      canOffer: true,
      canBuyNow: true,
    });
    expect(rows[0].distanceKm).toBeGreaterThan(25);
    expect(facets.categories).toEqual([{ key: 'DAIRY_EGGS', label: 'Dairy & Eggs', count: 1 }]);
  });

  it('M12: the listing and "Your order"', async () => {
    const { listing } = await publishedListing(t, seller);
    const { body } = await shop.get(`/sell-more/market/${listing.id}?siteId=${buyer.site.id}`).expect(200);
    expect(body).toMatchObject({
      pickup: { suburb: 'Dandenong South', times: 'Mon–Fri, 6 am to 2 pm' },
      freightText: 'Collect, or arrange freight (buyer pays)',
      storageText: 'Refrigerated transport needed',
      foodDateLabel: 'BB 14 Jan 2027',
      resaleLimits: ['NOT_FOR_RETAIL'],
      actions: ['BUY_NOW', 'OFFER', 'QUESTION', 'FLAG_SAVING'],
    });
    const quote = (b: object) => shop.post(`/sell-more/market/${listing.id}/quote`, { siteId: buyer.site.id, format: 'CARTON', quantity: 40, ...b }).expect(200);
    expect((await quote({})).body).toMatchObject({ ok: true, goodsMinor: 48000, taxMinor: 4800, messages: ['Meets the minimum of 10 cartons and $250'] });
    expect((await quote({ quantity: 30, offerPriceMinor: 1050 })).body).toMatchObject({ ok: true, goodsMinor: 31500, askingMinor: 36000 });
    expect((await quote({ quantity: 30, offerPriceMinor: 1200 })).body.problems[0].code).toBe('SELL_MORE_INVALID_PRICE');
    expect((await quote({ quantity: 5 })).body).toMatchObject({ ok: false, meetsMinimum: false });
  });

  it('T18: nothing gives a hidden seller away', async () => {
    const { listing, lot, product } = await publishedListing(t, seller);
    const secrets = secretsOf(seller, lot, product);
    const at = `/sell-more/market/${listing.id}`;
    for (const res of [
      await shop.get(`/sell-more/market?siteId=${buyer.site.id}`),
      await shop.get(`${at}?siteId=${buyer.site.id}`),
      await shop.post(`${at}/quote`, { siteId: buyer.site.id, format: 'CARTON', quantity: 1 }),
      await shop.get(`/sell-more/listings/${listing.id}`),
      await shop.get(`/sell-more/lots/${lot.id}`),
    ]) {
      expectNoSecrets(res.body, secrets);
    }
    // Searching for the name must not find it either.
    expect((await search('&q=Fresh%20Valley')).rows).toHaveLength(0);
    expect((await search('&q=yoghurt')).rows).toHaveLength(1);
  });

  it('a hidden seller’s photo must be in our own storage', async () => {
    await expect(publishedListing(t, seller, {}, {}, await yoghurt(t, seller, { imageUrl: 'https://freshvalley.example/yoghurt.jpg' }))).rejects.toThrow();
    await publishedListing(t, seller, { hideSellerName: false }, {}, await yoghurt(t, seller, { imageUrl: 'https://freshvalley.example/yoghurt.jpg' }));
    await publishedListing(t, seller, {}, {}, await yoghurt(t, seller, { imageUrl: 'https://test-bucket.s3.test.amazonaws.com/savers/products/a.jpg' }));
  });

  it('a shown name can be searched', async () => {
    await publishedListing(t, seller, { hideSellerName: false });
    const { rows } = await search('&q=fresh%20valley');
    expect(rows[0].seller).toMatchObject({ hidden: false, name: 'Fresh Valley Dairy' });
  });

  it('own listings, other states, unapproved and paused sellers don’t appear', async () => {
    const { listing } = await publishedListing(t, seller, { buyerStates: ['NSW'] });
    const at = `/sell-more/market/${listing.id}?siteId=`;
    expect((await search()).rows).toHaveLength(0);
    expect((await shop.get(at + buyer.site.id)).body.code).toBe('SELL_MORE_REGION_NOT_ALLOWED');
    const own = api(t, seller.token);
    expect((await own.get(`/sell-more/market?siteId=${seller.site.id}`)).body.rows).toHaveLength(0);
    expect((await own.get(at + seller.site.id)).body.code).toBe('SELL_MORE_OWN_LISTING');
    await t.prisma.sellMoreListing.updateMany({ data: { buyerStates: [] } });
    expect((await search()).rows).toHaveLength(1);
    await t.prisma.organisationVerification.update({ where: { organisationId: seller.org.id }, data: { sellMoreStatus: 'PENDING' } });
    expect((await search()).rows).toHaveLength(0);
    expect((await shop.get(at + buyer.site.id)).body.code).toBe('SELL_MORE_NOT_AVAILABLE');
  });

  it('browsing needs approval', async () => {
    await t.prisma.organisationVerification.update({ where: { organisationId: buyer.org.id }, data: { sellMoreStatus: 'PENDING' } });
    expect((await shop.get(`/sell-more/market?siteId=${buyer.site.id}`).expect(403)).body.code).toBe('SELL_MORE_NOT_APPROVED');
  });

  it('% and _ are ordinary characters; the filters and sorts work', async () => {
    await publishedListing(t, seller);
    const cheap = await yoghurt(t, seller, { name: 'Frozen Peas', sku: 'P1', categoryKey: 'FRUIT_VEG', storage: 'FROZEN', netWeightKg: '10' });
    await publishedListing(t, seller, { deliveryMethods: ['SELLER_DELIVERS'], availableUntil: '2026-12-20' }, { batchNumber: 'P1' }, cheap);
    expect((await search('&q=%25')).rows).toHaveLength(0);
    expect((await search('&q=_')).rows).toHaveLength(0);
    const titles = async (q: string) => (await search(q)).rows.map((r: { title: string }) => r.title);
    expect(await titles('&storage[]=FROZEN')).toEqual(['Frozen Peas']);
    expect(await titles('&delivery[]=BUYER_COLLECTS')).toEqual(['Greek Yoghurt 1 kg']);
    expect(await titles('&sort=PRICE_PER_KG')).toEqual(['Frozen Peas', 'Greek Yoghurt 1 kg']);
    expect(await titles('&sort=ENDING')).toEqual(['Frozen Peas', 'Greek Yoghurt 1 kg']);
    expect(await titles('&distanceKm=1')).toEqual([]);
    const p1 = await titles('&pageSize=1&page=1');
    const p2 = await titles('&pageSize=1&page=2');
    expect([...p1, ...p2].sort()).toEqual(['Frozen Peas', 'Greek Yoghurt 1 kg']);
  });

  it('one flag per business; an admin hides the saving', async () => {
    const { listing } = await publishedListing(t, seller);
    const at = `/sell-more/market/${listing.id}`;
    await shop.post(`${at}/flag-saving`, { note: 'Never $18' }).expect(204);
    await shop.post(`${at}/flag-saving`).expect(204);
    const admin = api(t, (await adminToken(t)).token);
    const { rows } = (await admin.get('/admin/sell-more/saving-flags').expect(200)).body;
    expect(rows).toHaveLength(1);
    await shop.post(`/admin/sell-more/saving-flags/${rows[0].id}/resolve`, { decision: 'HIDE', reason: 'no proof' }).expect(403);
    await admin.post(`/admin/sell-more/saving-flags/${rows[0].id}/resolve`, { decision: 'HIDE', reason: 'no proof' }).expect(200);
    await admin.post(`/admin/sell-more/saving-flags/${rows[0].id}/resolve`, { decision: 'KEEP', reason: 'changed my mind' }).expect(409);
    expect((await shop.get(`${at}?siteId=${buyer.site.id}`)).body.saving).toEqual({ shown: false, percent: null, comparisonType: null, reason: null });
    expect((await api(t, seller.token).get(`/sell-more/listings/${listing.id}`)).body.saving.reason).toBe('HIDDEN_BY_SAVEFUL');
  });

  it('saved searches: up to 20, and one alert a day', async () => {
    const saved = (await shop.post('/sell-more/saved-searches', { name: 'Dairy', filters: { category: ['DAIRY_EGGS'], q: 'yog' }, alert: true }).expect(201)).body;
    expect(saved.filters).toMatchObject({ category: ['DAIRY_EGGS'], q: 'yog' });
    setNow(t, new Date(NOW.getTime() + 3600_000));
    await publishedListing(t, seller);
    await runJob(t, 'market.saved-search-alerts');
    expect(await t.prisma.sellMoreNotice.count({ where: { type: 'SELL_MORE_SAVED_SEARCH' } })).toBe(0);
    setNow(t, new Date(NOW.getTime() + 25 * 3600_000));
    await runJob(t, 'market.saved-search-alerts');
    await runJob(t, 'market.saved-search-alerts');
    expect(await t.prisma.sellMoreNotice.count({ where: { type: 'SELL_MORE_SAVED_SEARCH' } })).toBe(1);
    for (let i = 0; i < 19; i++) await shop.post('/sell-more/saved-searches', { name: `S${i}`, filters: {}, alert: false }).expect(201);
    await shop.post('/sell-more/saved-searches', { name: 'One too many', filters: {}, alert: false }).expect(409);
    await api(t, seller.token).delete(`/sell-more/saved-searches/${saved.id}`).expect(404);
    await shop.delete(`/sell-more/saved-searches/${saved.id}`).expect(204);
  });
});
