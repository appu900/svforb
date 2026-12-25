/**
 * npm run sell-more:dev-fixtures — LOCAL TEST DB ONLY (assert-test-db refuses anything else). EMPTIES that database first.
 *
 * The client's own examples (docs/savers/sell-more/TESTING.md §5), so every screen can be tried by hand. Everything after
 * the approvals is done through the real API with the clock set back, so the data is what the app itself would have made.
 * Dates count from today: run it again when the listings have ended. Pushes and emails are only recorded, never sent.
 */
import '../test/setup-env';
import { BillingCycle, BillingModule, ModuleKey, OrgRole, OrgType, PlanScope, SellMoreBusinessType, SiteRole, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { SaversTestApp } from '../test/savers/utils/savers-app';
import { TERMS, TestBusiness, adminToken, api, approve, buyBody, confirmedOrder, createSellMoreApp, finishedOrder, offerBody, publishedListing, resetSellMore, runJob, sendNotices, setNow, tokenFor, yoghurt } from '../test/sell-more/utils/sell-more-app';
import { createSite, createUser, truncateTables } from '../test/utils/db';

const PASSWORD = 'SellMore!2026';
const DOMAIN = 'sellmore.test';
/** The account of `prisma/dev-fixtures.ts`, with its usual password: approved to sell and to buy, on an active plan. */
const DEV = { email: 'au@dev.local', password: 'Test1234!' };
const TZ = 'Australia/Melbourne';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const BUSINESSES = {
  dairy: { name: 'Fresh Valley Dairy', type: OrgType.BUSINESS_SINGLE, site: 'Dandenong', address: '12 Dairy Drive, Dandenong South VIC 3175', postcode: '3175', lat: -38.0203, lng: 145.2145 },
  greenleaf: { name: 'Green Leaf Catering', type: OrgType.BUSINESS_SINGLE, site: 'Port Melbourne', address: '80 Bay Street, Port Melbourne VIC 3207', postcode: '3207', lat: -37.8399, lng: 144.9423 },
  harbour: { name: 'Harbour Wholesale', type: OrgType.BUSINESS_SINGLE, site: 'Footscray', address: '5 Dock Road, Footscray VIC 3011', postcode: '3011', lat: -37.8, lng: 144.9 },
  northside: { name: 'Northside Foodservice', type: OrgType.BUSINESS_SINGLE, site: 'Preston', address: '200 High Street, Preston VIC 3072', postcode: '3072', lat: -37.7419, lng: 145.0009 },
  grower: { name: 'Goulburn Orchards', type: OrgType.FARMER_PRODUCER, site: 'Shepparton', address: '1 Orchard Lane, Shepparton VIC 3630', postcode: '3630', lat: -36.3805, lng: 145.3987 },
  pending: { name: 'Bayside Bakers', type: OrgType.BUSINESS_SINGLE, site: 'Brighton', address: '9 Church Street, Brighton VIC 3186', postcode: '3186', lat: -37.9134, lng: 144.9947 },
  suspended: { name: 'Closed Gate Foods', type: OrgType.BUSINESS_SINGLE, site: 'Altona', address: '3 Port Road, Altona VIC 3018', postcode: '3018', lat: -37.8676, lng: 144.8306 },
  cafe: { name: 'AU Test Cafe', type: OrgType.BUSINESS_SINGLE, site: 'South Melbourne', address: '35 Market Street, South Melbourne VIC 3205', postcode: '3205', lat: -37.8315, lng: 144.9603 },
} as const;
type Key = keyof typeof BUSINESSES;

const today = Date.now();
/** A moment `days` from now, at the same time of day. */
const at = (days: number, hours = 0) => new Date(today + days * DAY + hours * HOUR);
/** The date in Melbourne `days` from now. */
const date = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(at(days));

async function createBusiness(t: SaversTestApp, key: Key, passwordHash: string): Promise<TestBusiness> {
  const b = BUSINESSES[key];
  const org = await t.prisma.organisation.create({ data: { name: b.name, organizationType: b.type, address: b.address, region: 'AU', timezone: TZ } });
  const site = await createSite(t.prisma, org.id, {
    organisationName: b.site,
    name: b.site,
    address: b.address,
    postcode: b.postcode,
    marketCode: 'AU',
    state: 'VIC',
    timezone: TZ,
    latitude: b.lat,
    longitude: b.lng,
    contactName: 'Sam Nguyen',
    contactEmail: `${key}@${DOMAIN}`,
    contactMobile: '0395550142',
  });
  const person = async (role: 'owner' | 'staff') => {
    const owner = role === 'owner';
    const user = await createUser(t.prisma, { firstName: owner ? 'Sam' : 'Alex', lastName: owner ? 'Nguyen' : 'Lee', email: `${key}-${role}@${DOMAIN}`, passwordHash });
    await t.prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: org.id, orgRole: owner ? OrgRole.SUPER_ADMIN : OrgRole.ORG_MEMBER } });
    await t.prisma.siteAccess.create({ data: { userId: user.id, siteId: site.id, organisationId: org.id, siteRole: owner ? SiteRole.SITE_ADMIN : SiteRole.STAFF, grantedBy: user.id } });
    return user;
  };
  const user = await person('owner');
  await person('staff');
  if (key === 'cafe') {
    user.email = DEV.email;
    await t.prisma.user.update({ where: { id: user.id }, data: { firstName: 'Dev', lastName: 'User', email: DEV.email, passwordHash: await bcrypt.hash(DEV.password, 10) } });
  }
  return { org, site, user, token: tokenFor(t, user, org, site) };
}

