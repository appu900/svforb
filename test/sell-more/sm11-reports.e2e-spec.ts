import { OrgRole, SiteRole } from '@prisma/client';
import { parseCsv } from '../../src/modules/savers/insights/csv';
import { createSite, createUser } from '../utils/db';
import { SaversTestApp } from '../savers/utils/savers-app';
import { NOW, TestBusiness, adminToken, api, approve, business, buyBody, confirmedOrder, createSellMoreApp, finishedOrder, offerBody, publishedListing, resetSellMore, runJob, setNow, tokenFor, yoghurt } from './utils/sell-more-app';

const DECEMBER = 'from=2026-12-01&to=2026-12-31';
const cents = (v: string) => Math.round(Number(v || 0) * 100);

describe('SM11 reports and admin', () => {
  let t: SaversTestApp;
  let seller: TestBusiness;
  let buyer: TestBusiness;
  let cafe: TestBusiness;
  let sell: ReturnType<typeof api>;
  let shop: ReturnType<typeof api>;
  let admin: ReturnType<typeof api>;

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
    cafe = await business(t, { name: '=Bayside "Cafés", Pty' });
    await approve(t, cafe, { seller: false, type: 'FOOD_SERVICE' });
    [sell, shop] = [seller, buyer].map((b) => api(t, b.token));
    admin = api(t, (await adminToken(t)).token);
  });

  /** 40 + 40 cartons for one buyer, 30 of 40 accepted by another: 110 × $12 = $1,320, commission $132, 1,320 kg. */
  async function trade() {
    const { listing, product } = await publishedListing(t, seller);
    await finishedOrder(t, seller, buyer, listing.id);
    setNow(t, '2026-12-15T03:00:00Z');
    await finishedOrder(t, seller, buyer, listing.id);
    await finishedOrder(t, seller, cafe, listing.id, {}, 30);
    return { listing, product };
  }

  it('R-SM-RPT-07: the same figures in M01, D08, D11, M14 and every CSV', async () => {
    const { listing } = await trade();
    await confirmedOrder(t, seller, buyer, listing.id);
    const want = { sales: 132_000, commission: 13_200, kg: 1320 };

    const home = (await sell.get('/sell-more/home').expect(200)).body;
    expect(home.month).toEqual({ label: 'Dec 2026', salesMinor: want.sales, foodSoldKg: want.kg, commissionMinor: want.commission, monthlyFeeMinor: 0, feeState: 'NOT_STARTED', topUpMinor: 0, currency: 'AUD' });
    expect(home).toMatchObject({ organisationName: 'Fresh Valley Dairy', counts: { products: 1, listingsLive: 1, offersOpen: 0, ordersInProgress: 1 }, actions: ['LIST_STOCK'] });

    const d08 = (await sell.get(`/sell-more/reports/overview?${DECEMBER}`).expect(200)).body;
    expect(d08).toMatchObject({
      salesMinor: want.sales,
      salesChangeMinor: want.sales,
      youKeepMinor: want.sales - want.commission,
      commissionLabel: '10%',
      ordersCompleted: 3,
      partDeliveries: 1,
      foodSoldKg: want.kg,
      unknownWeightUnits: 0,
      buyers: 2,
      repeatBuyers: 1,
      // 110 of 800 cartons
      sellThroughPercent: 14,
    });
    expect(d08.weeks).toEqual([
      { from: '2026-11-30', salesMinor: 0 },
      { from: '2026-12-07', salesMinor: 48_000 },
      { from: '2026-12-14', salesMinor: 84_000 },
      { from: '2026-12-21', salesMinor: 0 },
      { from: '2026-12-28', salesMinor: 0 },
    ]);
    expect(d08.outcomes.map((o: { key: string; kg: number }) => [o.key, o.kg])).toEqual([['BUSINESSES', want.kg], ['SAVERS', 0], ['CONNECT', 0], ['RECORDED', 0]]);
    expect(d08.recentOrders).toHaveLength(4);
    expect(d08.fees.commissionMinor).toBe(want.commission);

    const d11 = (await admin.get(`/admin/sell-more/overview?${DECEMBER}&market=AU`).expect(200)).body;
    expect(d11).toMatchObject({ salesMinor: want.sales, changePercent: null, commissionMinor: want.commission, feesMinor: 0, revenueMinor: want.commission, completedOrders: 3, partDeliveries: 1, foodSoldKg: want.kg, sellers: 1, payingSellers: 0, buyers: 2, repeatBuyers: 1, weeks: d08.weeks });
    expect(d11.categories).toEqual([{ key: 'DAIRY_EGGS', label: 'Dairy & Eggs', salesMinor: want.sales, percent: 100 }]);
    expect(d11.topSellers).toMatchObject([{ name: 'Fresh Valley Dairy', salesMinor: want.sales, orders: 3, foodSoldKg: want.kg, commissionMinor: want.commission, monthlyFeeLabel: 'Not started' }]);

    const csv = async (path: string, who = sell) => {
      const res = await who.get(path).expect(200);
      expect(res.headers['content-type']).toContain('text/csv');
      return parseCsv(res.text);
    };
    const orders = await csv(`/sell-more/reports/orders.csv?${DECEMBER}`);
    const done = orders.filter((r) => r.Completed);
    expect(orders).toHaveLength(4);
    expect(done.reduce((n, r) => n + cents(r.Goods), 0)).toBe(want.sales);
    expect(done.reduce((n, r) => n + cents(r.Commission), 0)).toBe(want.commission);
    expect(done.reduce((n, r) => n + Number(r['Weight (kg)']), 0)).toBe(want.kg);
    // A name that a spreadsheet would run as a formula.
    expect(done.map((r) => r.Buyer)).toContain(`'=Bayside "Cafés", Pty`);
    const buyers = await csv(`/sell-more/reports/buyers.csv?${DECEMBER}`);
    expect(buyers.reduce((n, r) => n + cents(r.Sales), 0)).toBe(want.sales);
    expect((await csv(`/sell-more/reports/listings.csv?${DECEMBER}`)).reduce((n, r) => n + cents(r.Sales), 0)).toBe(want.sales);
    expect((await csv(`/sell-more/reports/food.csv?${DECEMBER}`)).reduce((n, r) => n + Number(r['Weight (kg)']), 0)).toBe(want.kg);
    expect(cents((await csv(`/admin/sell-more/overview.csv?${DECEMBER}`, admin)).find((r) => r.Name === 'Marketplace sales')?.Value ?? '')).toBe(want.sales);
    expect((await csv(`/admin/sell-more/top-sellers.csv?${DECEMBER}`, admin)).map((r) => cents(r.Sales))).toEqual([want.sales]);

    // M14: 80 cartons at $12 that cost $18 elsewhere.
    const mine = (await shop.get('/sell-more/orders?role=BUYER&tab=COMPLETED').expect(200)).body;
    expect(mine.month).toEqual({ label: 'Dec 2026', spentMinor: 96_000, foodBoughtKg: 960, savedMinor: 48_000, currency: 'AUD' });
    expect((await sell.get('/sell-more/orders?role=SELLER').expect(200)).body.month).toBeUndefined();
  });

  it('filters: site, category, buyer and period; an empty period gives zeros', async () => {
    await trade();
    const sales = async (q: string) => (await sell.get(`/sell-more/reports/overview?${q}`).expect(200)).body.salesMinor;
    expect(await sales(`${DECEMBER}&siteId=${seller.site.id}`)).toBe(132_000);
    expect(await sales(`${DECEMBER}&category=DAIRY_EGGS`)).toBe(132_000);
    expect(await sales(`${DECEMBER}&category=BAKERY`)).toBe(0);
    expect(await sales(`${DECEMBER}&category=NOT_HUMAN`)).toBe(0);
    expect(await sales(`${DECEMBER}&buyer=${cafe.org.id}`)).toBe(36_000);
    // 13 Dec, 2 pm in Melbourne.
    expect(await sales('from=2026-12-13&to=2026-12-13')).toBe(48_000);
    const empty = (await sell.get('/sell-more/reports/overview?from=2026-10-01&to=2026-10-31').expect(200)).body;
    expect(empty).toMatchObject({ salesMinor: 0, youKeepMinor: 0, ordersCompleted: 0, foodSoldKg: 0, sellThroughPercent: null, buyers: 0, repeatBuyers: 0, recentOrders: [] });
    expect(empty.weeks.every((w: { salesMinor: number }) => w.salesMinor === 0)).toBe(true);
    await sell.get('/sell-more/reports/overview?from=2026-12-10&to=2026-12-01').expect(400);
    for (const path of ['listings', 'orders', 'buyers', 'food']) {
      const list = (await sell.get(`/sell-more/reports/${path}?${DECEMBER}&page=1&pageSize=1`).expect(200)).body;
      expect([path, list.rows.length, list.pagination.pageSize]).toEqual([path, 1, 1]);
    }
    // Groups are for enterprises.
    await sell.get(`/sell-more/reports/overview?${DECEMBER}&groupId=1`).expect(404);
  });

  it('stock listed again counts once in sell-through', async () => {
    const { listing } = await publishedListing(t, seller, {}, { pallets: 2 });
    await finishedOrder(t, seller, buyer, listing.id);
    await sell.post(`/sell-more/listings/${listing.id}/end`).expect(200);
    const again = (await sell.post(`/sell-more/listings/${listing.id}/leftover/sell-again`, { quantity: { format: 'CARTON', amount: 40 } })).body;
    const l = await t.prisma.sellMoreListing.findUniqueOrThrow({ where: { publicId: listing.id } });
    // Published and sold out, as the seller would.
    await t.prisma.sellMoreListing.update({ where: { publicId: again.id }, data: { status: 'SOLD_OUT', publishedAt: NOW, soldUnits: 480 } });
    expect((await t.prisma.sellMoreListing.findUniqueOrThrow({ where: { publicId: again.id } })).rootListingId).toBe(l.id);
    setNow(t, new Date(new Date(NOW).getTime() + 60_000)); // published before “now”
    expect((await sell.get(`/sell-more/reports/overview?${DECEMBER}`)).body.sellThroughPercent).toBe(100);
  });

  it('R-SM-PER-02: staff see no reports, a site admin only their site, other businesses nothing', async () => {
    await trade();
    const other = await createSite(t.prisma, seller.org.id, { name: 'Second site', marketCode: 'AU', timezone: 'Australia/Melbourne', state: 'VIC' });
    const person = async (siteId: number, siteRole: SiteRole) => {
      const user = await createUser(t.prisma);
      await t.prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: seller.org.id, orgRole: OrgRole.ORG_MEMBER, canSell: true } });
      await t.prisma.siteAccess.create({ data: { userId: user.id, siteId, siteRole, organisationId: seller.org.id, grantedBy: seller.user.id } });
      return api(t, tokenFor(t, user, seller.org, seller.site));
    };
    const staff = await person(seller.site.id, SiteRole.STAFF);
    for (const path of ['overview', 'orders', 'orders.csv', 'buyers', 'food', 'listings']) await staff.get(`/sell-more/reports/${path}`).expect(403);
    expect((await staff.get('/sell-more/home').expect(200)).body.month).toBeNull();
    const siteAdmin = await person(other.id, SiteRole.SITE_ADMIN);
    expect((await siteAdmin.get(`/sell-more/reports/overview?${DECEMBER}`).expect(200)).body).toMatchObject({ salesMinor: 0, fees: null });
    await siteAdmin.get(`/sell-more/reports/overview?siteId=${seller.site.id}`).expect(404);
    expect((await shop.get(`/sell-more/reports/overview?${DECEMBER}`).expect(200)).body.salesMinor).toBe(0);
    await sell.get(`/sell-more/reports/overview?siteId=${buyer.site.id}`).expect(404);
    for (const path of ['overview', 'overview.csv', 'top-sellers.csv', 'listings', 'orders']) await sell.get(`/admin/sell-more/${path}`).expect(403);
  });

  it('M01: what needs attention, most urgent first, and nothing hidden leaks to a buyer', async () => {
    const { listing } = await publishedListing(t, seller);
    const offer = (await shop.post(`/sell-more/market/${listing.id}/offers`, offerBody(buyer)).expect(201)).body;
    const fixed = await publishedListing(t, seller, {}, { batchNumber: 'L2402' }, await yoghurt(t, seller, { name: 'Thickened Cream 600 ml', sku: 'FVD-C600' }));
    const order = (await shop.post(`/sell-more/market/${fixed.listing.id}/buy`, buyBody(buyer)).expect(201)).body;
    const rows = (await sell.get('/sell-more/home').expect(200)).body.attention;
    expect(rows).toMatchObject([
      { type: 'OFFERS', role: 'SELLER', count: 1, title: '1 offer to answer', detail: 'Green Leaf Catering offer expires in 24 hours', target: { id: offer.id } },
      { type: 'ORDERS_TO_CONFIRM', count: 1, title: '1 order to confirm', detail: 'Green Leaf Catering, 40 cartons. 24 hours left', target: { id: order.id } },
    ]);
    await sell.post(`/sell-more/offers/${offer.id}/counter`, { version: offer.version, priceMinor: 760_000 }).expect(200);
    const home = (await shop.get('/sell-more/home').expect(200)).body;
    expect(home.attention).toMatchObject([{ type: 'OFFERS', role: 'BUYER', title: '1 counter-offer to answer' }]);
    expect(JSON.stringify(home)).not.toContain('Fresh Valley');
    expect(home).toMatchObject({ counts: { purchasesActive: 2, listingsLive: 0 }, month: null, actions: [] });
  });

  it('admin: revenue after credits and waivers, checks, order detail', async () => {
    const { listing } = await trade();
    await runJob(t, 'fees.collect');
    const [first, second] = (await admin.get('/admin/sell-more/charges').expect(200)).body.rows;
    await admin.post(`/admin/sell-more/charges/${first.id}/credit`, { reason: 'Goodwill', amountMinor: 1000 }).expect(200);
    await t.prisma.sellMoreCharge.update({ where: { publicId: second.id }, data: { status: 'WAIVED' } });
    const o = (await admin.get(`/admin/sell-more/overview?${DECEMBER}`).expect(200)).body;
    expect(o.revenueMinor).toBe(13_200 - 1000 - second.amountMinor);
    expect(o.checks).toEqual([
      { key: 'AWAITING_APPROVAL', count: 0 },
      // 10 cartons were refused and nobody has said what came back.
      { key: 'DISPUTES', count: 1 },
      { key: 'RECALLS', count: 0 },
      { key: 'SAVINGS_HIDDEN', count: 0 },
      { key: 'FAILED_CHARGES', count: 0 },
      { key: 'STUCK_ORDERS', count: 0 },
    ]);
    const [disputed] = (await admin.get('/admin/sell-more/orders?check=DISPUTES').expect(200)).body.rows;
    const detail = (await admin.get(`/admin/sell-more/orders/${disputed.id}`).expect(200)).body;
    expect(detail).toMatchObject({ sellerName: 'Fresh Valley Dairy', buyerName: cafe.org.name, delivery: { reason: 'DAMAGED' }, actions: [] });
    expect(detail.timeline.map((e: { title: string }) => e.title)).toEqual(expect.arrayContaining(['Order placed', 'Seller confirmed', 'Delivery confirmed']));
    expect(detail.charges.map((c: { kind: string }) => c.kind)).toEqual(detail.id === first.orderId ? ['COMMISSION', 'CREDIT'] : ['COMMISSION']);

    await confirmedOrder(t, seller, buyer, listing.id);
    setNow(t, '2027-01-05T00:00:00Z');
    expect((await admin.get('/admin/sell-more/orders?check=STUCK_ORDERS').expect(200)).body.rows).toHaveLength(1);
  });

  it('admin removes a listing: needs a reason, closes requests, frees stock, tells the seller', async () => {
    const { listing } = await publishedListing(t, seller);
    const order = (await shop.post(`/sell-more/market/${listing.id}/buy`, buyBody(buyer)).expect(201)).body;
    await admin.post(`/admin/sell-more/listings/${listing.id}/remove`, { reason: ' ' }).expect(400);
    const removed = (await admin.post(`/admin/sell-more/listings/${listing.id}/remove`, { reason: 'Wrong product photo' }).expect(200)).body;
    expect(removed).toMatchObject({ status: 'REMOVED', actions: [] });
    await admin.post(`/admin/sell-more/listings/${listing.id}/remove`, { reason: 'Again' }).expect(409);
    expect((await shop.get(`/sell-more/orders/${order.id}`)).body.status).toBe('DECLINED');
    expect((await shop.get(`/sell-more/market/${listing.id}?siteId=${buyer.site.id}`).expect(409)).body.code).toBe('SELL_MORE_NOT_AVAILABLE');
    expect((await t.prisma.sellMoreListing.findUniqueOrThrow({ where: { publicId: listing.id } })).heldUnits).toBe(0);
    expect(await t.prisma.sellMoreNotice.count({ where: { type: 'SELL_MORE_LISTING_ENDED', organisationId: seller.org.id } })).toBe(1);
    expect((await admin.get('/admin/sell-more/listings?q=yoghurt').expect(200)).body.rows).toHaveLength(1);
  });
});
