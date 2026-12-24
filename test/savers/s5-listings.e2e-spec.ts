import { ModuleKey, OrgRole, PauseReason, SaversActivationStatus } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { ListingsService } from '../../src/modules/savers/listings/listings.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { createSaversApp, EnterpriseRole, OrgType, SaversTestApp, SiteRole } from './utils/savers-app';
import { recordFixture } from './utils/contract-fixtures';

/** Monday 30 Nov 2026, 11:00 in Melbourne (AEDT, +11). */
const NOW = new Date('2026-11-30T00:00:00Z');
const MEL_SITE = {
  marketCode: 'AU',
  latitude: -37.81,
  longitude: 144.96,
  timezone: 'Australia/Melbourne',
  postcode: '3000',
  collectionDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
  collectionStartTime: '15:00',
  collectionEndTime: '17:00',
  collectionInstructions: 'Front counter.',
};

/** CONTRACT B.3 create body: a sandwich, collected 15:00–17:00 local today, use-by tomorrow. */
const ITEM = (siteId: number, over: Record<string, unknown> = {}) => ({
  siteId,
  kind: 'ITEM',
  name: 'Chicken Sandwich',
  description: 'Fresh chicken, salad and mayo on a crusty roll.',
  categoryKey: 'SANDWICHES_WRAPS',
  foodType: 'READY_TO_EAT',
  imageUrl: null,
  allergens: ['GLUTEN', 'EGG'],
  mayContainAllergens: false,
  dietary: [],
  typicalContents: [],
  storage: 'CHILLED',
  instructions: 'Keep chilled. Collect at the front counter.',
  referencePriceMinor: 900,
  saverPriceMinor: 450,
  quantityTotal: 10,
  maxPerCustomer: null,
  availableFrom: '2026-11-30T00:00:00Z',
  collectionStart: '2026-11-30T04:00:00Z',
  collectionEnd: '2026-11-30T06:00:00Z',
  foodDateType: 'USE_BY',
  foodDate: '2026-12-01',
  foodDateTime: null,
  batchNumber: null,
  ...over,
});

