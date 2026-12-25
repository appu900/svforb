import { Pathway, Product } from '@prisma/client';
import { StockService } from '../../src/modules/savers/stock/stock.service';
import { SaversTestApp } from '../savers/utils/savers-app';
import { TestBusiness, api, approve, business, createSellMoreApp, lotBody, resetSellMore, yoghurt } from './utils/sell-more-app';

const PDF = Buffer.from('%PDF-1.7 rest of the file');

describe('SM3 inventory', () => {
  let t: SaversTestApp;
  let b: TestBusiness;
  let me: ReturnType<typeof api>;
  let product: Product;

  beforeAll(async () => {
    t = await createSellMoreApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await resetSellMore(t);
    b = await business(t, { name: 'Fresh Valley Dairy' });
    await approve(t, b);
    me = api(t, b.token);
    product = await yoghurt(t, b);
  });

  it('M03: 20 pallets = 800 cartons = 9,600 products = 9,600 kg', async () => {
    const { body } = await me.post('/sell-more/lots', lotBody(product, b)).expect(201);
    expect(body).toMatchObject({ batchNumber: 'L2391', total: { units: 9600, cartons: 800, pallets: 20, label: '20 pallets' }, available: { units: 9600 }, netWeightKg: 9600, openListingId: null, actions: ['EDIT', 'DELETE', 'CREATE_LISTING'] });
    const inv = await me.get(`/sell-more/inventory?siteId=${b.site.id}&q=l%202391`).expect(200);
    expect(inv.body).toMatchObject({ rows: [{ packagingLabel: '12 per carton · 40 cartons per pallet', lotCount: 1, stock: { label: '20 pallets' } }], totals: { products: 1, lots: 1 } });
  });

  it('later product edits never change a lot (R-SM-INV-01)', async () => {
    const { body } = await me.post('/sell-more/lots', lotBody(product, b)).expect(201);
    await t.prisma.product.update({ where: { id: product.id }, data: { itemsPerCarton: 6 } });
    expect((await me.get(`/sell-more/lots/${body.id}`).expect(200)).body.total.cartons).toBe(800);
  });

  it('R-SM-INV-05 "l 2391" is the same batch as "L2391"', async () => {
    await me.post('/sell-more/lots', lotBody(product, b)).expect(201);
    expect((await me.post('/sell-more/lots', lotBody(product, b, { batchNumber: 'l 2391' })).expect(409)).body.code).toBe('SELL_MORE_DUPLICATE_BATCH');
  });

  it.each([
    ['no date and no note', { foodDateType: 'NOT_APPLICABLE', foodDate: undefined }, 'SELL_MORE_INVALID_DATES'],
    ['a past date', { foodDate: '2026-12-01' }, 'SELL_MORE_INVALID_DATES'],
    ['no quantity', { pallets: 0 }, 'SELL_MORE_INVALID_QUANTITY'],
    ['a phone number in the note', { conditionNote: 'Call 0412 345 678' }, 'SELL_MORE_CONTACT_IN_TEXT'],
  ])('refuses %s', async (_l, over, code) => {
    expect((await me.post('/sell-more/lots', lotBody(product, b, over)).expect(400)).body.code).toBe(code);
  });

  it('two edits at once: one wins, one gets a version conflict', async () => {
    const { body } = await me.post('/sell-more/lots', lotBody(product, b)).expect(201);
    const res = await Promise.all([me.patch(`/sell-more/lots/${body.id}`, { version: 0, pallets: 10 }), me.patch(`/sell-more/lots/${body.id}`, { version: 0, pallets: 12 })]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('a lot can’t go below what is listed, and its details are fixed once listed', async () => {
    const { body } = await me.post('/sell-more/lots', lotBody(product, b)).expect(201);
    await t.prisma.stockLot.update({ where: { publicId: body.id }, data: { listedUnits: 4800 } });
    expect((await me.patch(`/sell-more/lots/${body.id}`, { version: 0, pallets: 9 }).expect(409)).body.code).toBe('SELL_MORE_LOT_IN_USE');
    expect((await me.patch(`/sell-more/lots/${body.id}`, { version: 0, batchNumber: 'L9' }).expect(409)).body.code).toBe('SELL_MORE_LOT_IN_USE');
    await me.patch(`/sell-more/lots/${body.id}`, { version: 0, pallets: 10, locationNote: 'Bay 7' }).expect(200);
    await me.delete(`/sell-more/lots/${body.id}`).expect(409);
  });

  it('another business gets 404 for everything', async () => {
    const { body } = await me.post('/sell-more/lots', lotBody(product, b)).expect(201);
    const other = await business(t);
    await approve(t, other);
    const them = api(t, other.token);
    await them.get(`/sell-more/lots/${body.id}`).expect(404);
    await them.patch(`/sell-more/lots/${body.id}`, { version: 0, pallets: 1 }).expect(404);
    await them.delete(`/sell-more/lots/${body.id}`).expect(404);
    await them.get(`/sell-more/lots?siteId=${b.site.id}`).expect(404);
    await them.post('/sell-more/lots', lotBody(product, other)).expect(404);
  });

  describe('T19 stock shared with Savers (R-SM-INV-07)', () => {
    it('a lot never creates a stock balance, so Savers allocations stay unlimited', async () => {
      await me.post('/sell-more/lots', lotBody(product, b, { pallets: 0, units: 30 })).expect(201);
      expect(await t.prisma.stockBalance.count()).toBe(0);
      const stock = t.app.get(StockService);
      await stock.allocate({ productId: product.id, siteId: b.site.id, pathway: Pathway.SAVERS, units: 6, source: { type: 'SAVERS_LISTING', id: 'x' } });
      await stock.allocate({ productId: product.id, siteId: b.site.id, pathway: Pathway.SELL_MORE, units: 24, source: { type: 'SELL_MORE_LISTING', id: 'y' } });
      // B04C: 36 on hand, 6 on Savers, 24 on Sell More, 0 offered, 6 not listed.
      expect(await stock.summary(product.id, b.site.id)).toMatchObject({ onHandUnits: 36, listedSavers: 6, listedSellMore: 24, offeredConnect: 0, notListed: 6 });
    });

    it('a tracked balance goes up and down with the lot', async () => {
      const stock = t.app.get(StockService);
      await stock.setOnHand(product.id, b.site.id, 10, { type: 'TEST', id: '1' });
      const { body } = await me.post('/sell-more/lots', lotBody(product, b, { pallets: 1 })).expect(201);
      expect((await stock.summary(product.id, b.site.id)).onHandUnits).toBe(490);
      await me.delete(`/sell-more/lots/${body.id}`).expect(204);
      expect((await stock.summary(product.id, b.site.id)).onHandUnits).toBe(10);
    });
  });

  describe('private documents (R-SM-INV-09)', () => {
    const upload = async (file: Buffer, contentType = 'application/pdf') => {
      const { body } = await me.post('/sell-more/documents', { purpose: 'LOT', kind: 'SPEC_SHEET', contentType, sizeBytes: file.length }).expect(201);
      t.s3.objects.set(new URL(body.uploadUrl).pathname.slice(1), file);
      return body.documentId as string;
    };

    it('a real PDF is attached and only its owner can open it', async () => {
      const id = await upload(PDF);
      expect((await me.post(`/sell-more/documents/${id}/complete`).expect(200)).body).toEqual({ id, kind: 'SPEC_SHEET', label: 'Spec sheet', available: true });
      await me.post('/sell-more/lots', lotBody(product, b, { documentIds: [id] })).expect(201);
      const link = await me.get(`/sell-more/documents/${id}/link`).expect(200);
      expect(link.body.url).toContain('name=spec-sheet.pdf');
      expect(link.body.url).not.toContain('uploads/');
      const other = await business(t);
      await approve(t, other);
      await api(t, other.token).get(`/sell-more/documents/${id}/link`).expect(404);
    });

    it('a renamed program is refused and deleted', async () => {
      const id = await upload(Buffer.from('MZ this is a program'));
      expect((await me.post(`/sell-more/documents/${id}/complete`).expect(400)).body.code).toBe('SELL_MORE_FILE_NOT_ALLOWED');
      expect(await t.prisma.sellMoreDocument.count()).toBe(0);
    });

    it.each([
      ['50 MB', { contentType: 'application/pdf', sizeBytes: 50 * 1024 * 1024 }],
      ['a zip file', { contentType: 'application/zip', sizeBytes: 100 }],
    ])('refuses %s', async (_l, over) => {
      expect((await me.post('/sell-more/documents', { purpose: 'LOT', ...over }).expect(400)).body.code).toBe('SELL_MORE_FILE_NOT_ALLOWED');
    });
  });
});
