import { ModuleKey, OrgRole, SaversActivationStatus } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { createSaversApp, EnterpriseRole, OrgType, SaversTestApp, SiteRole } from './utils/savers-app';

/** Monday 30 Nov 2026, 11:00 in Melbourne (AEDT, +11). Today's 16:00 window = 05:00Z. */
const NOW = new Date('2026-11-30T00:00:00Z');
const MEL_SITE = {
  marketCode: 'AU',
  latitude: -37.81,
  longitude: 144.96,
  timezone: 'Australia/Melbourne',
  postcode: '3000',
  collectionDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
  collectionStartTime: '15:00',
  collectionEndTime: '19:00',
  collectionInstructions: 'Front counter.',
};

describe('S14b bulk listing, site defaults, image library (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let mel: number;
  let syd: number;
  let ownerId: number;
  let owner: string;
  let staffSyd: string;
  let viewOnly: string;
  let outsider: string;
  let charity: string;
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const KEY = 'a5d1c3e2-7b4f-4c1d-8e9a-0f1b2c3d4e5f';
  const bulk = (body: Record<string, unknown>, token = owner, key: string | null = KEY) => {
    const req = http().post('/api/v1/savers/listings/bulk').set(as(token));
    if (key) req.set('Idempotency-Key', key);
    return req.send(body);
  };
  const settings = (siteId: number, token = owner) => http().get(`/api/v1/savers/sites/${siteId}/settings`).set(as(token));
  const putSettings = (siteId: number, body: Record<string, unknown>, token = owner) => http().put(`/api/v1/savers/sites/${siteId}/settings`).set(as(token)).send(body);
  const product = async (over: Record<string, unknown> = {}) =>
    (
      await http()
        .post('/api/v1/savers/products')
        .set(as(owner))
        .send({ kind: 'BAG', scope: 'SITE', siteId: mel, name: 'Bakery Bag', description: 'Bread and pastries.', categoryKey: 'BAKERY', foodType: 'READY_TO_EAT', storage: 'AMBIENT', referencePriceMinor: 1800, saverPriceMinor: 600, ...over })
        .expect(201)
    ).body.id as string;
  const WINDOW = { collectionStart: '2026-11-30T05:00:00Z', collectionEnd: '2026-11-30T07:00:00Z' };
  const ROW = (productId: string, over: Record<string, unknown> = {}) => ({ productId, saverPriceMinor: 600, referencePriceMinor: 1800, quantityTotal: 4, foodDateType: 'BEST_BEFORE', foodDate: '2026-12-01', ...over });
  const DECL = { declarationAccepted: true, termsVersion: SAVERS_TERMS_VERSION };

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    t.notifier.sent = [];
    t.listingsQueue.scheduled = [];
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    const markets = t.app.get(MarketSettingsService);
    await markets.invalidateMarket('AU');

    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, region: 'AU' })).id;
    mel = (await createSite(prisma, orgId, { name: 'Melbourne', ...MEL_SITE })).id;
    syd = (await createSite(prisma, orgId, { name: 'Sydney', ...MEL_SITE, timezone: 'Australia/Sydney', postcode: '2000' })).id;
    await prisma.orgModule.create({ data: { organisationId: orgId, module: ModuleKey.SAVERS, enabled: true } });
    await prisma.saversActivation.create({
      data: { organisationId: orgId, status: SaversActivationStatus.ACTIVE, termsVersion: SAVERS_TERMS_VERSION, activatedAt: NOW, acceptedAt: NOW },
    });
    await prisma.saversSite.create({ data: { organisationId: orgId, siteId: mel } });
    await prisma.payoutAccount.create({
      data: { organisationId: orgId, provider: 'FAKE', providerAccountId: 'acct_ready', country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
    });
    ownerId = (await createUser(prisma)).id;
    await prisma.orgMemeberShip.create({ data: { userId: ownerId, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: ownerId, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN });
    const staff = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: staff.id, organisationId: orgId } });
    await prisma.siteAccess.create({ data: { userId: staff.id, siteId: syd, organisationId: orgId, siteRole: SiteRole.STAFF, grantedBy: ownerId } });
    staffSyd = t.token({ sub: staff.id, orgId, orgType: OrgType.BUSINESS_MULTI, siteId: syd, siteRole: SiteRole.STAFF });

    const plan = await prisma.subscriptionPlan.upsert({
      where: { name: ENTERPRISE_PLAN_NAME },
      create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: 'COMPLETE', scope: 'MULTI' },
      update: {},
    });
    const ent = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, region: 'AU' });
    await prisma.orgSubscription.create({ data: { organisationId: ent.id, planId: plan.id, status: 'ACTIVE' } });
    const viewer = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: viewer.id, organisationId: ent.id, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN } });
    viewOnly = t.token({ sub: viewer.id, orgId: ent.id, orgType: OrgType.BUSINESS_MULTI, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN });
    const entOwner = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: entOwner.id, organisationId: ent.id, enterpriseRole: EnterpriseRole.SUPER_ADMIN } });
    outsider = t.token({ sub: entOwner.id, orgId: ent.id, orgType: OrgType.BUSINESS_MULTI, enterpriseRole: EnterpriseRole.SUPER_ADMIN });
    const charityOrg = await createOrganisation(prisma, { organizationType: OrgType.CHARITY_SINGLE });
    charity = t.token({ sub: (await createUser(prisma)).id, orgId: charityOrg.id, orgType: OrgType.CHARITY_SINGLE });
    await Promise.all([mel, syd].map((id) => markets.invalidateSite(id)));
  });


  it('bulk: rows are published or refused one by one; errors carry the row index and code (partial success)', async () => {
    const bag = await product();
    const sandwich = await product({ kind: 'ITEM', name: 'Chicken Sandwich', categoryKey: 'SANDWICHES_WRAPS', storage: 'CHILLED', allergens: ['GLUTEN'], referencePriceMinor: 900, saverPriceMinor: 450 });
    const tracked = await product({ name: 'Croissants' });
    await t.prisma.stockBalance.create({ data: { productId: (await t.prisma.product.findUniqueOrThrow({ where: { publicId: tracked } })).id, siteId: mel, onHandUnits: 2 } });
    await putSettings(mel, { collectionInstructions: 'Ask at the bakery counter.' }).expect(200);
    const body = {
      siteId: mel,
      ...WINDOW,
      items: [
        ROW(bag),
        ROW(sandwich, { saverPriceMinor: 900, referencePriceMinor: 900 }), // R-LST-01
        ROW(sandwich, { referencePriceMinor: 900, saverPriceMinor: 450, foodDateType: 'USE_BY', foodDate: '2026-11-30', quantityTotal: 3 }),
        ROW(tracked, { quantityTotal: 5 }), // only 2 in stock
        ROW('ck_missing_product'),
        ROW(bag, { quantityTotal: 1000 }),
      ],
      ...DECL,
    };
    const res = await bulk(body).expect(200);
    expect(res.body.created.map((l: { name: string; quantityTotal: number; status: string }) => [l.name, l.quantityTotal, l.status])).toEqual([
      ['Bakery Bag', 4, 'LIVE'],
      ['Chicken Sandwich', 3, 'LIVE'],
    ]);
    expect(res.body.created[0]).toMatchObject({ instructions: 'Ask at the bakery counter.', collectionStart: '2026-11-30T05:00:00.000Z', foodDate: '2026-12-01' });
    expect(res.body.errors.map((e: { index: number; code: string }) => [e.index, e.code])).toEqual([
      [1, 'SAVERS_INVALID_PRICE'],
      [3, 'SAVERS_INSUFFICIENT_STOCK'],
      [4, 'NOT_FOUND'],
      [5, 'SAVERS_INVALID_QUANTITY'],
    ]);
    // A failed row leaves nothing behind: two listings, both published with a declaration.
    expect(await t.prisma.saversListing.count()).toBe(2);
    expect(await t.prisma.listingDeclaration.count({ where: { kind: 'PUBLISH' } })).toBe(2);
    expect(t.listingsQueue.scheduled).toHaveLength(2);
    recordFixture('business/listings-bulk.json', { ...body, siteId: '<siteId>', items: body.items.map((i) => ({ ...i, productId: '<productId>' })) }, 'request');
    recordFixture(
      'business/listings-bulk.json',
      { created: res.body.created.map((l: Record<string, unknown>) => ({ ...l, id: '<listingId>', siteId: '<siteId>', productId: '<productId>' })), errors: res.body.errors },
      'response200',
    );

    // Retry with the same key and body → the same result, nothing new; other body → 409.
    const again = await bulk(body).expect(200);
    expect(again.body.created.map((l: { id: string }) => l.id)).toEqual(res.body.created.map((l: { id: string }) => l.id));
    expect(again.body.errors).toEqual(res.body.errors);
    expect(await t.prisma.saversListing.count()).toBe(2);
    expect((await bulk({ ...body, items: [ROW(bag)] }).expect(409)).body.code).toBe('SAVERS_IDEMPOTENCY_CONFLICT');
  });

  it('bulk: a crashed run is resumed by a retry, never listing a row twice; a running one is 409', async () => {
    const bag = await product();
    const body = { siteId: mel, ...WINDOW, items: [ROW(bag), ROW(bag, { quantityTotal: 2 })], ...DECL };
    const first = await bulk(body).expect(200);
    const req = await t.prisma.saversBulkListingRequest.findFirstOrThrow();
    // Pretend the process died after row 0: RUNNING, only row 0 stored.
    const row0 = (req.result as Record<string, unknown>)['0'];
    await t.prisma.saversListing.deleteMany({ where: { publicId: first.body.created[1].id } });
    await t.prisma.saversBulkListingRequest.update({ where: { id: req.id }, data: { status: 'RUNNING', result: { 0: row0 } as never } });
    await bulk(body).expect(409); // still fresh: someone may be processing it
    t.clock.at = new Date(NOW.getTime() + 11 * 60 * 1000);
    await t.prisma.$executeRaw`UPDATE "savers_bulk_listing_requests" SET "updatedAt" = ${new Date(NOW.getTime() - 60_000)} WHERE "id" = ${req.id}`;
    const resumed = await bulk(body).expect(200);
    expect(resumed.body.created.map((l: { quantityTotal: number }) => l.quantityTotal)).toEqual([4, 2]);
    expect(resumed.body.created[0].id).toBe(first.body.created[0].id);
    expect(await t.prisma.saversListing.count()).toBe(2);
  });

  it('bulk: whole-request refusals and security', async () => {
    const bag = await product();
    const body = { siteId: mel, ...WINDOW, items: [ROW(bag)], ...DECL };
    await bulk(body, owner, null).expect(400);
    await bulk(body, owner, 'nope').expect(400);
    expect((await bulk({ ...body, declarationAccepted: false }).expect(400)).body.code).toBe('SAVERS_DECLARATION_REQUIRED');
    expect((await bulk({ ...body, termsVersion: 'old' }).expect(400)).body.code).toBe('SAVERS_TERMS_REQUIRED');
    await bulk({ ...body, items: [] }).expect(400);
    await bulk({ ...body, items: Array.from({ length: 51 }, () => ROW(bag)) }).expect(400);
    // Sydney is not selected for Savers: nothing is created, the key can be used again.
    expect((await bulk({ ...body, siteId: syd }, owner).expect(403)).body.code).toBe('SAVERS_NOT_ACTIVATED');
    expect(await t.prisma.saversBulkListingRequest.count()).toBe(0);
    await bulk(body, outsider).expect(404);
    await bulk(body, staffSyd).expect(404);
    await bulk(body, charity).expect(404);
    await bulk(body, viewOnly).expect(404);
    expect(await t.prisma.saversListing.count()).toBe(0);
  });

  it('site defaults: fall back to the site (Connect columns never written), saved values prefill, warnings use Savers hours', async () => {
    const before = await settings(mel).expect(200);
    expect(before.body).toEqual({
      siteId: mel,
      siteTimezone: 'Australia/Melbourne',
      defaultWindowStartLocal: '15:00',
      defaultWindowEndLocal: '19:00',
      collectionInstructions: 'Front counter.',
      collectionHours: { days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], start: '15:00', end: '19:00' },
      updatedAt: null,
    });
    const saved = await putSettings(mel, {
      defaultWindowStartLocal: '16:00',
      defaultWindowEndLocal: '18:00',
      collectionInstructions: 'Collect at the side door.',
      collectionHours: { days: ['SAT'], start: '09:00', end: '12:00' },
    }).expect(200);
    expect(saved.body).toMatchObject({
      defaultWindowStartLocal: '16:00',
      defaultWindowEndLocal: '18:00',
      collectionInstructions: 'Collect at the side door.',
      collectionHours: { days: ['SAT'], start: '09:00', end: '12:00' },
      updatedAt: expect.any(String),
    });
    recordFixture('business/site-settings.json', { defaultWindowStartLocal: '16:00', defaultWindowEndLocal: '18:00', collectionInstructions: 'Collect at the side door.', collectionHours: { days: ['SAT'], start: '09:00', end: '12:00' } }, 'request');
    recordFixture('business/site-settings.json', { ...saved.body, siteId: '<siteId>', updatedAt: '<iso>' }, 'response200');
    const site = await t.prisma.site.findUniqueOrThrow({ where: { id: mel } });
    expect(site).toMatchObject({ collectionStartTime: '15:00', collectionEndTime: '19:00', collectionInstructions: 'Front counter.', collectionDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'] });

    // Monday 16:00–18:00 is outside the Savers hours (Saturday mornings) → warning.
    const bag = await product();
    const res = await bulk({ siteId: mel, ...WINDOW, items: [ROW(bag)], ...DECL }).expect(200);
    expect(res.body.created[0]).toMatchObject({ warnings: ['OUTSIDE_COLLECTION_HOURS'], instructions: 'Collect at the side door.' });

    // Partial update keeps the rest; null clears back to the site.
    const partial = await putSettings(mel, { collectionHours: null, defaultWindowStartLocal: null }).expect(200);
    expect(partial.body).toMatchObject({ defaultWindowStartLocal: '15:00', defaultWindowEndLocal: '18:00', collectionHours: { days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], start: '15:00', end: '19:00' } });
  });

  it('site defaults: who can read and write; validation', async () => {
    await settings(mel, staffSyd).expect(404);
    await settings(syd, staffSyd).expect(200);
    await putSettings(syd, { collectionInstructions: 'x' }, staffSyd).expect(400); // STAFF: site admin or above only
    await settings(mel, outsider).expect(404);
    await putSettings(mel, { collectionInstructions: 'x' }, outsider).expect(404);
    await settings(mel, charity).expect(404);
    await settings(999999).expect(404);
    await putSettings(mel, { defaultWindowStartLocal: '4pm' }).expect(400);
    await putSettings(mel, { collectionHours: { days: ['MON'], start: '18:00', end: '09:00' } }).expect(400);
    await putSettings(mel, { collectionHours: { days: ['MONDAY'], start: '08:00', end: '09:00' } }).expect(400);
    await putSettings(mel, { collectionInstructions: 'x'.repeat(501) }).expect(400);
    await putSettings(mel, { unknown: 1 }).expect(400);
    // A site admin of Sydney can write Sydney.
    const admin = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: admin.id, organisationId: orgId } });
    await t.prisma.siteAccess.create({ data: { userId: admin.id, siteId: syd, organisationId: orgId, siteRole: SiteRole.SITE_ADMIN, grantedBy: ownerId } });
    const adminSyd = t.token({ sub: admin.id, orgId, orgType: OrgType.BUSINESS_MULTI, siteId: syd, siteRole: SiteRole.SITE_ADMIN });
    await putSettings(syd, { collectionInstructions: 'Sydney back door.' }, adminSyd).expect(200);
    await putSettings(mel, { collectionInstructions: 'x' }, adminSyd).expect(404);
  });

  it('image library: a standard image per category in the taxonomy', async () => {
    const res = await http().get(`/api/v1/savers/taxonomy?siteId=${mel}`).set(as(owner)).expect(200);
    expect(res.body.standardImages).toHaveLength(9);
    expect(res.body.standardImages[1]).toEqual({ categoryKey: 'BAKERY', url: expect.stringMatching(/^https:\/\/.+\/savers\/standard-images\/bakery\.jpg$/) });
  });
});