describe('S5 listings over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let mel: number;
  let syd: number;
  let otherOrgSite: number;
  let ownerId: number;
  let owner: string;
  let staffSyd: string;
  let viewOnly: string;
  let outsider: string;
  let charity: string;
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const create = (body: Record<string, unknown>, token = owner) => http().post('/api/v1/savers/listings').set(as(token)).send(body);
  const publish = (id: string, body: Record<string, unknown> = { declarationAccepted: true, termsVersion: SAVERS_TERMS_VERSION }, token = owner) =>
    http().post(`/api/v1/savers/listings/${id}/publish`).set(as(token)).send(body);
  const patch = (id: string, body: Record<string, unknown>, token = owner) => http().patch(`/api/v1/savers/listings/${id}`).set(as(token)).send(body);
  const action = (id: string, name: string, token = owner) => http().post(`/api/v1/savers/listings/${id}/${name}`).set(as(token)).send({});
  const get = (id: string, token = owner) => http().get(`/api/v1/savers/listings/${id}`).set(as(token));
  const draft = async (over: Record<string, unknown> = {}, siteId = mel) => (await create(ITEM(siteId, over)).expect(201)).body;
  const live = async (over: Record<string, unknown> = {}) => {
    const d = await draft(over);
    return (await publish(d.id).expect(200)).body;
  };
  const markets = () => t.app.get(MarketSettingsService);

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  /** An activated business (current terms, payouts verified) selling at Melbourne; Sydney is not selected. */
  beforeEach(async () => {
    t.clock.at = NOW;
    t.notifier.sent = [];
    t.listingsQueue.scheduled = [];
    t.realtime.events = [];
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    await markets().invalidateMarket('AU');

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

    const ownerUser = await createUser(prisma);
    ownerId = ownerUser.id;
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
    otherOrgSite = (await createSite(prisma, ent.id, MEL_SITE)).id;
    const entOwner = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: entOwner.id, organisationId: ent.id, enterpriseRole: EnterpriseRole.SUPER_ADMIN } });
    outsider = t.token({ sub: entOwner.id, orgId: ent.id, orgType: OrgType.BUSINESS_MULTI, enterpriseRole: EnterpriseRole.SUPER_ADMIN });

    const charityOrg = await createOrganisation(prisma, { organizationType: OrgType.CHARITY_SINGLE });
    charity = t.token({ sub: (await createUser(prisma)).id, orgId: charityOrg.id, orgType: OrgType.CHARITY_SINGLE });
    await Promise.all([mel, syd, otherOrgSite].map((id) => markets().invalidateSite(id)));
  });

  it('estimate: saving, % and "you receive about" (SPEC §5.3)', async () => {
    const res = await http()
      .post('/api/v1/savers/listings/estimate')
      .set(as(owner))
      .send({ siteId: mel, kind: 'ITEM', referencePriceMinor: 900, saverPriceMinor: 450 })
      .expect(200);
    // fee 450 × 1.75% + 30 = 37.875 → 38; (450 − 37.875) × 80% = 329.7 → 330
    expect(res.body).toEqual({ savingMinor: 450, savingPct: 50, estimatedBusinessShareMinor: 330, commissionBps: 2000, estimatedFeeMinor: 38 });
    recordFixture('business/listings-estimate.json', { siteId: '<siteId>', kind: 'ITEM', referencePriceMinor: 900, saverPriceMinor: 450 }, 'request');
    recordFixture('business/listings-estimate.json', res.body, 'response200');
    expect(await t.prisma.saversListing.count()).toBe(0);
  });

  describe('draft (POST /savers/listings)', () => {
    it('creates a DRAFT with counts, snapshot classification and a CREATED event', async () => {
      const group = await t.prisma.enterpriseGroup.create({ data: { organisationId: orgId, name: 'Victoria' } });
      await t.prisma.groupSite.create({ data: { groupId: group.id, siteId: mel, organisationId: orgId, assignedBy: ownerId } });
      const body = await draft();
      expect(body).toMatchObject({
        siteId: mel,
        status: 'DRAFT',
        derivedStatus: 'DRAFT',
        quantityTotal: 10,
        sold: 0,
        reserved: 0,
        withdrawn: 0,
        remaining: 10,
        savingMinor: 450,
        savingPct: 50,
        currency: 'AUD',
        foodDate: '2026-12-01',
        foodDateTime: null,
        warnings: [],
        version: 0,
        productId: null,
      });
      const row = await t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: body.id } });
      expect(row).toMatchObject({ snapshotGroupId: group.id, snapshotClusterId: null, rootListingId: row.id, createdByUserId: ownerId });
      expect((await t.prisma.listingEvent.findMany({ where: { listingId: row.id } })).map((e) => e.type)).toEqual(['CREATED']);
    });

    it.each([
      ['R-LST-01 saver ≥ reference', { saverPriceMinor: 900 }, 400, 'SAVERS_INVALID_PRICE'],
      ['R-LST-01 saver 0', { saverPriceMinor: 0 }, 400, 'SAVERS_INVALID_PRICE'],
      ['R-LST-02 quantity 0', { quantityTotal: 0 }, 400, 'SAVERS_INVALID_QUANTITY'],
      ['R-LST-02 quantity 1000', { quantityTotal: 1000 }, 400, 'SAVERS_INVALID_QUANTITY'],
      ['R-LST-03 end before start', { collectionEnd: '2026-11-30T03:00:00Z' }, 400, 'SAVERS_INVALID_WINDOW'],
      ['R-LST-03 starts before available', { availableFrom: '2026-11-30T05:00:00Z' }, 400, 'SAVERS_INVALID_WINDOW'],
      ['R-LST-03 window over 24 h', { collectionEnd: '2026-12-01T04:01:00Z', foodDate: '2026-12-02' }, 400, 'SAVERS_INVALID_WINDOW'],
      ['R-LST-04 use-by time before window end', { foodDate: '2026-11-30', foodDateTime: '16:30' }, 400, 'SAVERS_WINDOW_AFTER_USE_BY'],
      ['R-LST-04 no-time rule: 23:59 local, window to 00:30', { foodDate: '2026-11-30', collectionStart: '2026-11-30T12:00:00Z', collectionEnd: '2026-11-30T13:30:00Z' }, 400, 'SAVERS_WINDOW_AFTER_USE_BY'],
      ['item without an allergen answer', { allergens: undefined }, 400, undefined],
      ['MIXED is only for bags', { foodType: 'MIXED' }, 400, undefined],
      ['unknown allergen', { allergens: ['PLUTONIUM'] }, 400, undefined],
      ['bad foodDateTime', { foodDateTime: '4pm' }, 400, undefined],
    ])('%s', async (_label, over, status, code) => {
      const res = await create(ITEM(mel, over)).expect(status);
      if (code) expect(res.body.code).toBe(code);
      expect(await t.prisma.saversListing.count()).toBe(0);
    });

    it('R-LST-04 no-time rule allows a window up to 23:59 local on the use-by date', async () => {
      await create(ITEM(mel, { foodDate: '2026-11-30', collectionStart: '2026-11-30T11:00:00Z', collectionEnd: '2026-11-30T12:59:00Z' })).expect(201);
      // best-before in the past is allowed (AU) and disclosed to consumers
      await create(ITEM(mel, { foodDateType: 'BEST_BEFORE', foodDate: '2026-11-28' })).expect(201);
    });

    it('R-LST-06 the market minimum discount applies when set', async () => {
      await t.prisma.marketSettingVersion.updateMany({ data: { minItemDiscountBps: 6000 } });
      await markets().invalidateMarket('AU');
      expect((await create(ITEM(mel)).expect(400)).body.code).toBe('SAVERS_DISCOUNT_TOO_LOW');
      await create(ITEM(mel, { saverPriceMinor: 360 })).expect(201);
    });

    it('a window outside the site collection hours only warns', async () => {
      const body = await draft({ collectionStart: '2026-11-30T07:00:00Z', collectionEnd: '2026-11-30T08:00:00Z' });
      expect(body.warnings).toEqual(['OUTSIDE_COLLECTION_HOURS']);
    });

    it('own category name: draft → saved product → next listing; dropped when the category changes', async () => {
      const d = await draft({ categoryKey: 'OTHER', customCategory: ' Baby food ', saveAsProduct: true });
      expect(d.customCategory).toBe('Baby food');
      const live = await publish(d.id).expect(200);
      expect(live.body).toMatchObject({ categoryKey: 'OTHER', customCategory: 'Baby food' });
      const product = await t.prisma.product.findFirstOrThrow({ where: { organisationId: orgId } });
      expect(product.customCategory).toBe('Baby food');
      const next = await draft({ productId: product.publicId, categoryKey: 'OTHER' });
      expect(next.customCategory).toBe('Baby food');
      const other = await draft({ productId: product.publicId, categoryKey: 'BAKERY' });
      expect(other.customCategory).toBeNull();
    });

    it('from a saved product: its details fill fields left out', async () => {
      const product = await t.prisma.product.create({
        data: {
          organisationId: orgId,
          scope: 'ORG',
          kind: 'BAG',
          name: 'Bakery Bag',
          description: 'Bread and pastries.',
          categoryKey: 'BAKERY',
          foodType: 'MIXED',
          storage: 'AMBIENT',
          mayContainAllergens: true,
          typicalContents: ['Bread'],
          defaultReferencePriceMinor: 2400,
          defaultSaverPriceMinor: 800,
          createdByUserId: ownerId,
        },
      });
      const res = await create({
        siteId: mel,
        productId: product.publicId,
        kind: 'BAG',
        quantityTotal: 5,
        collectionStart: '2026-11-30T04:00:00Z',
        collectionEnd: '2026-11-30T06:00:00Z',
        foodDateType: 'BEST_BEFORE',
        foodDate: '2026-12-01',
      }).expect(201);
      expect(res.body).toMatchObject({
        productId: product.publicId,
        name: 'Bakery Bag',
        foodType: 'MIXED',
        mayContainAllergens: true,
        typicalContents: ['Bread'],
        referencePriceMinor: 2400,
        saverPriceMinor: 800,
        savingPct: 67,
      });
      await create({ siteId: mel, productId: product.publicId, kind: 'ITEM', quantityTotal: 5 }).expect(400);
    });
  });

  describe('publish (R-LST-07, R-LST-10)', () => {
    it('LIVE now: declaration, location, outbox savers.listing.published, scheduled jobs, socket emit', async () => {
      const d = await draft();
      recordFixture('business/listing.json', d, 'create201Draft');
      const res = await publish(d.id).expect(200);
      expect(res.body).toMatchObject({ status: 'LIVE', derivedStatus: 'LIVE', version: 1, publishedAt: NOW.toISOString() });
      recordFixture('business/listing.json', res.body, 'publish200Live');

      const row = await t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: d.id } });
      const decl = await t.prisma.listingDeclaration.findMany({ where: { listingId: row.id } });
      expect(decl).toEqual([expect.objectContaining({ userId: ownerId, kind: 'PUBLISH', termsVersion: SAVERS_TERMS_VERSION })]);
      const [loc] = await t.prisma.$queryRaw<{ wkt: string }[]>`SELECT ST_AsText(location::geometry) AS wkt FROM savers_listings WHERE id = ${row.id}`;
      expect(loc.wkt).toBe('POINT(144.96 -37.81)');

      const outbox = await t.prisma.outboxEvent.findMany();
      expect(outbox).toHaveLength(1);
      expect(outbox[0]).toMatchObject({ type: 'savers.listing.published', aggregateId: d.id, status: 'PENDING' });
      expect(outbox[0].payload).toEqual({
        type: 'savers.listing.published',
        occurredAt: NOW.toISOString(),
        version: 1,
        data: {
          listingId: d.id,
          siteRef: `site_${mel}`,
          orgId,
          lat: -37.81,
          lng: 144.96,
          categoryKey: 'SANDWICHES_WRAPS',
          foodType: 'READY_TO_EAT',
          kind: 'ITEM',
          saverPriceMinor: 450,
          referencePriceMinor: 900,
          collectionStart: '2026-11-30T04:00:00.000Z',
          collectionEnd: '2026-11-30T06:00:00.000Z',
          siteTimezone: 'Australia/Melbourne',
          isRelist: false,
          isNewRetailer: true,
        },
      });
      expect(t.listingsQueue.scheduled).toEqual([{ id: row.id, availableFrom: NOW.toISOString(), collectionEnd: '2026-11-30T06:00:00.000Z' }]);
      expect(t.realtime.events).toEqual([{ siteId: mel, listingId: d.id, sold: 0, reserved: 0, remaining: 10, status: 'LIVE' }]);

      await publish(d.id).expect(409); // not a draft any more
      const second = await live();
      const payload = (await t.prisma.outboxEvent.findFirstOrThrow({ where: { aggregateId: second.id } })).payload as { data: { isNewRetailer: boolean } };
      expect(payload.data.isNewRetailer).toBe(false);
    });

    it('SCHEDULED when availableFrom is ahead; nothing goes to sv1 yet', async () => {
      const d = await draft({ availableFrom: '2026-11-30T03:00:00Z' });
      expect((await publish(d.id).expect(200)).body.status).toBe('SCHEDULED');
      expect(await t.prisma.outboxEvent.count()).toBe(0);
    });

    it('declaration not ticked, old terms version', async () => {
      const d = await draft();
      expect((await publish(d.id, { declarationAccepted: false, termsVersion: SAVERS_TERMS_VERSION }).expect(400)).body.code).toBe('SAVERS_DECLARATION_REQUIRED');
      expect((await publish(d.id, { declarationAccepted: true, termsVersion: 'savers-business-2025-01' }).expect(400)).body.code).toBe('SAVERS_TERMS_REQUIRED');
    });

    it.each([
      ['not activated', async (t: SaversTestApp, o: number) => t.prisma.saversActivation.deleteMany({ where: { organisationId: o } }), 403, 'SAVERS_NOT_ACTIVATED'],
      ['suspended', async (t: SaversTestApp, o: number) => t.prisma.saversActivation.updateMany({ where: { organisationId: o }, data: { saversSuspendedAt: NOW } }), 403, 'SAVERS_NOT_ACTIVATED'],
      ['terms changed since activation', async (t: SaversTestApp, o: number) => t.prisma.saversActivation.updateMany({ where: { organisationId: o }, data: { termsVersion: 'savers-business-2025-01' } }), 400, 'SAVERS_TERMS_REQUIRED'],
      ['site not selected in B00', async (t: SaversTestApp) => t.prisma.saversSite.deleteMany(), 403, 'SAVERS_NOT_ACTIVATED'],
      ['module switched off', async (t: SaversTestApp, o: number) => t.prisma.orgModule.updateMany({ where: { organisationId: o }, data: { enabled: false } }), 403, 'SAVERS_MODULE_OFF'],
      ['payout account not ready', async (t: SaversTestApp, o: number) => t.prisma.payoutAccount.updateMany({ where: { organisationId: o }, data: { payoutsEnabled: false } }), 409, 'SAVERS_PAYOUT_NOT_READY'],
    ])('R-LST-10: %s', async (_label, breakIt, status, code) => {
      const d = await draft();
      await breakIt(t, orgId);
      expect((await publish(d.id).expect(status)).body.code).toBe(code);
      expect((await get(d.id).expect(200)).body.status).toBe('DRAFT');
    });

    it('R-LST-10: market not live (draft market)', async () => {
      const d = await draft();
      await t.prisma.site.update({ where: { id: mel }, data: { marketCode: 'NZ' } });
      await markets().invalidateSite(mel);
      expect((await publish(d.id).expect(409)).body.code).toBe('SAVERS_MARKET_NOT_LIVE');
    });

    it('a window that is already over cannot be published', async () => {
      const d = await draft();
      t.clock.at = new Date('2026-11-30T06:00:00Z');
      expect((await publish(d.id).expect(400)).body.code).toBe('SAVERS_INVALID_WINDOW');
    });

    it('Save for future listings creates a site product, linked and stamped as listed (R-PRD-01)', async () => {
      const d = await draft({ saveAsProduct: true });
      const res = await publish(d.id).expect(200);
      const product = await t.prisma.product.findFirstOrThrow({ where: { organisationId: orgId } });
      expect(product).toMatchObject({ scope: 'SITE', siteId: mel, name: 'Chicken Sandwich', defaultSaverPriceMinor: 450, allergens: ['GLUTEN', 'EGG'] });
      expect(product.lastListedAt?.toISOString()).toBe(NOW.toISOString());
      expect(res.body.productId).toBe(product.publicId);
      // untracked stock: allocation recorded, nothing limited
      expect(await t.prisma.stockAllocation.count({ where: { productId: product.id, units: 10 } })).toBe(1);
    });

    it('a tracked product cannot list more than is in stock', async () => {
      const product = await t.prisma.product.create({
        data: { organisationId: orgId, siteId: mel, scope: 'SITE', kind: 'ITEM', name: 'Yoghurt', description: 'Pot', categoryKey: 'DAIRY_EGGS', foodType: 'READY_TO_EAT', storage: 'CHILLED', createdByUserId: ownerId },
      });
      await t.prisma.stockBalance.create({ data: { productId: product.id, siteId: mel, onHandUnits: 6 } });
      const d = await draft({ productId: product.publicId, allergens: ['MILK'] });
      expect((await publish(d.id).expect(409)).body.code).toBe('SAVERS_INSUFFICIENT_STOCK');
      const ok = await draft({ productId: product.publicId, allergens: ['MILK'], quantityTotal: 6 });
      await publish(ok.id).expect(200);
    });
  });

  describe('list (B09)', () => {
    it('tabs and pagination', async () => {
      const a = await live();
      const b = await live({ name: 'Second' });
      const s = await draft({ availableFrom: '2026-11-30T03:00:00Z' });
      await publish(s.id).expect(200);
      const d = await draft({ name: 'Unpublished' });
      const tab = async (name: string, extra = '') =>
        (await http().get(`/api/v1/savers/listings?siteId=${mel}&tab=${name}${extra}`).set(as(owner)).expect(200)).body;

      const active = await tab('ACTIVE', '&pageSize=1');
      recordFixture('business/listings-list.json', active, 'response200Active');
      expect(active.pagination).toEqual({ page: 1, pageSize: 1, total: 2, totalPages: 2 });
      expect([a.id, b.id]).toContain(active.rows[0].id);
      expect((await tab('SCHEDULED')).rows.map((r: { id: string }) => r.id)).toEqual([s.id]);
      expect((await tab('DRAFT')).rows.map((r: { id: string }) => r.id)).toEqual([d.id]);
      expect((await tab('ENDED')).rows).toEqual([]);
      expect(active.rows[0]).toEqual({
        id: expect.any(String),
        siteId: mel,
        kind: 'ITEM',
        name: expect.any(String),
        imageUrl: null,
        categoryKey: 'SANDWICHES_WRAPS',
        customCategory: null,
        referencePriceMinor: 900,
        saverPriceMinor: 450,
        currency: 'AUD',
        quantityTotal: 10,
        sold: 0,
        reserved: 0,
        withdrawn: 0,
        remaining: 10,
        availableFrom: '2026-11-30T00:00:00.000Z',
        collectionStart: '2026-11-30T04:00:00.000Z',
        collectionEnd: '2026-11-30T06:00:00.000Z',
        status: 'LIVE',
        derivedStatus: 'LIVE',
        pausedReason: null,
        version: 1,
        awaitingConfirmation: false,
      });
      await http().get('/api/v1/savers/listings?tab=NOPE').set(as(owner)).expect(400);
    });
  });

  describe('edit (B10, R-LST-30)', () => {
    it('price and quantity; anything else is refused once published', async () => {
      const l = await live();
      const res = await patch(l.id, { version: 1, saverPriceMinor: 400, quantityTotal: 12 }).expect(200);
      expect(res.body).toMatchObject({ saverPriceMinor: 400, quantityTotal: 12, remaining: 12, version: 2 });
      recordFixture('business/listing.json', res.body, 'patch200Published');
      await patch(l.id, { version: 2, name: 'Renamed' }).expect(400);
      expect((await patch(l.id, { version: 2, saverPriceMinor: 900 }).expect(400)).body.code).toBe('SAVERS_INVALID_PRICE');
      const events = await t.prisma.listingEvent.findMany({ where: { type: 'UPDATED' } });
      expect(events.map((e) => [e.before, e.after])).toEqual([[{ saverPriceMinor: 450, quantityTotal: 10 }, { saverPriceMinor: 400, quantityTotal: 12 }]]);
    });

    it('two saves with the same version: one wins, the other gets SAVERS_VERSION_CONFLICT', async () => {
      const l = await live();
      const [a, b] = await Promise.all([patch(l.id, { version: 1, quantityTotal: 11 }), patch(l.id, { version: 1, quantityTotal: 9 })]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      expect([a, b].find((r) => r.status === 409)?.body.code).toBe('SAVERS_VERSION_CONFLICT');
      expect((await get(l.id)).body.version).toBe(2);
    });

    it('never below sold + reserved; down to it → SOLD_OUT; back up → LIVE and outbox restocked', async () => {
      const l = await live();
      await t.prisma.saversListing.update({ where: { publicId: l.id }, data: { quantitySold: 3, quantityReserved: 2 } });
      const low = await patch(l.id, { version: 1, quantityTotal: 4 }).expect(400);
      expect(low.body).toMatchObject({ code: 'SAVERS_QTY_BELOW_COMMITTED', details: { minimum: 5 } });

      expect((await patch(l.id, { version: 1, quantityTotal: 5 }).expect(200)).body).toMatchObject({ status: 'SOLD_OUT', remaining: 0 });
      const back = await patch(l.id, { version: 2, quantityTotal: 8 }).expect(200);
      expect(back.body).toMatchObject({ status: 'LIVE', derivedStatus: 'PARTIALLY_SOLD', remaining: 3 });
      expect((await t.prisma.outboxEvent.findMany({ orderBy: { id: 'asc' } })).map((e) => e.type)).toEqual([
        'savers.listing.published',
        'savers.listing.restocked',
      ]);
    });

    it('a draft can change any field, still validated', async () => {
      const d = await draft();
      const res = await patch(d.id, { version: 0, collectionStart: '2026-12-01T04:00:00Z', collectionEnd: '2026-12-01T06:00:00Z', foodDate: '2026-12-02' }).expect(200);
      expect(res.body).toMatchObject({ collectionStart: '2026-12-01T04:00:00.000Z', foodDate: '2026-12-02', version: 1 });
      expect((await patch(d.id, { version: 1, foodDate: '2026-11-30', foodDateTime: '12:00' }).expect(400)).body.code).toBe('SAVERS_WINDOW_AFTER_USE_BY');
    });

    it('R-LST-10 applies to edits of published listings', async () => {
      const l = await live();
      await t.prisma.payoutAccount.updateMany({ data: { payoutsEnabled: false } });
      expect((await patch(l.id, { version: 1, quantityTotal: 11 }).expect(409)).body.code).toBe('SAVERS_PAYOUT_NOT_READY');
    });
  });

  describe('pause / resume (R-LST-31)', () => {
    it('pause hides it; resume re-checks and goes back to LIVE without a second published event', async () => {
      const l = await live();
      expect((await action(l.id, 'pause').expect(200)).body).toMatchObject({ status: 'PAUSED', pausedReason: 'BUSINESS' });
      expect((await action(l.id, 'resume').expect(200)).body).toMatchObject({ status: 'LIVE', pausedReason: null });
      expect(await t.prisma.outboxEvent.count()).toBe(1);
      await action(l.id, 'resume').expect(409);
    });

    it('resume re-checks the window and the use-by', async () => {
      const l = await live();
      await action(l.id, 'pause').expect(200);
      t.clock.at = new Date('2026-11-30T06:00:00Z');
      expect((await action(l.id, 'resume').expect(400)).body.code).toBe('SAVERS_INVALID_WINDOW');
    });

    it('ListingsService.pause: stronger reasons win; a listing Saveful paused cannot be resumed by the business', async () => {
      const l = await live();
      const row = await t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: l.id } });
      const service = t.app.get(ListingsService);
      await service.pause(row.id, PauseReason.BUSINESS, { type: 'USER', userId: ownerId });
      await service.pause(row.id, PauseReason.ADMIN_SUSPENDED, { type: 'ADMIN', userId: null });
      await service.pause(row.id, PauseReason.BUSINESS, { type: 'USER', userId: ownerId });
      expect((await get(l.id)).body.pausedReason).toBe('ADMIN_SUSPENDED');
      await action(l.id, 'resume').expect(403);
      await service.resume(row.id, { type: 'ADMIN', userId: null });
      expect((await get(l.id)).body.status).toBe('LIVE');
    });
  });

  describe('withdraw unsold (R-LST-32) and duplicate', () => {
    it('nothing sold → WITHDRAWN; withdrawn absorbs the units; stock movement written', async () => {
      const l = await live();
      const res = await action(l.id, 'withdraw-unsold').expect(200);
      expect(res.body).toMatchObject({ status: 'WITHDRAWN', quantityTotal: 10, withdrawn: 10, remaining: 0 });
      const moves = await t.prisma.stockMovement.findMany({ where: { refId: l.id } });
      expect(moves).toEqual([expect.objectContaining({ type: 'WITHDRAWN', units: -10, siteId: mel })]);
      await action(l.id, 'withdraw-unsold').expect(409);
    });

    it('some sold or reserved → ENDED; reservations are kept', async () => {
      const l = await live();
      await t.prisma.saversListing.update({ where: { publicId: l.id }, data: { quantitySold: 2, quantityReserved: 1 } });
      expect((await action(l.id, 'withdraw-unsold').expect(200)).body).toMatchObject({ status: 'ENDED', sold: 2, reserved: 1, withdrawn: 7, remaining: 0 });
    });

    it('duplicate copies into a new draft', async () => {
      const l = await live();
      const res = await action(l.id, 'duplicate').expect(201);
      expect(res.body).toMatchObject({ status: 'DRAFT', name: 'Chicken Sandwich', quantityTotal: 10, version: 0, saveAsProduct: false });
      expect(res.body.id).not.toBe(l.id);
    });
  });

  describe('who may do what (R-PERM)', () => {
    it('staff list at their own site only; view-only reads; other organisations and charities get 404', async () => {
      await create(ITEM(syd), staffSyd).expect(201);
      expect((await create(ITEM(mel), staffSyd).expect(404)).body.code).toBe('SAVERS_FORBIDDEN_SITE');
      const l = await live();
      await get(l.id, staffSyd).expect(404);
      await get(l.id, outsider).expect(404);
      await action(l.id, 'pause', outsider).expect(404);
      await get(l.id, charity).expect(404);
      expect((await create(ITEM(otherOrgSite), owner).expect(404)).body.code).toBe('SAVERS_FORBIDDEN_SITE');
      expect((await create(ITEM(otherOrgSite), viewOnly).expect(403)).body.code).toBe('SAVERS_VIEW_ONLY');
    });
  });
});
