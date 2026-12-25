import { BillingModule, ModuleKey, OrgRole, OutcomePathway, PlanScope, SaversActivationStatus, SiteRole, SubscriptionStatus } from '@prisma/client';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { DonationOutcomeService } from '../../src/modules/marketplace-core/outcomes/donation-outcome.service';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { createSite, createUser, truncateTables } from '../utils/db';
import { SaversTestApp } from '../savers/utils/savers-app';
import { EXAMPLE_TERMS, NOW, TERMS, TestBusiness, adminToken, api, approve, business, buyBody, confirmedOrder, createSellMoreApp, expectStockAddsUp, finishedOrder, lotBody, offerBody, publishedListing, resetSellMore, runJob, setNow, tokenFor, yoghurt } from './utils/sell-more-app';

const CONTACT = { name: 'Sam Nguyen', phone: '03 9555 0142', email: 'recalls@freshvalley.example' };
const LAST_DAY = '2027-01-11T00:00:00Z';

describe('SM9 leftovers and recalls', () => {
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
    process.env.SAVERS_ENABLED = 'true';
    await truncateTables(t.prisma, ['claim_items', 'food_claims', 'food_items', 'listing_activity', 'food_listings', 'idempotency_keys', 'org_subscriptions']);
    await resetSellMore(t);
    setNow(t, NOW);
    seller = await business(t, { name: 'Fresh Valley Dairy' });
    await approve(t, seller);
    buyer = await business(t, { name: 'Green Leaf Catering' });
    await approve(t, buyer, { seller: false, type: 'FOOD_SERVICE' });
    [sell, shop] = [seller, buyer].map((b) => api(t, b.token));
  });
  afterEach(() => expectStockAddsUp(t));

  /** Savers and Connect switched on for the seller, ready to list. */
  async function withSaversAndConnect() {
    const plan = await t.prisma.subscriptionPlan.upsert({
      where: { name: ENTERPRISE_PLAN_NAME },
      create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: BillingModule.COMPLETE, scope: PlanScope.MULTI },
      update: { module: BillingModule.COMPLETE },
    });
    await t.prisma.orgSubscription.create({ data: { organisationId: seller.org.id, planId: plan.id, status: SubscriptionStatus.ACTIVE } });
    await t.prisma.orgModule.create({ data: { organisationId: seller.org.id, module: ModuleKey.SAVERS, enabled: true } });
    await t.prisma.saversActivation.create({ data: { organisationId: seller.org.id, status: SaversActivationStatus.ACTIVE, termsVersion: SAVERS_TERMS_VERSION, activatedAt: NOW, acceptedAt: NOW } });
    await t.prisma.saversSite.create({ data: { organisationId: seller.org.id, siteId: seller.site.id } });
    await t.prisma.payoutAccount.create({ data: { organisationId: seller.org.id, provider: 'FAKE', providerAccountId: 'acct_ready', country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true } });
    await t.app.get(MarketSettingsService).invalidateSite(seller.site.id);
  }

  /** 20 pallets listed, 16 sold and accepted, then the listing ends with 4 pallets (1,920 products) left. */
  async function fourPalletsLeft() {
    const { listing, product } = await publishedListing(t, seller, { resaleLimits: [] });
    await finishedOrder(t, seller, buyer, listing.id, { format: 'PALLET', quantity: 16, expectedGoodsMinor: 704000, acceptedResaleLimits: [] });
    await sell.post(`/sell-more/listings/${listing.id}/end`).expect(200);
    return { id: listing.id as string, product };
  }

  it('T6 (scenario 6): 4 of 20 pallets are left; nothing can be handled while the listing runs', async () => {
    const { listing } = await publishedListing(t, seller, { resaleLimits: [] });
    expect((await sell.get(`/sell-more/listings/${listing.id}/leftover`).expect(409)).body.code).toBe('SELL_MORE_LEFTOVER_NOT_READY');
    await finishedOrder(t, seller, buyer, listing.id, { format: 'PALLET', quantity: 16, expectedGoodsMinor: 704000, acceptedResaleLimits: [] });
    const live = (await sell.get(`/sell-more/listings/${listing.id}`)).body;
    expect(live.formats.find((f: { format: string }) => f.format === 'WHOLE_LOT').status).toBe('PRICE_NEEDED');
    await sell.post(`/sell-more/listings/${listing.id}/end`).expect(200);
    const left = (await sell.get(`/sell-more/listings/${listing.id}/leftover`).expect(200)).body;
    expect(left).toMatchObject({ listed: { label: '20 pallets' }, soldAndDelivered: { label: '16 pallets' }, leftOver: { units: 1920, label: '4 pallets' }, weightKg: 1920, handled: [] });
    const option = (key: string) => left.options.find((o: { key: string }) => o.key === key);
    expect(option('SELL_AGAIN').available).toBe(true);
    expect(option('RECORD').available).toBe(true);
    expect(option('SAVERS')).toMatchObject({ available: false });
    expect(option('SAVERS').reasons).toHaveLength(1);
    await shop.get(`/sell-more/listings/${listing.id}/leftover`).expect(404);
  });

  it('T16: 4 pallets go four ways; nothing is left and each product is counted once', async () => {
    await withSaversAndConnect();
    const { id, product } = await fourPalletsLeft();
    const path = `/sell-more/listings/${id}/leftover`;
    const options = (await sell.get(path)).body.options as { key: string; available: boolean; reasons: string[] }[];
    expect(options.filter((o) => !o.available)).toEqual([]);

    // 1 pallet: sell again
    const again = (await sell.post(`${path}/sell-again`, { quantity: { format: 'PALLET', amount: 1 }, split: true }).expect(200)).body;
    expect(again).toMatchObject({ status: 'DRAFT', total: { units: 480 } });
    expect(again.formats.find((f: { format: string }) => f.format === 'WHOLE_LOT').enabled).toBe(false);

    // 1 pallet: Savers, as 480 single products; they move when that listing is published
    const over = await sell.post(`${path}/savers`, { units: 480, format: 'UNIT', siteId: seller.site.id, retailLabelsConfirmed: false });
    expect(over.body.code).toBe('SELL_MORE_DECLARATION_REQUIRED');
    const savers = (await sell.post(`${path}/savers`, { units: 480, format: 'UNIT', siteId: seller.site.id, retailLabelsConfirmed: true }).expect(200)).body;
    expect(savers.saversListing).toMatchObject({ productId: product.publicId, quantityTotal: 480, batchNumber: 'L2391' });
    expect((await sell.get(path)).body.leftOver.units).toBe(1440);
    const draft = (
      await sell
        .post('/savers/listings', { ...savers.saversListing, prefillToken: savers.prefillToken, referencePriceMinor: 700, saverPriceMinor: 300, collectionStart: '2026-12-14T05:00:00Z', collectionEnd: '2026-12-14T07:00:00Z' })
        .expect(201)
    ).body;
    await sell.post(`/savers/listings/${draft.id}/publish`, { declarationAccepted: true, termsVersion: SAVERS_TERMS_VERSION });
    expect(await t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: draft.id } })).toMatchObject({ status: 'LIVE' });
    expect((await sell.get(path)).body.leftOver.units).toBe(960);
    // The same token can't make a second listing.
    await sell.post('/savers/listings', { ...savers.saversListing, prefillToken: savers.prefillToken, referencePriceMinor: 700, saverPriceMinor: 300, collectionStart: '2026-12-14T05:00:00Z', collectionEnd: '2026-12-14T07:00:00Z' }).expect(409);

    // 1 pallet: a charity, 1 pallet: recorded in two parts
    const give = { units: 480, weightKg: 480, pickupFrom: '2026-12-14T00:00:00Z', pickupBy: '2026-12-15T00:00:00Z', declarationAccepted: true };
    const key = '0b8f7a4e-3d0f-4c3e-9f4a-2f6c1d1e9a10';
    const { foodListingId } = (await sell.post(`${path}/donate`, give, key).expect(200)).body;
    expect((await sell.post(`${path}/donate`, give, key).expect(200)).body).toEqual({ foodListingId });
    expect(await t.prisma.foodListing.count()).toBe(1);
    const done = (await sell.post(`${path}/record`, { entries: [{ units: 300, outcome: 'ANIMAL_FEED' }, { units: 180, outcome: 'COMPOST', note: 'Torn packs' }] }).expect(200)).body;
    expect(done.leftOver.units).toBe(0);
    expect(done.handled).toHaveLength(5);
    expect((await sell.post(`${path}/record`, { entries: [{ units: 1, outcome: 'OTHER' }] }).expect(409)).body.code).toBe('SELL_MORE_INSUFFICIENT_STOCK');

    // The charity collects: counted then, once, as this module's food.
    const charity = await business(t, { name: 'Pantry' });
    const items = await t.prisma.foodItem.findMany({ where: { listingId: foodListingId } });
    const claim = await t.prisma.foodClaim.create({ data: { listingId: foodListingId, claimantOrgId: charity.org.id, status: 'COLLECTED', collectedAt: NOW, claimItems: { create: items.map((i) => ({ foodItemId: i.id, qtyKg: 480 })) } } });
    const donations = t.app.get(DonationOutcomeService);
    await donations.onClaimCollected(claim.id);
    await donations.onClaimCollected(claim.id);
    expect(await donations.sweep()).toBe(0);
    const outcomes = await t.prisma.foodOutcome.groupBy({ by: ['pathway'], where: { module: ModuleKey.SELL_MORE }, _sum: { units: true, weightKg: true } });
    const units = Object.fromEntries(outcomes.map((o) => [o.pathway, o._sum.units]));
    expect(units).toEqual({ [OutcomePathway.SOLD_TO_BUSINESS]: 7680, [OutcomePathway.DONATED]: 480, [OutcomePathway.DISCARDED]: 480 });
    expect(await t.prisma.stockLot.findFirstOrThrow()).toMatchObject({ totalUnits: 9600, soldUnits: 7680, movedOutUnits: 1440, listedUnits: 0 });
  });

  it('two people handling the last pallet: only one gets it', async () => {
    const { id } = await fourPalletsLeft();
    const path = `/sell-more/listings/${id}/leftover`;
    const answers = await Promise.all([1, 2, 3].map(() => sell.post(`${path}/record`, { entries: [{ units: 1920, outcome: 'COMPOST' }] })));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409, 409]);
    expect(await t.prisma.foodOutcome.aggregate({ where: { pathway: 'DISCARDED' }, _sum: { units: true } })).toEqual({ _sum: { units: 1920 } });
  });

  it('T5, T17 (scenario 5): a recall stops everything, alerts every buyer and keeps finished sales final', async () => {
    const { listing, product } = await publishedListing(t, seller, { resaleLimits: [] });
    const no = { acceptedResaleLimits: [] };
    const completed = await finishedOrder(t, seller, buyer, listing.id, no);
    const other = await business(t, { name: 'Harbour Hotels' });
    await approve(t, other, { seller: false, type: 'FOOD_SERVICE' });
    const waiting = await confirmedOrder(t, seller, other, listing.id, no);
    const third = await business(t, { name: 'City Canteens' });
    await approve(t, third, { seller: false, type: 'FOOD_SERVICE' });
    const delivered = await confirmedOrder(t, seller, third, listing.id, no);
    await sell.post(`/sell-more/orders/${delivered.id}/collected`, { version: delivered.version }).expect(200);
    const request = (await api(t, third.token).post(`/sell-more/market/${listing.id}/buy`, buyBody(third, no)).expect(201)).body;
    const offer = (await shop.post(`/sell-more/market/${listing.id}/offers`, offerBody(buyer, { format: 'CARTON', quantity: 50, priceMinor: 1100, ...no })).expect(201)).body;
    // The same batch, written differently, is also on Savers.
    const onSavers = await t.prisma.saversListing.create({
      data: { organisationId: seller.org.id, siteId: seller.site.id, productId: product.id, kind: 'ITEM', name: 'Greek Yoghurt 1 kg', description: 'Yoghurt', categoryKey: 'DAIRY_EGGS', foodType: 'READY_TO_EAT', storage: 'CHILLED', referencePriceMinor: 700, saverPriceMinor: 300, currency: 'AUD', quantityTotal: 5, batchNumber: 'l 2391', availableFrom: NOW, collectionStart: new Date('2026-12-14T05:00:00Z'), collectionEnd: new Date('2026-12-14T07:00:00Z'), foodDateType: 'BEST_BEFORE', foodDate: new Date('2027-01-14'), status: 'LIVE', createdByUserId: seller.user.id },
    });

    const batch = { productId: product.publicId, batchNumber: 'l2391' };
    const preview = (await sell.post('/sell-more/recalls/preview', batch).expect(200)).body;
    expect(preview).toMatchObject({ buyers: 3, cartons: 120, units: 1440, openOrders: 2, listings: 1, saversAffected: 1, batchNumber: 'L2391' });
    const body = { ...batch, reason: 'Possible undeclared allergen (tree nuts)', instructions: 'Stop using and isolate the stock.', contact: CONTACT, legalConfirmed: true };
    expect((await sell.post('/sell-more/recalls', { ...body, legalConfirmed: false }).expect(400)).body.code).toBe('SELL_MORE_DECLARATION_REQUIRED');
    const recall = (await sell.post('/sell-more/recalls', body).expect(201)).body;
    expect(recall).toMatchObject({ role: 'SELLER', acknowledged: { done: 0, total: 3 }, result: { listingsRemoved: 1, requestsClosed: 2, ordersCancelled: 1, savers: { state: 'RECALLED' } } });

    const status = async (id: string) => (await t.prisma.sellMoreOrder.findUniqueOrThrow({ where: { publicId: id } })).status;
    expect(await status(completed.id)).toBe('COMPLETED');
    expect(await status(waiting.id)).toBe('CANCELLED');
    expect(await status(delivered.id)).toBe('DELIVERED');
    expect(await status(request.id)).toBe('DECLINED');
    expect(await t.prisma.sellMoreOffer.findUniqueOrThrow({ where: { publicId: offer.id } })).toMatchObject({ status: 'DECLINED' });
    expect(await t.prisma.saversListing.findUniqueOrThrow({ where: { id: onSavers.id } })).toMatchObject({ status: 'REMOVED' });
    // Commission only for the finished sale.
    expect(await t.prisma.sellMoreCharge.findMany({ where: { kind: 'COMMISSION' } })).toMatchObject([{ amountMinor: 4800 }]);
    // The buyer decides about the delivered order, however long it takes.
    setNow(t, '2027-02-01T00:00:00Z');
    await runJob(t, 'orders.timers');
    expect(await status(delivered.id)).toBe('DELIVERED');

    // One alert per buyer, naming the seller although its name was hidden; one reminder after 24 hours.
    const alerts = await t.prisma.sellMoreNotice.findMany({ where: { type: 'SELL_MORE_RECALL' } });
    expect(alerts).toHaveLength(3);
    expect(JSON.stringify(alerts[0].payload)).toContain('Fresh Valley Dairy');
    const mine = (await shop.get(`/sell-more/recalls/${recall.id}`).expect(200)).body;
    expect(mine).toMatchObject({ role: 'BUYER', sellerName: 'Fresh Valley Dairy', contact: CONTACT, actions: ['ACKNOWLEDGE', 'MESSAGE'] });
    expect(mine.purchases.map((p: { orderId: string }) => p.orderId)).toEqual([completed.id]);
    expect(JSON.stringify(mine)).not.toContain('Harbour Hotels');
    expect((await shop.post(`/sell-more/recalls/${recall.id}/acknowledge`).expect(200)).body.actions).toEqual(['MESSAGE']);
    await runJob(t, 'recalls.reminders');
    await runJob(t, 'recalls.reminders');
    expect(await t.prisma.sellMoreNotice.count({ where: { type: 'SELL_MORE_RECALL' } })).toBe(5);
    expect((await sell.get(`/sell-more/recalls/${recall.id}`)).body.acknowledged).toEqual({ done: 1, total: 3 });

    await sell.post(`/sell-more/recalls/${recall.id}/updates`, { text: 'We collect on Friday. Call 03 9555 0142.' }).expect(200);
    expect(await t.prisma.sellMoreNotice.count({ where: { type: 'SELL_MORE_RECALL' } })).toBe(8);

    // Recalled stock can only be recorded, and the batch can't be listed again.
    const left = (await sell.get(`/sell-more/listings/${listing.id}/leftover`).expect(200)).body;
    expect(left.options.filter((o: { available: boolean }) => o.available).map((o: { key: string }) => o.key)).toEqual(['RECORD']);
    expect((await sell.post(`/sell-more/listings/${listing.id}/leftover/sell-again`, { quantity: 12 }).expect(409)).body.code).toBe('SELL_MORE_NOT_AVAILABLE');
  });

  it('a stranger, a buyer without a purchase and an unknown batch get nothing', async () => {
    const { product } = await publishedListing(t, seller);
    const stranger = await business(t, { name: 'Other Dairy' });
    await approve(t, stranger);
    const body = { productId: product.publicId, batchNumber: 'L2391', reason: 'Glass', instructions: 'Do not use it.', contact: CONTACT, legalConfirmed: true };
    await api(t, stranger.token).post('/sell-more/recalls', body).expect(404);
    await sell.post('/sell-more/recalls/preview', { productId: product.publicId, batchNumber: 'X1' }).expect(404);
    const recall = (await sell.post('/sell-more/recalls', body).expect(201)).body;
    await shop.get(`/sell-more/recalls/${recall.id}`).expect(404);
    await shop.post(`/sell-more/recalls/${recall.id}/acknowledge`).expect(404);
    expect((await shop.get('/sell-more/recalls?role=BUYER').expect(200)).body.rows).toEqual([]);
  });

  it('Saveful can recall for a business', async () => {
    const { listing, product } = await publishedListing(t, seller);
    await finishedOrder(t, seller, buyer, listing.id);
    const admin = api(t, (await adminToken(t)).token);
    const body = { organisationId: seller.org.id, productId: product.publicId, batchNumber: 'L 2391', reason: 'Glass', instructions: 'Do not use it.', contact: CONTACT, legalConfirmed: true };
    expect((await admin.post('/admin/sell-more/recalls', body).expect(201)).body).toMatchObject({ initiatedBy: 'ADMIN', organisationId: seller.org.id, acknowledged: { done: 0, total: 1 } });
    expect((await admin.get('/admin/sell-more/recalls?q=L2391').expect(200)).body.pagination.total).toBe(1);
    await sell.post('/admin/sell-more/recalls', body).expect(403);
  });

  it('a listing published at the same moment as the recall never stays on sale', async () => {
    for (let round = 0; round < 6; round++) {
      const batchNumber = `R${round}`;
      const product = await yoghurt(t, seller);
      const lot = (await sell.post('/sell-more/lots', lotBody(product, seller, { batchNumber })).expect(201)).body;
      const draft = (await sell.post('/sell-more/listings', { lotId: lot.id, quantity: { format: 'WHOLE_LOT', amount: 1 } }).expect(201)).body;
      const saved = (await sell.patch(`/sell-more/listings/${draft.id}`, { version: draft.version, ...EXAMPLE_TERMS }).expect(200)).body;
      const [published, recalled] = await Promise.all([
        sell.post(`/sell-more/listings/${draft.id}/publish`, { version: saved.version, declarationAccepted: true, termsVersion: TERMS }),
        sell.post('/sell-more/recalls', { productId: product.publicId, batchNumber, reason: 'Glass', instructions: 'Do not use it.', contact: CONTACT, legalConfirmed: true }),
      ]);
      expect(recalled.status).toBe(201);
      expect([200, 409]).toContain(published.status);
      expect(['DRAFT', 'REMOVED']).toContain((await t.prisma.sellMoreListing.findUniqueOrThrow({ where: { publicId: draft.id } })).status);
    }
  });

  it('someone at one site sees the recall, but not the buyers of the other sites', async () => {
    const { listing, product } = await publishedListing(t, seller);
    await finishedOrder(t, seller, buyer, listing.id);
    const recall = (await sell.post('/sell-more/recalls', { productId: product.publicId, batchNumber: 'L2391', reason: 'Glass', instructions: 'Do not use it.', contact: CONTACT, legalConfirmed: true }).expect(201)).body;
    const site = await createSite(t.prisma, seller.org.id, { name: 'Second site', marketCode: 'AU', timezone: 'Australia/Melbourne', state: 'VIC' });
    const user = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: seller.org.id, orgRole: OrgRole.ORG_MEMBER, canSell: true } });
    await t.prisma.siteAccess.create({ data: { userId: user.id, siteId: site.id, siteRole: SiteRole.SITE_ADMIN, organisationId: seller.org.id, grantedBy: seller.user.id } });
    const seen = (await api(t, tokenFor(t, user, seller.org, site)).get(`/sell-more/recalls/${recall.id}`).expect(200)).body;
    expect(seen).toMatchObject({ purchases: [], acknowledged: { done: 0, total: 0 } });
    expect(JSON.stringify(seen)).not.toContain('Green Leaf');
    expect((await sell.get(`/sell-more/recalls/${recall.id}`)).body.purchases).toHaveLength(1);
  });

  it('stock past its date can be recorded but not sold again', async () => {
    const { id } = await fourPalletsLeft();
    setNow(t, LAST_DAY);
    expect((await sell.get(`/sell-more/listings/${id}/leftover`)).body.options[0].available).toBe(true);
    setNow(t, '2027-01-20T00:00:00Z');
    expect((await sell.get(`/sell-more/listings/${id}/leftover`)).body.options[0]).toMatchObject({ key: 'SELL_AGAIN', available: false });
  });
});
