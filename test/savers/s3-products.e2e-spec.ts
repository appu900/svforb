import { BillingModule, OrgRole, Pathway, PlanScope, SubscriptionStatus } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { HttpCacheService } from '../../src/infra/http-cache/http-cache.service';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { StockService } from '../../src/modules/savers/stock/stock.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { createSaversApp, EnterpriseRole, OrgType, SaversTestApp, SiteRole } from './utils/savers-app';
import { recordFixture } from './utils/contract-fixtures';

const NOW = new Date('2026-12-13T03:00:00Z');

/** A B05C-style item; override per test. */
function item(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'ITEM',
    scope: 'SITE',
    name: 'Chicken Sandwich',
    description: 'Fresh chicken, salad and mayo on a crusty roll.',
    categoryKey: 'SANDWICHES_WRAPS',
    foodType: 'READY_TO_EAT',
    storage: 'CHILLED',
    allergens: ['GLUTEN', 'EGG'],
    referencePriceMinor: 900,
    saverPriceMinor: 450,
    ...overrides,
  };
}

describe('S3 My Products & taxonomy over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteA: number;
  let siteB: number;
  let otherOrgSite: number;
  let owner: string;
  let staffA: string;
  let siteAdminB: string;
  let entSuperAdmin: string;
  let entViewOnly: string;
  let entSite: number;
  let charity: string;
  let driver: string;
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  /**
   * A non-enterprise multi-site business with NO plan (Savers needs none): Melbourne (A) and Geelong (B), both AU.
   * Owner = head office; STAFF at A; SITE_ADMIN at B. Plus an enterprise org (Super Admin, view-only Enterprise
   * Admin), another business, a charity and a driver.
   */
  beforeEach(async () => {
    t.clock.at = NOW;
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    await t.app.get(HttpCacheService).invalidate(['savers']);

    const org = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI });
    orgId = org.id;
    siteA = (await createSite(prisma, orgId, { name: 'Melbourne', marketCode: 'AU' })).id;
    siteB = (await createSite(prisma, orgId, { name: 'Geelong', marketCode: 'AU' })).id;
    // Site ids restart each test: forget cached site → market lookups from the previous one.
    const markets = t.app.get(MarketSettingsService);
    await Promise.all([markets.invalidateSite(siteA), markets.invalidateSite(siteB)]);

    const member = async (orgRole: OrgRole, site?: { siteId: number; siteRole: SiteRole }) => {
      const u = await createUser(prisma);
      await prisma.orgMemeberShip.create({ data: { userId: u.id, organisationId: orgId, orgRole } });
      if (site) {
        await prisma.siteAccess.create({
          data: { userId: u.id, siteId: site.siteId, organisationId: orgId, siteRole: site.siteRole, grantedBy: u.id },
        });
      }
      return t.token({ sub: u.id, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole, ...site });
    };
    owner = await member(OrgRole.SUPER_ADMIN);
    staffA = await member(OrgRole.ORG_MEMBER, { siteId: siteA, siteRole: SiteRole.STAFF });
    siteAdminB = await member(OrgRole.ORG_MEMBER, { siteId: siteB, siteRole: SiteRole.SITE_ADMIN });

    const plan = await prisma.subscriptionPlan.upsert({
      where: { name: ENTERPRISE_PLAN_NAME },
      create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: BillingModule.COMPLETE, scope: PlanScope.MULTI },
      update: { module: BillingModule.COMPLETE },
    });
    const ent = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, region: 'AU' });
    await prisma.orgSubscription.create({ data: { organisationId: ent.id, planId: plan.id, status: SubscriptionStatus.ACTIVE } });
    entSite = (await createSite(prisma, ent.id, { name: 'Store 1', marketCode: 'AU' })).id;
    const entMember = async (enterpriseRole: EnterpriseRole) => {
      const u = await createUser(prisma);
      await prisma.orgMemeberShip.create({ data: { userId: u.id, organisationId: ent.id, enterpriseRole } });
      return t.token({ sub: u.id, orgId: ent.id, orgType: OrgType.BUSINESS_MULTI, enterpriseRole });
    };
    entSuperAdmin = await entMember(EnterpriseRole.SUPER_ADMIN);
    entViewOnly = await entMember(EnterpriseRole.ENTERPRISE_ADMIN);

    otherOrgSite = (await createSite(prisma, (await createOrganisation(prisma)).id)).id;
    const charityOrg = await createOrganisation(prisma, { organizationType: OrgType.CHARITY_SINGLE });
    charity = t.token({ sub: (await createUser(prisma)).id, orgId: charityOrg.id, orgType: OrgType.CHARITY_SINGLE });
    driver = t.token({ sub: (await createUser(prisma)).id, orgId, orgType: OrgType.BUSINESS_MULTI, siteRole: SiteRole.DRIVER });
  });

  const create = (token: string, body: Record<string, unknown>) =>
    http().post('/api/v1/savers/products').set(as(token)).send(body);
  const list = (token: string, query = '') => http().get(`/api/v1/savers/products${query}`).set(as(token));
  const names = (res: request.Response) => (res.body.rows as { name: string }[]).map((r) => r.name).sort();

  /** Shared library pot (owner), a sandwich at A (staff), a salad at B (site admin). */
  async function seedThree() {
    const pot = await create(
      owner,
      item({ scope: 'ORG', name: 'Greek yoghurt pot 170 g', categoryKey: 'DAIRY_EGGS', sku: 'CC-YP170', netWeightKg: 0.17, itemsPerCarton: 12, allergens: ['MILK'] }),
    ).expect(201);
    const sandwich = await create(staffA, item({ siteId: siteA })).expect(201);
    const salad = await create(siteAdminB, item({ siteId: siteB, name: 'Garden Salad', allergens: [], categoryKey: 'PREPARED_MEALS' })).expect(201);
    return { pot: pot.body, sandwich: sandwich.body, salad: salad.body };
  }

  describe('scope visibility (R-PRD-04, R-PERM-01)', () => {
    it('ORG product shows at every site of the org; a SITE product only at its own site', async () => {
      const { pot, salad } = await seedThree();

      expect(names(await list(staffA).expect(200))).toEqual(['Chicken Sandwich', 'Greek yoghurt pot 170 g']);
      expect(names(await list(siteAdminB).expect(200))).toEqual(['Garden Salad', 'Greek yoghurt pot 170 g']);
      expect(names(await list(owner).expect(200))).toEqual(['Chicken Sandwich', 'Garden Salad', 'Greek yoghurt pot 170 g']);
      expect(names(await list(owner, `?siteId=${siteB}`).expect(200))).toEqual(['Garden Salad', 'Greek yoghurt pot 170 g']);

      // Out of reach looks like it doesn't exist.
      await http().get(`/api/v1/savers/products/${salad.id}`).set(as(staffA)).expect(404);
      const forbidden = await list(staffA, `?siteId=${siteB}`).expect(404);
      expect(forbidden.body.code).toBe('SAVERS_FORBIDDEN_SITE');
      // Another organisation never sees them.
      expect((await list(entSuperAdmin).expect(200)).body.rows).toEqual([]);
      await http().get(`/api/v1/savers/products/${pot.id}`).set(as(entSuperAdmin)).expect(404);
    });

    it('list rows have the CONTRACT B.2 shape and a cuid publicId; detail adds the SPEC §5.1 fields and stock', async () => {
      const { pot } = await seedThree();
      const res = await list(owner, '?kind=ITEM&q=yoghurt').expect(200);
      recordFixture('business/products-list.json', res.body, 'response200');
      expect(res.body.pagination).toEqual({ page: 1, pageSize: 25, total: 1, totalPages: 1 });
      expect(res.body.rows[0]).toEqual({
        id: pot.id,
        kind: 'ITEM',
        name: 'Greek yoghurt pot 170 g',
        description: 'Fresh chicken, salad and mayo on a crusty roll.',
        categoryKey: 'DAIRY_EGGS',
        customCategory: null,
        foodType: 'READY_TO_EAT',
        imageUrl: null,
        referencePriceMinor: 900,
        saverPriceMinor: 450,
        netWeightKg: 0.17,
        storage: 'CHILLED',
        allergens: ['MILK'],
        mayContainAllergens: false,
        typicalContents: [],
        scope: 'ORG',
        siteId: null,
        lastListedAt: null,
      });
      expect(pot.id).toMatch(/^c[a-z0-9]{20,}$/);
      expect(pot).toMatchObject({ dietary: [], storageNotes: null, itemsPerCarton: 12, cartonsPerPallet: null, sku: 'CC-YP170', gtin: null });
    });
  });

  describe('R-PERM-02/03/05', () => {
    it('STAFF cannot create or edit ORG (shared library) products, nor products at another site', async () => {
      const { pot, salad } = await seedThree();
      await create(staffA, item({ scope: 'ORG' })).expect(403);
      await create(siteAdminB, item({ scope: 'ORG' })).expect(403);
      await http().patch(`/api/v1/savers/products/${pot.id}`).set(as(staffA)).send({ name: 'Mine now' }).expect(403);
      await http().delete(`/api/v1/savers/products/${pot.id}`).set(as(siteAdminB)).expect(403);

      const otherSite = await create(staffA, item({ siteId: siteB })).expect(404);
      expect(otherSite.body.code).toBe('SAVERS_FORBIDDEN_SITE');
      await create(owner, item({ siteId: otherOrgSite })).expect(404);
      await http().patch(`/api/v1/savers/products/${salad.id}`).set(as(staffA)).send({ name: 'x' }).expect(404);
    });

    it('head office (owner, Enterprise Super Admin) creates ORG products; a site admin edits own-site products', async () => {
      const { salad } = await seedThree();
      await create(entSuperAdmin, item({ scope: 'ORG' })).expect(201);
      const res = await http()
        .patch(`/api/v1/savers/products/${salad.id}`)
        .set(as(siteAdminB))
        .send({ saverPriceMinor: 300, storageNotes: 'Keep chilled', netWeightKg: 0.25 })
        .expect(200);
      expect(res.body).toMatchObject({ saverPriceMinor: 300, storageNotes: 'Keep chilled', netWeightKg: 0.25, name: 'Garden Salad' });
    });

    it('view-only Enterprise Admin reads but every write is 403 SAVERS_VIEW_ONLY', async () => {
      const made = await create(entSuperAdmin, item({ scope: 'ORG' })).expect(201);
      expect((await list(entViewOnly).expect(200)).body.rows).toHaveLength(1);
      for (const res of [
        await create(entViewOnly, item({ siteId: entSite })),
        await create(entViewOnly, item({ scope: 'ORG' })),
        await http().patch(`/api/v1/savers/products/${made.body.id}`).set(as(entViewOnly)).send({ name: 'x' }),
        await http().delete(`/api/v1/savers/products/${made.body.id}`).set(as(entViewOnly)),
        await http().post('/api/v1/savers/products/photos').set(as(entViewOnly)).send({ contentType: 'image/png' }),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('SAVERS_VIEW_ONLY');
      }
    });

    it('charities and drivers get 404 on every product and taxonomy route', async () => {
      for (const token of [charity, driver]) {
        await list(token).expect(404);
        await create(token, item({ siteId: siteA })).expect(404);
        await http().get('/api/v1/savers/taxonomy').set(as(token)).expect(404);
      }
    });
  });

  describe('archive, search, pagination', () => {
    it('archived products are hidden from lists and details, and cannot be edited again', async () => {
      const { pot } = await seedThree();
      await http().delete(`/api/v1/savers/products/${pot.id}`).set(as(owner)).expect(204);
      expect(names(await list(staffA).expect(200))).toEqual(['Chicken Sandwich']);
      await http().get(`/api/v1/savers/products/${pot.id}`).set(as(owner)).expect(404);
      await http().patch(`/api/v1/savers/products/${pot.id}`).set(as(owner)).send({ name: 'x' }).expect(404);
      await http().delete(`/api/v1/savers/products/${pot.id}`).set(as(owner)).expect(404);
      const row = await t.prisma.product.findUniqueOrThrow({ where: { publicId: pot.id } });
      expect(row.archivedAt?.toISOString()).toBe(NOW.toISOString());
    });

    it('search matches name, description and SKU, case-insensitive; kind filters; pages hold ≤ pageSize', async () => {
      await seedThree();
      await create(owner, item({ scope: 'ORG', kind: 'BAG', name: 'Bakery Bag', foodType: 'MIXED', typicalContents: ['Bakery'], description: 'A selection of bakery items', categoryKey: 'BAKERY', allergens: [] })).expect(201);

      expect(names(await list(owner, '?q=SANDWICH').expect(200))).toEqual(['Chicken Sandwich']);
      expect(names(await list(owner, '?q=cc-yp').expect(200))).toEqual(['Greek yoghurt pot 170 g']);
      expect(names(await list(owner, '?q=selection').expect(200))).toEqual(['Bakery Bag']);
      expect(names(await list(owner, '?kind=BAG').expect(200))).toEqual(['Bakery Bag']);
      expect((await list(owner, '?q=nothing-like-this').expect(200)).body.rows).toEqual([]);

      const p1 = await list(owner, '?kind=ITEM&pageSize=2&page=1').expect(200);
      const p2 = await list(owner, '?kind=ITEM&pageSize=2&page=2').expect(200);
      expect(p1.body.pagination).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 });
      expect(p1.body.rows).toHaveLength(2);
      expect(p2.body.rows).toHaveLength(1);
      await list(owner, '?pageSize=101').expect(400);
    });

    it('recently listed products come first (B04B "Recently used")', async () => {
      const { salad } = await seedThree();
      await t.prisma.product.update({ where: { publicId: salad.id }, data: { lastListedAt: new Date('2026-12-12T00:00:00Z') } });
      const res = await list(owner).expect(200);
      expect(res.body.rows[0]).toMatchObject({ name: 'Garden Salad', lastListedAt: '2026-12-12T00:00:00.000Z' });
    });
  });

  describe('B04C stock panel (R-PRD-03)', () => {
    it('36 pots = 6 Savers + 24 Sell More + 0 Connect + 6 not listed', async () => {
      const { pot } = await seedThree();
      const stock = t.app.get(StockService);
      const productId = (await t.prisma.product.findUniqueOrThrow({ where: { publicId: pot.id } })).id;
      await stock.setOnHand(productId, siteA, 36, { type: 'MANUAL', id: 'count' });
      await stock.allocate({ productId, siteId: siteA, pathway: Pathway.SAVERS, units: 6, source: { type: 'SAVERS_LISTING', id: 'l1' } });
      await stock.allocate({ productId, siteId: siteA, pathway: Pathway.SELL_MORE, units: 24, source: { type: 'SELL_MORE_OFFER', id: 'o1' } });

      const expected = { siteId: siteA, onHandUnits: 36, listedSavers: 6, listedSellMore: 24, offeredConnect: 0, notListed: 6, onHandKg: 6.12 };
      const byOwner = await http().get(`/api/v1/savers/products/${pot.id}?siteId=${siteA}`).set(as(owner)).expect(200);
      expect(byOwner.body.stock).toEqual(expected);
      recordFixture('business/product.json', byOwner.body, 'response200');
      // Staff at A: the token's site is the default for a shared product.
      const byStaff = await http().get(`/api/v1/savers/products/${pot.id}`).set(as(staffA)).expect(200);
      expect(byStaff.body.stock).toEqual(expected);
    });

    it('without a stock record only listed counts show; an ORG product with no site has stock null', async () => {
      const { pot, sandwich } = await seedThree();
      const productId = (await t.prisma.product.findUniqueOrThrow({ where: { publicId: sandwich.id } })).id;
      await t.app.get(StockService).allocate({
        productId,
        siteId: siteA,
        pathway: Pathway.SAVERS,
        units: 10,
        source: { type: 'SAVERS_LISTING', id: 'l1' },
      });
      const res = await http().get(`/api/v1/savers/products/${sandwich.id}`).set(as(staffA)).expect(200);
      expect(res.body.stock).toEqual({ siteId: siteA, onHandUnits: null, listedSavers: 10, listedSellMore: 0, offeredConnect: 0, notListed: null, onHandKg: null });

      const noSite = await http().get(`/api/v1/savers/products/${pot.id}`).set(as(owner)).expect(200);
      expect(noSite.body.stock).toBeNull();
      await http().get(`/api/v1/savers/products/${sandwich.id}?siteId=${siteB}`).set(as(owner)).expect(404);
    });
  });

  describe('validation', () => {
    it('rejects bad bodies with 400 and keeps CONTRACT codes', async () => {
      await create(owner, item({ siteId: siteA, foodType: 'MIXED' })).expect(400);
      await create(owner, item({ siteId: siteA, typicalContents: ['Fruit'] })).expect(400);
      await create(owner, item({ siteId: siteA, categoryKey: 'CAKES' })).expect(400);
      await create(owner, item({ siteId: siteA, dietary: ['KETO'] })).expect(400);
      await create(owner, item({ siteId: siteA, allergens: ['PEANUT_BUTTER'] })).expect(400);
      await create(owner, item({})).expect(400); // SITE without siteId
      await create(owner, item({ scope: 'ORG', siteId: siteA })).expect(400);
      await create(owner, item({ siteId: siteA, imageUrl: 'http://insecure.example/a.png' })).expect(400);
      await create(owner, item({ siteId: siteA, netWeightKg: 0.1234 })).expect(400);
      const price = await create(owner, item({ siteId: siteA, saverPriceMinor: 900 })).expect(400);
      expect(price.body.code).toBe('SAVERS_INVALID_PRICE');

      const ok = await create(owner, item({ siteId: siteA, allergens: ['gluten', 'tree_nuts', 'GLUTEN'], dietary: ['vegan'] })).expect(201);
      expect(ok.body).toMatchObject({ allergens: ['GLUTEN', 'TREE_NUTS'], dietary: ['VEGAN'] });

      const path = `/api/v1/savers/products/${ok.body.id}`;
      await http().patch(path).set(as(owner)).send({ name: null }).expect(400);
      await http().patch(path).set(as(owner)).send({ kind: 'BAG' }).expect(400);
      await http().patch(path).set(as(owner)).send({ scope: 'ORG' }).expect(400);
      const p = await http().patch(path).set(as(owner)).send({ referencePriceMinor: 400 }).expect(400);
      expect(p.body.code).toBe('SAVERS_INVALID_PRICE');
      const cleared = await http().patch(path).set(as(owner)).send({ referencePriceMinor: null, saverPriceMinor: null, sku: null }).expect(200);
      expect(cleared.body).toMatchObject({ referencePriceMinor: null, saverPriceMinor: null, sku: null });
    });
  });

  describe('own category name (category OTHER)', () => {
    it('is trimmed, optional, kept only with OTHER and dropped when the category changes', async () => {
      const made = await create(staffA, item({ siteId: siteA, categoryKey: 'OTHER', customCategory: '  Baby food ' })).expect(201);
      expect(made.body).toMatchObject({ categoryKey: 'OTHER', customCategory: 'Baby food' });
      const patch = (body: Record<string, unknown>) => http().patch(`/api/v1/savers/products/${made.body.id}`).set(as(staffA)).send(body);
      expect((await patch({ name: 'Puree' }).expect(200)).body.customCategory).toBe('Baby food');
      expect((await patch({ categoryKey: 'PANTRY' }).expect(200)).body.customCategory).toBeNull();
      expect((await patch({ customCategory: 'Baby food' }).expect(200)).body.customCategory).toBeNull();
      expect((await create(staffA, item({ siteId: siteA, categoryKey: 'BAKERY', customCategory: 'Bread' })).expect(201)).body.customCategory).toBeNull();
      expect((await create(staffA, item({ siteId: siteA, categoryKey: 'OTHER' })).expect(201)).body.customCategory).toBeNull();
      await create(staffA, item({ siteId: siteA, categoryKey: 'OTHER', customCategory: 'x'.repeat(41) })).expect(400);
    });
  });

  describe('photo upload and taxonomy', () => {
    it('presigns a product photo in the savers/products folder; non-images are refused', async () => {
      const res = await http().post('/api/v1/savers/products/photos').set(as(staffA)).send({ contentType: 'image/jpeg' }).expect(201);
      expect(res.body).toEqual({ uploadUrl: expect.stringContaining('X-Amz-Signature'), url: expect.stringMatching(/^https:\/\/.+\/savers\/products\/.+\.jpg$/) });
      expect(t.s3.presigned.at(-1)).toEqual({ folder: 'savers/products', contentType: 'image/jpeg', ext: 'jpg' });
      await http().post('/api/v1/savers/products/photos').set(as(staffA)).send({ contentType: 'application/pdf' }).expect(400);
      // The returned url is accepted as imageUrl.
      await create(staffA, item({ siteId: siteA, imageUrl: res.body.url })).expect(201);
    });

    it('GET /savers/taxonomy: categories, food types, storage, AU allergens (upper-case keys), dietary, one standard image per category (S14b)', async () => {
      const res = await http().get(`/api/v1/savers/taxonomy?siteId=${siteA}`).set(as(staffA)).expect(200);
      recordFixture('business/taxonomy.json', res.body, 'response200');
      expect(res.body.categories).toHaveLength(9);
      expect(res.body.categories[0]).toEqual({ key: 'SANDWICHES_WRAPS', label: 'Sandwiches & Wraps' });
      expect(res.body.foodTypes).toEqual(['READY_TO_EAT', 'INGREDIENT', 'MIXED']);
      expect(res.body.foodDateTypes).toEqual(['USE_BY', 'BEST_BEFORE', 'NOT_APPLICABLE']);
      expect(res.body.storageKinds).toEqual(['AMBIENT', 'CHILLED', 'FROZEN']);
      expect(res.body.allergens).toHaveLength(13);
      expect(res.body.allergens).toContainEqual({ key: 'MILK', label: 'Milk/Dairy' });
      expect(res.body.allergens).toContainEqual({ key: 'TREE_NUTS', label: 'Tree nuts' });
      expect(res.body.dietary.map((d: { key: string }) => d.key)).toEqual(['VEGETARIAN', 'VEGAN', 'GLUTEN_FREE', 'DAIRY_FREE', 'HALAL']);
      expect(res.body.customCategoryMaxLength).toBe(40);
      expect(res.body.standardImages).toHaveLength(9);
      expect(res.body.standardImages[0]).toEqual({
        categoryKey: expect.any(String),
        url: expect.stringMatching(/^https:\/\/.+\.amazonaws\.com\/savers\/standard-images\/[a-z-]+\.jpg$/),
      });

      // Without siteId: the organisation's market (enterprise org has region AU).
      await http().get('/api/v1/savers/taxonomy').set(as(entSuperAdmin)).expect(200);
      const off = await http().get(`/api/v1/savers/taxonomy?siteId=${siteB}`).set(as(staffA)).expect(404);
      expect(off.body.code).toBe('SAVERS_FORBIDDEN_SITE');
    });

    it('a site with no market: taxonomy is 409 SAVERS_MARKET_NOT_LIVE; products without allergens still save', async () => {
      await t.prisma.site.update({ where: { id: siteA }, data: { marketCode: null } });
      await t.prisma.site.update({ where: { id: siteB }, data: { marketCode: null } });
      // As the admin market write does: drop the cached site → market lookups.
      const markets = t.app.get(MarketSettingsService);
      await Promise.all([markets.invalidateSite(siteA), markets.invalidateSite(siteB)]);
      const res = await http().get(`/api/v1/savers/taxonomy?siteId=${siteA}`).set(as(staffA)).expect(409);
      expect(res.body.code).toBe('SAVERS_MARKET_NOT_LIVE');
      await create(staffA, item({ siteId: siteA, allergens: [] })).expect(201);
      const withAllergens = await create(staffA, item({ siteId: siteA })).expect(409);
      expect(withAllergens.body.code).toBe('SAVERS_MARKET_NOT_LIVE');
    });
  });
});
