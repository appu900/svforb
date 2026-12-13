/**
 * S6 discovery on PostGIS (local test DB): radius boundary, every CONTRACT §C filter, sort orders, R-DSC-04 hiding,
 * DRAFT market hidden, offer detail / shop / batch, and the query plan using the GIST index.
 */
import { FoodDateType, FoodType, OrgType, Prisma, ProductKind, SaversListingStatus as S, VenueType } from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { DiscoveryService } from '../../src/modules/savers/discovery/discovery.service';
import { DiscoverFilters } from '../../src/modules/savers/discovery/discovery.types';
import { DiscoverResponseSchema, OfferDetailSchema, ShopSchema } from '../../src/modules/internal-api/contract/internal-savers.contract';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { insertListing, ListingSeed } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

/** Monday 30 Nov 2026, 11:00 in Melbourne (AEDT). Local today = 30 Nov, tomorrow = 1 Dec. */
const NOW = new Date('2026-11-30T00:00:00Z');
/** Melbourne CBD. */
const HERE = { lat: -37.8136, lng: 144.9631 };
/** ~1.1 km north per 0.01° of latitude. */
const north = (km: number) => ({ lat: HERE.lat + km / 111.0, lng: HERE.lng });

describe('S6 discovery (PostGIS, local test DB)', () => {
  let t: SaversTestApp;
  let svc: DiscoveryService;
  let bakeryOrg: number;
  let cafeOrg: number;
  let bakerySite: number;
  let cafeSite: number;
  let nzSite: number;

  const base = (over: Partial<DiscoverFilters> = {}): DiscoverFilters => ({
    point: HERE,
    radiusKm: 5,
    collection: 'ANY',
    useBy: 'ANY',
    sort: 'NEAREST',
    page: 1,
    pageSize: 25,
    ...over,
  });
  const names = async (over: Partial<DiscoverFilters> = {}) => (await svc.discover(base(over))).rows.map((r) => r.name);
  const listing = (seed: Omit<ListingSeed, 'organisationId' | 'siteId' | 'lat' | 'lng'> & Partial<ListingSeed>) =>
    insertListing(t.prisma, { organisationId: bakeryOrg, siteId: bakerySite, ...HERE, ...seed });

  beforeAll(async () => {
    t = await createSaversApp(NOW);
    svc = t.app.get(DiscoveryService);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'organisations', 'sites']);
    await seedSavers(prisma);
    // seedSavers never updates an existing market, and markets are not truncated: undo the DRAFT-market spec.
    await prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    const site = { marketCode: 'AU', timezone: 'Australia/Melbourne', postcode: '3000', latitude: HERE.lat, longitude: HERE.lng };
    bakeryOrg = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_SINGLE, name: 'Local Bakery Pty Ltd', brandName: 'Local Bakery', venueType: VenueType.BAKERY })).id;
    cafeOrg = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_SINGLE, name: 'The Coffee Co.', venueType: VenueType.CAFE_RESTAURANT })).id;
    bakerySite = (await createSite(prisma, bakeryOrg, { name: 'South Yarra', ...site })).id;
    cafeSite = (await createSite(prisma, cafeOrg, { name: 'Richmond', ...site })).id;
    nzSite = (await createSite(prisma, cafeOrg, { name: 'Auckland', ...site, marketCode: 'NZ', timezone: 'Pacific/Auckland' })).id;
    for (const [organisationId, siteId] of [[bakeryOrg, bakerySite], [cafeOrg, cafeSite], [cafeOrg, nzSite]]) {
      await prisma.saversSite.create({ data: { organisationId, siteId } });
    }
  });

  it('radius: a listing just inside the boundary is found, just outside is not', async () => {
    const l = await listing({ name: 'Edge', ...north(3) });
    const [{ d }] = await t.prisma.$queryRaw<{ d: number }[]>`
      SELECT ST_Distance("location", ST_SetSRID(ST_MakePoint(${HERE.lng}, ${HERE.lat}), 4326)::geography) AS d
      FROM "savers_listings" WHERE "id" = ${l.id}`;
    expect(await names({ radiusKm: (d + 1) / 1000 })).toEqual(['Edge']);
    expect(await names({ radiusKm: (d - 1) / 1000 })).toEqual([]);
    const [row] = (await svc.discover(base())).rows;
    expect(Math.abs((row.distanceMeters ?? 0) - d)).toBeLessThanOrEqual(1);
  });

  it('R-DSC-04: hides sold out, paused, ended, scheduled, drafts, windows over, inactive sites and non-LIVE markets', async () => {
    await listing({ name: 'Visible' });
    await listing({ name: 'Sold out status', status: S.SOLD_OUT, quantitySold: 5 });
    await listing({ name: 'Nothing left', quantitySold: 3, quantityReserved: 2 });
    await listing({ name: 'Paused', status: S.PAUSED });
    await listing({ name: 'Ended', status: S.ENDED });
    await listing({ name: 'Withdrawn', status: S.WITHDRAWN });
    await listing({ name: 'Scheduled', status: S.SCHEDULED, availableFrom: new Date('2026-11-30T02:00:00Z') });
    await listing({ name: 'Draft', status: S.DRAFT });
    await listing({ name: 'Window over', collectionStart: new Date('2026-11-29T20:00:00Z'), collectionEnd: new Date('2026-11-29T23:59:00Z') });
    await listing({ name: 'NZ is DRAFT', organisationId: cafeOrg, siteId: nzSite });
    const inactive = await createSite(t.prisma, cafeOrg, { name: 'Closed', marketCode: 'AU', timezone: 'Australia/Melbourne', isActive: false });
    await listing({ name: 'Inactive site', organisationId: cafeOrg, siteId: inactive.id });
    expect(await names()).toEqual(['Visible']);
  });

  it('DRAFT market: hidden until the market goes LIVE', async () => {
    await listing({ name: 'In NZ', organisationId: cafeOrg, siteId: nzSite });
    expect(await names()).toEqual([]);
    await t.prisma.market.update({ where: { code: 'NZ' }, data: { status: 'LIVE' } });
    expect(await names()).toEqual(['In NZ']);
  });

  it('filters: kind, categories, foodType, businessTypes, dietary, favourites (siteIds)', async () => {
    await listing({ name: 'Bag' });
    await listing({ name: 'Sandwich', kind: ProductKind.ITEM, categoryKey: 'SANDWICHES_WRAPS', dietary: ['VEGETARIAN'] });
    await listing({ name: 'Chicken', kind: ProductKind.ITEM, categoryKey: 'MEAT_SEAFOOD', foodType: FoodType.INGREDIENT, organisationId: cafeOrg, siteId: cafeSite });
    expect(await names({ kind: ProductKind.BAG })).toEqual(['Bag']);
    expect((await names({ kind: ProductKind.ITEM })).sort()).toEqual(['Chicken', 'Sandwich']);
    expect((await names({ categories: ['BAKERY', 'MEAT_SEAFOOD'] })).sort()).toEqual(['Bag', 'Chicken']);
    expect(await names({ foodType: FoodType.INGREDIENT })).toEqual(['Chicken']);
    expect(await names({ businessTypes: [VenueType.CAFE_RESTAURANT] })).toEqual(['Chicken']);
    expect(await names({ dietary: ['VEGETARIAN'] })).toEqual(['Sandwich']);
    expect(await names({ dietary: ['VEGETARIAN', 'VEGAN'] })).toEqual([]);
    expect(await names({ siteIds: [cafeSite] })).toEqual(['Chicken']);
  });

  it('filters: maxPriceMinor and minSavingPct (same rounding as the business screens)', async () => {
    await listing({ name: '67% off', referencePriceMinor: 2400, saverPriceMinor: 800 });
    await listing({ name: '50% off', referencePriceMinor: 1200, saverPriceMinor: 600 });
    await listing({ name: '33% off', referencePriceMinor: 900, saverPriceMinor: 600 });
    expect((await names({ maxPriceMinor: 600 })).sort()).toEqual(['33% off', '50% off']);
    expect((await names({ minSavingPct: 50 })).sort()).toEqual(['50% off', '67% off']);
    expect(await names({ minSavingPct: 67 })).toEqual(['67% off']);
  });

  it('filters: collection NOW / TODAY / TOMORROW in the site timezone', async () => {
    await listing({ name: 'Open now', collectionStart: new Date('2026-11-29T23:00:00Z'), collectionEnd: new Date('2026-11-30T01:00:00Z') });
    await listing({ name: 'This afternoon' });
    await listing({ name: 'Tomorrow', collectionStart: new Date('2026-12-01T04:00:00Z'), collectionEnd: new Date('2026-12-01T06:00:00Z') });
    // 13:30 UTC on 30 Nov is 00:30 on 1 Dec in Melbourne: "tomorrow" there, although the UTC date is still the 30th.
    await listing({ name: 'Just after local midnight', collectionStart: new Date('2026-11-30T13:30:00Z'), collectionEnd: new Date('2026-11-30T15:00:00Z') });
    expect(await names({ collection: 'NOW' })).toEqual(['Open now']);
    expect((await names({ collection: 'TODAY' })).sort()).toEqual(['Open now', 'This afternoon']);
    expect((await names({ collection: 'TOMORROW' })).sort()).toEqual(['Just after local midnight', 'Tomorrow']);
  });

  it('filters: useBy TODAY / TOMORROW (Tomorrow+)', async () => {
    await listing({ name: 'Use by today', foodDateType: FoodDateType.USE_BY, foodDate: new Date('2026-11-30') });
    await listing({ name: 'Use by tomorrow', foodDateType: FoodDateType.USE_BY, foodDate: new Date('2026-12-01') });
    await listing({ name: 'Best before', foodDateType: FoodDateType.BEST_BEFORE, foodDate: new Date('2026-11-30') });
    await listing({ name: 'No date', foodDateType: FoodDateType.NOT_APPLICABLE, foodDate: null });
    expect(await names({ useBy: 'TODAY' })).toEqual(['Use by today']);
    expect((await names({ useBy: 'TOMORROW' })).sort()).toEqual(['Best before', 'No date', 'Use by tomorrow']);
  });

  it('filters: q over listing name, category label and shop name (min 2 chars is the DTO’s job)', async () => {
    await listing({ name: 'Croissant box' });
    await listing({ name: 'Pasta', categoryKey: 'PREPARED_MEALS', organisationId: cafeOrg, siteId: cafeSite });
    expect(await names({ q: 'croiss' })).toEqual(['Croissant box']);
    expect(await names({ q: 'prepared' })).toEqual(['Pasta']); // category label "Prepared Meals"
    expect(await names({ q: 'coffee co' })).toEqual(['Pasta']); // business name
    expect(await names({ q: 'south yarra' })).toEqual(['Croissant box']); // site name
    expect(await names({ q: '100%' })).toEqual([]); // % is literal
  });

  it('sorts: NEAREST (default), ENDING_SOON, BIGGEST_SAVING, LOWEST_PRICE; pagination', async () => {
    await listing({ name: 'Far, cheap', ...north(3), referencePriceMinor: 1000, saverPriceMinor: 300, collectionEnd: new Date('2026-11-30T07:00:00Z') });
    await listing({ name: 'Near, big saving', ...north(0.5), referencePriceMinor: 3000, saverPriceMinor: 900, collectionEnd: new Date('2026-11-30T08:00:00Z') });
    await listing({ name: 'Mid, ends first', ...north(1.5), referencePriceMinor: 1200, saverPriceMinor: 600, collectionEnd: new Date('2026-11-30T05:00:00Z') });
    expect(await names()).toEqual(['Near, big saving', 'Mid, ends first', 'Far, cheap']);
    expect(await names({ sort: 'ENDING_SOON' })).toEqual(['Mid, ends first', 'Far, cheap', 'Near, big saving']);
    expect(await names({ sort: 'BIGGEST_SAVING' })).toEqual(['Near, big saving', 'Far, cheap', 'Mid, ends first']);
    expect(await names({ sort: 'LOWEST_PRICE' })).toEqual(['Far, cheap', 'Mid, ends first', 'Near, big saving']);
    const page2 = await svc.discover(base({ page: 2, pageSize: 2 }));
    expect(page2.rows.map((r) => r.name)).toEqual(['Far, cheap']);
    expect(page2.pagination).toEqual({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
    expect(() => DiscoverResponseSchema.parse(page2)).not.toThrow();
  });

  it('card fields (R-DSC-02) and offer detail; unavailable offer → SAVERS_LISTING_NOT_AVAILABLE', async () => {
    const l = await listing({ name: 'Bakery Bag', quantitySold: 1, quantityReserved: 1 });
    const [card] = (await svc.discover(base())).rows;
    expect(card).toMatchObject({
      id: l.publicId, siteRef: `site_${bakerySite}`, siteName: 'South Yarra', businessName: 'Local Bakery', businessType: 'BAKERY',
      referencePriceMinor: 1800, saverPriceMinor: 600, savingMinor: 1200, savingPct: 67, currency: 'AUD', remaining: 3,
      siteTimezone: 'Australia/Melbourne', distanceMeters: 0,
    });
    const offer = await svc.offer(l.publicId, null);
    expect(() => OfferDetailSchema.parse(offer)).not.toThrow();
    expect(offer).toMatchObject({ distanceMeters: null, foodDate: '2026-12-02', site: { siteRef: `site_${bakerySite}`, postcode: '3000' } });

    await t.prisma.saversListing.update({ where: { id: l.id }, data: { quantitySold: 4 } });
    await expect(svc.offer(l.publicId, HERE)).rejects.toMatchObject({ response: { statusCode: 404, code: 'SAVERS_LISTING_NOT_AVAILABLE' } });
    await expect(svc.offer('does-not-exist', HERE)).rejects.toMatchObject({ response: { code: 'SAVERS_LISTING_NOT_AVAILABLE' } });
  });

  it('shop page and favourites batch: live offer counts, unknown and non-Savers sites left out', async () => {
    await listing({ name: 'A' });
    await listing({ name: 'B', collectionEnd: new Date('2026-11-30T05:00:00Z') });
    await listing({ name: 'Paused', status: S.PAUSED });
    const shop = await svc.shop(bakerySite, HERE, 1, 25);
    expect(() => ShopSchema.parse(shop)).not.toThrow();
    expect(shop?.offers.rows.map((r) => r.name)).toEqual(['B', 'A']);
    expect(await svc.shop(nzSite, HERE, 1, 25)).toBeNull(); // DRAFT market
    const notSelling = await createSite(t.prisma, cafeOrg, { name: 'Not on Savers', marketCode: 'AU' });
    expect(await svc.shop(notSelling.id, null, 1, 25)).toBeNull();

    const rows = await svc.shopSummaries([cafeSite, 999999, bakerySite, notSelling.id], HERE);
    expect(rows).toEqual([
      { siteRef: `site_${cafeSite}`, name: 'Richmond', businessName: 'The Coffee Co.', businessType: 'CAFE_RESTAURANT', distanceMeters: 0, liveOfferCount: 0 },
      { siteRef: `site_${bakerySite}`, name: 'South Yarra', businessName: 'Local Bakery', businessType: 'BAKERY', distanceMeters: 0, liveOfferCount: 2 },
    ]);
  });

  it('query plan: the radius search uses the GIST index on location', async () => {
    // 4,000 live listings spread over eastern Australia, so the planner has a real choice to make.
    await t.prisma.$executeRaw`
      INSERT INTO "savers_listings" ("publicId", "organisationId", "siteId", "kind", "name", "description", "categoryKey",
        "foodType", "storage", "referencePriceMinor", "saverPriceMinor", "currency", "quantityTotal", "availableFrom",
        "collectionStart", "collectionEnd", "foodDateType", "status", "createdByUserId", "updatedAt", "location")
      SELECT 'bulk' || g, ${bakeryOrg}, ${bakerySite}, 'BAG', 'Bulk ' || g, 'x', 'BAKERY', 'READY_TO_EAT', 'AMBIENT', 1800, 600,
        'AUD', 5, ${new Date('2026-11-29T22:00:00Z')}, ${new Date('2026-11-30T04:00:00Z')}, ${new Date('2026-11-30T06:00:00Z')},
        'NOT_APPLICABLE', 'LIVE', 1, now(),
        ST_SetSRID(ST_MakePoint(140 + (g * 7919 % 1300) / 100.0, -38 + (g * 104729 % 1100) / 100.0), 4326)::geography
      FROM generate_series(1, 4000) g`;
    await t.prisma.$executeRawUnsafe('ANALYZE "savers_listings"');
    const sql = svc.discoverQuery(base());
    const plan = await t.prisma.$queryRaw<{ 'QUERY PLAN': string }[]>(Prisma.sql`EXPLAIN ${sql}`);
    const text = plan.map((p) => p['QUERY PLAN']).join('\n');
    // Printed so the S6 report can quote it.
    console.log(`EXPLAIN discover (4,000 live listings):\n${text}`);
    expect(text).toContain('savers_listings_location_gist_idx');
  });
});
