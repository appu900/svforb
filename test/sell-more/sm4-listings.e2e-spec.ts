import { ModuleKey } from '@prisma/client';
import { ModuleSwitchService } from '../../src/modules/marketplace-core/modules/module-switch.service';
import { SaversTestApp } from '../savers/utils/savers-app';
import { EXAMPLE_TERMS, NOW, TERMS, TestBusiness, api, approve, business, createSellMoreApp, lotBody, publishedListing, resetSellMore, runJob, setNow, yoghurt } from './utils/sell-more-app';

describe('SM4 listings', () => {
  let t: SaversTestApp;
  let b: TestBusiness;
  let me: ReturnType<typeof api>;

  beforeAll(async () => {
    t = await createSellMoreApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await resetSellMore(t);
    setNow(t, NOW);
    b = await business(t, { name: 'Fresh Valley Dairy' });
    await approve(t, b);
    me = api(t, b.token);
  });

  const draft = async (over: Record<string, unknown> = {}, lot: Record<string, unknown> = {}) => {
    const product = await yoghurt(t, b);
    const l = (await me.post('/sell-more/lots', lotBody(product, b, lot)).expect(201)).body;
    const d = (await me.post('/sell-more/listings', { lotId: l.id, quantity: { format: 'PALLET', amount: 20 } }).expect(201)).body;
    return { lot: l, listing: (await me.patch(`/sell-more/listings/${d.id}`, { version: d.version, ...EXAMPLE_TERMS, ...over }).expect(200)).body };
  };

  it('M04 to M07 give the client’s numbers', async () => {
    const { listing } = await draft();
    expect(listing).toMatchObject({
      status: 'DRAFT',
      total: { units: 9600, cartons: 800, pallets: 20 },
      saving: { shown: true, percent: 33 },
      hiddenDescription: 'Victorian dairy manufacturer',
      actions: ['EDIT', 'DELETE', 'PUBLISH'],
    });
    expect(listing.youKeep[0]).toEqual({ format: 'CARTON', amountMinor: 1080 });
    const { body } = await me.post(`/sell-more/listings/${listing.id}/check`).expect(200);
    expect(body.ok).toBe(true);
    expect(body.checks.map((c: { text: string }) => c.text)).toEqual([
      'Verified business and food business registration',
      '20 pallets = 800 cartons = 9,600 kg; no stock reserved elsewhere',
      'Prices, minimum orders and $250 minimum order value',
      'Best-before date is after the availability period',
      'Freight, storage and buyer region set',
    ]);
    expect(body.commissionText).toBe('10% commission');
    expect(JSON.stringify(body.buyerPreview)).not.toContain('Fresh Valley');
  });

  it('publishing lists the stock once, stores the declaration and is safe to repeat', async () => {
    const { listing, lot } = await draft();
    const body = { version: listing.version, declarationAccepted: true, termsVersion: TERMS };
    const key = 'c1f7a0f4-1111-4222-8333-444455556666';
    const one = await me.post(`/sell-more/listings/${listing.id}/publish`, body, key).expect(200);
    await me.post(`/sell-more/listings/${listing.id}/publish`, body, key).expect(200);
    expect(one.body.status).toBe('LIVE');
    expect((await t.prisma.stockLot.findUniqueOrThrow({ where: { publicId: lot.id } })).listedUnits).toBe(9600);
    expect(await t.prisma.stockAllocation.aggregate({ _sum: { units: true } })).toMatchObject({ _sum: { units: 9600 } });
    expect(await t.prisma.sellMoreDeclaration.count()).toBe(1);
  });

  it('two drafts of one lot: only one can be published', async () => {
    const { listing, lot } = await draft();
    const d2 = (await me.post('/sell-more/listings', { lotId: lot.id, quantity: { format: 'PALLET', amount: 20 } }).expect(201)).body;
    const l2 = (await me.patch(`/sell-more/listings/${d2.id}`, { version: d2.version, ...EXAMPLE_TERMS }).expect(200)).body;
    const res = await Promise.all([listing, l2].map((l) => me.post(`/sell-more/listings/${l.id}/publish`, { version: l.version, declarationAccepted: true, termsVersion: TERMS })));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it.each([
    ['no tick', {}, { declarationAccepted: false }, 'SELL_MORE_DECLARATION_REQUIRED'],
    ['old terms', {}, { termsVersion: 'OLD' }, 'SELL_MORE_TERMS_REQUIRED'],
    ['best-before inside the period', { availableUntil: '2027-01-14' }, {}, 'SELL_MORE_INVALID_DATES'],
    ['no way to buy', { buyersCan: ['QUESTION'] }, {}, 'SELL_MORE_INVALID_PRICE'],
    ['its name in the notes while hidden', { loadingNotes: 'Ask at the Fresh Valley Dairy gate' }, {}, 'SELL_MORE_WRONG_STATUS'],
  ])('refuses %s', async (_l, over, body, code) => {
    const { listing } = await draft(over);
    const res = await me.post(`/sell-more/listings/${listing.id}/publish`, { version: listing.version, declarationAccepted: true, termsVersion: TERMS, ...body });
    expect(res.body.code).toBe(code);
    expect(await t.prisma.stockAllocation.count()).toBe(0);
  });

  it('food not for people stays off (R-SM-LST-16), and a minimum below $250 is refused', async () => {
    const { listing } = await draft();
    expect((await me.patch(`/sell-more/listings/${listing.id}`, { version: listing.version, foodUse: 'NOT_HUMAN' })).body.code).toBe('SELL_MORE_NOT_AVAILABLE');
    expect((await me.patch(`/sell-more/listings/${listing.id}`, { version: listing.version, minimumOrderMinor: 24999 })).body.code).toBe('SELL_MORE_BELOW_MINIMUM');
  });

  it('6 of 20 pallets sold: price needed, others stay, a new price brings the whole lot back', async () => {
    const { listing } = await publishedListing(t, b);
    const row = await t.prisma.sellMoreListing.findUniqueOrThrow({ where: { publicId: listing.id } });
    await t.prisma.sellMoreStockHold.create({ data: { listingId: row.id, units: 2880, committed: true } });
    await t.prisma.sellMoreListing.update({ where: { id: row.id }, data: { heldUnits: 2880 } });
    // Any change recalculates it.
    const edited = (await me.patch(`/sell-more/listings/${listing.id}`, { version: listing.version, loadingNotes: 'Ring the bell' }).expect(200)).body;
    const status = (l: { formats: { format: string; status: string }[] }, f: string) => l.formats.find((x) => x.format === f)?.status;
    expect(edited.statusLabel).toBe('Price needed');
    expect(status(edited, 'WHOLE_LOT')).toBe('PRICE_NEEDED');
    expect(status(edited, 'CARTON')).toBe('ACTIVE');
    expect(await t.prisma.sellMoreNotice.count({ where: { type: 'SELL_MORE_WHOLE_LOT_PRICE_NEEDED' } })).toBe(1);
    // Saving the form with the old price is not a new price.
    const again = (await me.patch(`/sell-more/listings/${listing.id}`, { version: edited.version, formats: EXAMPLE_TERMS.formats }).expect(200)).body;
    expect(status(again, 'WHOLE_LOT')).toBe('PRICE_NEEDED');
    const priced = (await me.post(`/sell-more/listings/${listing.id}/whole-lot-price`, { version: again.version, priceMinor: 600000 }).expect(200)).body;
    expect(status(priced, 'WHOLE_LOT')).toBe('ACTIVE');
    // Lowering the quantity below what is reserved is refused.
    expect((await me.patch(`/sell-more/listings/${listing.id}`, { version: priced.version, quantity: { format: 'PALLET', amount: 5 } })).body.code).toBe('SELL_MORE_INVALID_QUANTITY');
  });

  it('starts and ends by itself, at midnight in the site’s time zone', async () => {
    const { listing } = await publishedListing(t, b, { availableFrom: '2026-12-15', availableUntil: '2026-12-20' });
    expect(listing.status).toBe('SCHEDULED');
    setNow(t, '2026-12-14T13:00:00Z'); // 15 Dec 00:00 AEDT
    await runJob(t, 'listings.timers');
    expect((await me.get(`/sell-more/listings/${listing.id}`)).body.status).toBe('LIVE');
    setNow(t, '2026-12-20T12:59:00Z');
    await runJob(t, 'listings.timers');
    expect((await me.get(`/sell-more/listings/${listing.id}`)).body.status).toBe('LIVE');
    setNow(t, '2026-12-20T13:00:00Z');
    await runJob(t, 'listings.timers');
    const { body } = await me.get('/sell-more/listings?tab=ENDED').expect(200);
    expect(body).toMatchObject({ counts: { live: 0, drafts: 0, ended: 1 }, rows: [{ status: 'ENDED', leftover: { label: '20 pallets' }, actions: ['LEFTOVER', 'RECALL'] }] });
  });

  it('module off pauses, on brings back only what it paused', async () => {
    const { listing: a, product } = await publishedListing(t, b);
    const { listing: c } = await publishedListing(t, b, {}, { batchNumber: 'L2' }, product);
    await me.post(`/sell-more/listings/${c.id}/pause`).expect(200);
    const switches = t.app.get(ModuleSwitchService);
    const actor = { userId: b.user.id, name: 'x', email: 'x', ipAddress: null, userAgent: null };
    const get = async (id: string) => t.prisma.sellMoreListing.findUniqueOrThrow({ where: { publicId: id } });
    await switches.apply(b.org.id, { org: { [ModuleKey.SELL_MORE]: false } }, actor, 'off');
    expect(await get(a.id)).toMatchObject({ status: 'PAUSED', pauseReason: 'MODULE_OFF' });
    expect((await me.post(`/sell-more/listings/${c.id}/resume`)).body.code).toBe('SELL_MORE_MODULE_OFF');
    await switches.apply(b.org.id, { org: { [ModuleKey.SELL_MORE]: true } }, actor, 'on');
    expect((await get(a.id)).status).toBe('LIVE');
    expect(await get(c.id)).toMatchObject({ status: 'PAUSED', pauseReason: 'SELLER' });
  });

  it('another business gets 404', async () => {
    const { listing } = await publishedListing(t, b);
    const other = await business(t);
    await approve(t, other);
    const them = api(t, other.token);
    await them.get(`/sell-more/listings/${listing.id}`).expect(404);
    await them.post(`/sell-more/listings/${listing.id}/end`).expect(404);
  });
});