async function seed(t: SaversTestApp): Promise<void> {
  await truncateTables(t.prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
  await resetSellMore(t);
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const b = {} as Record<Key, TestBusiness>;
  for (const key of Object.keys(BUSINESSES) as Key[]) b[key] = await createBusiness(t, key, passwordHash);
  const { user: adminUser, token } = await adminToken(t);
  await t.prisma.user.update({ where: { id: adminUser.id }, data: { email: `admin@${DOMAIN}`, passwordHash } });
  const admin = api(t, token);

  // ─── Approvals ───────────────────────────────────────────────────────────
  await approve(t, b.dairy);
  await approve(t, b.greenleaf, { seller: false, type: SellMoreBusinessType.FOOD_SERVICE });
  await approve(t, b.harbour, { seller: false, type: SellMoreBusinessType.WHOLESALER });
  await approve(t, b.northside, { seller: false, type: SellMoreBusinessType.DISTRIBUTOR });
  await approve(t, b.grower, { type: SellMoreBusinessType.GROWER });
  await approve(t, b.suspended);
  await approve(t, b.cafe, { type: SellMoreBusinessType.FOOD_SERVICE });
  const plan = { displayName: 'Complete Solution', module: BillingModule.COMPLETE, scope: PlanScope.SINGLE };
  const { id: planId } = await t.prisma.subscriptionPlan.upsert({ where: { name: 'COMPLETE_SINGLE' }, create: { name: 'COMPLETE_SINGLE', ...plan }, update: {} });
  await t.prisma.orgSubscription.create({ data: { organisationId: b.cafe.org.id, planId, status: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.ANNUAL, currentPeriodStart: at(-30), currentPeriodEnd: at(335), quantity: 1 } });
  const approvedAt = at(-70);
  await t.prisma.sellMoreProfile.updateMany({ data: { termsAcceptedAt: approvedAt, submittedAt: approvedAt, reviewedAt: approvedAt } });
  await t.prisma.sellMoreProfile.updateMany({ where: { sellerApprovedAt: { not: null } }, data: { sellerApprovedAt: approvedAt } });
  await t.prisma.orgModule.updateMany({ where: { module: ModuleKey.SELL_MORE }, data: { updatedAt: approvedAt } });
  // Nothing may be edited by staff until somebody lets them; at the dairy Alex can sell.
  await t.prisma.orgMemeberShip.updateMany({ where: { organisationId: b.dairy.org.id, orgRole: OrgRole.ORG_MEMBER }, data: { canSell: true } });

  const { dairy, greenleaf, harbour, northside, grower, cafe } = b;
  const greek = await yoghurt(t, dairy);
  const natural = await yoghurt(t, dairy, { name: 'Natural Yoghurt 500 g', description: 'Natural yoghurt.', sku: 'FVD-NY500', netWeightKg: '0.500' });
  const cream = await yoghurt(t, dairy, { name: 'Thickened Cream 600 ml', description: 'Thickened cream.', sku: 'FVD-TC600', netWeightKg: '0.600' });
  const avocado = await yoghurt(t, grower, { name: 'Hass Avocados', description: 'Ripen 5–7 days.', categoryKey: 'FRUIT_VEG', storage: 'AMBIENT', storageNotes: null, allergens: [], netWeightKg: '0.250', itemsPerCarton: 20, cartonsPerPallet: 80, sku: null });
  const pallets = (quantity: number) => ({ format: 'PALLET', quantity, expectedGoodsMinor: quantity * 44000 });

  // ─── Last month: L2340, 16 of 20 pallets sold ────────────────────────────
  setNow(t, at(-40));
  const old = (await publishedListing(t, dairy, { availableFrom: date(-40), availableUntil: date(-1), buyersCan: ['BUY_NOW', 'QUESTION'] }, { batchNumber: 'L2340', foodDate: date(30) }, greek)).listing;
  setNow(t, at(-35));
  await finishedOrder(t, dairy, greenleaf, old.id, pallets(6));
  setNow(t, at(-20));
  await finishedOrder(t, dairy, harbour, old.id, pallets(4));
  setNow(t, at(-10));
  await finishedOrder(t, dairy, northside, old.id, pallets(6), 5);

  // ─── This week ───────────────────────────────────────────────────────────
  const stillGood = { foodDate: date(45) };
  setNow(t, at(-6));
  const creamListing = (await publishedListing(t, dairy, { availableFrom: date(-6), availableUntil: date(20) }, { batchNumber: 'L2402', ...stillGood }, cream)).listing;
  setNow(t, at(-3));
  // Collected, waiting for the buyer (M15).
  const delivered = await confirmedOrder(t, dairy, greenleaf, creamListing.id, { quantity: 200, expectedGoodsMinor: 240000 });
  await api(t, dairy.token).post(`/sell-more/orders/${delivered.id}/collected`, { version: delivered.version }).expect(200);
  // Confirmed, not collected yet (M10).
  await confirmedOrder(t, dairy, northside, creamListing.id, { quantity: 100, expectedGoodsMinor: 120000 });

  setNow(t, at(-2));
  const l2391 = (await publishedListing(t, dairy, { availableFrom: date(-2), availableUntil: date(25) }, { batchNumber: 'L2391', ...stillGood }, greek)).listing;
  const l2377 = (await publishedListing(t, dairy, { availableFrom: date(-2), availableUntil: date(25), hideSellerName: false }, { batchNumber: 'L2377', ...stillGood }, natural)).listing;
  await publishedListing(
    t,
    grower,
    {
      formats: [
        { format: 'CARTON', enabled: true, priceMinor: 2000, minQuantity: 15 },
        { format: 'PALLET', enabled: true, priceMinor: 150000, minQuantity: 1 },
        { format: 'WHOLE_LOT', enabled: false },
        { format: 'UNIT', enabled: false },
      ],
      comparison: null,
      resaleLimits: [],
      hideSellerName: false,
      availableFrom: date(-2),
      availableUntil: date(10),
    },
    { pallets: 6, batchNumber: 'AV-118', foodDate: date(20), locationNote: 'Cool room 1' },
    avocado,
  );

  // ─── Now: things to answer ───────────────────────────────────────────────
  setNow(t, at(0, -6));
  await runJob(t, 'listings.timers'); // L2340 has ended: 4 pallets left, plus what Northside sent back (M16)
  await api(t, greenleaf.token).post(`/sell-more/market/${l2391.id}/buy`, buyBody(greenleaf)).expect(201);
  await api(t, northside.token).post(`/sell-more/market/${l2391.id}/question`, { siteId: northside.site.id, text: 'Can we collect on Saturday morning?' }).expect(201);
  const offer = (await api(t, harbour.token).post(`/sell-more/market/${l2377.id}/offers`, offerBody(harbour)).expect(201)).body;
  await api(t, dairy.token).post(`/sell-more/offers/${offer.id}/counter`, { version: offer.version, priceMinor: 760000 }).expect(200);
  // A draft half-way, and a lot that isn't listed yet.
  const spare = { siteId: dairy.site.id, pallets: 5, foodDateType: 'BEST_BEFORE', foodDate: date(45), condition: 'GOOD', surplusReason: 'PRODUCTION_OVERRUN' };
  const lot = (await api(t, dairy.token).post('/sell-more/lots', { ...spare, productId: natural.publicId, batchNumber: 'L2410' }).expect(201)).body;
  await api(t, dairy.token).post('/sell-more/listings', { lotId: lot.id, quantity: { format: 'PALLET', amount: 3 } }).expect(201);
  await api(t, dairy.token).post('/sell-more/lots', { ...spare, productId: cream.publicId, batchNumber: 'L2411' }).expect(201);

  // ─── au@dev.local: something to do as a seller and as a buyer ────────────
  setNow(t, at(-2));
  const coffee = await yoghurt(t, cafe, { name: 'Cold Brew Coffee 1 L', description: 'Ready to drink cold brew.', categoryKey: 'DRINKS', allergens: [], sku: 'ATC-CB1000' });
  const bread = await yoghurt(t, cafe, { name: 'Banana Bread 900 g', description: 'Whole loaves, individually wrapped.', categoryKey: 'BAKERY', storage: 'AMBIENT', storageNotes: null, allergens: ['GLUTEN', 'EGG', 'MILK'], sku: 'ATC-BB900', netWeightKg: '0.900' });
  const brew = (await publishedListing(t, cafe, { availableFrom: date(-2), availableUntil: date(25), hideSellerName: false }, { batchNumber: 'CB-101', ...stillGood }, coffee)).listing;
  // Bought from the dairy and collected: waits for "Confirm delivery".
  const bought = await confirmedOrder(t, dairy, cafe, l2391.id);
  await api(t, dairy.token).post(`/sell-more/orders/${bought.id}/collected`, { version: bought.version }).expect(200);
  setNow(t, at(0, -5));
  await api(t, greenleaf.token).post(`/sell-more/market/${brew.id}/buy`, buyBody(greenleaf)).expect(201);
  await api(t, northside.token).post(`/sell-more/market/${brew.id}/question`, { siteId: northside.site.id, text: 'Is the coffee kept chilled the whole time?' }).expect(201);
  await api(t, harbour.token).post(`/sell-more/market/${brew.id}/offers`, offerBody(harbour, { format: 'PALLET', quantity: 5, priceMinor: 38000 })).expect(201);
  // In stock and not listed yet: to try "List Stock".
  await api(t, cafe.token).post('/sell-more/lots', { ...spare, siteId: cafe.site.id, productId: bread.publicId, batchNumber: 'BB-207' }).expect(201);

  // ─── Businesses for the admin's queue ────────────────────────────────────
  const baker = api(t, b.pending.token);
  await baker.put('/sell-more/setup', { roles: { seller: true, buyer: true }, businessType: 'MANUFACTURER', contactName: 'Sam Nguyen', contactPhone: '03 9555 0142', contactEmail: `pending@${DOMAIN}`, abn: '51 824 753 556', foodRegistrations: [{ state: 'VIC', number: 'BAY-204' }] }).expect(200);
  await baker.post('/sell-more/setup/submit', { termsVersion: TERMS, accepted: true }).expect(200);
  await admin.post(`/admin/sell-more/businesses/${b.suspended.org.id}/suspend`, { reason: 'Food registration has ended' }).expect(200);

  // ─── Fees up to today; nothing is left waiting to be sent ────────────────
  setNow(t, at(0));
  await runJob(t, 'fees.month-end');
  await runJob(t, 'fees.collect');
  await sendNotices(t);
}

async function main(): Promise<void> {
  const t = await createSellMoreApp(new Date());
  try {
    await seed(t);
  } finally {
    await t.close();
  }
  console.log(`sell-more:dev-fixtures: ready. Log in as <key>-owner@${DOMAIN} or <key>-staff@${DOMAIN}, or admin@${DOMAIN}; password ${PASSWORD}`);
  console.log(`Or as ${DEV.email} (AU Test Cafe, sells and buys) with the password of prisma/dev-fixtures.ts`);
  console.log(`Keys: ${Object.keys(BUSINESSES).join(', ')}`);
}

main().catch((err: Error) => {
  console.error(`sell-more:dev-fixtures: ${err.stack ?? err.message}`);
  process.exit(1);
});
