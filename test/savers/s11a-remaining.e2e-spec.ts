/**
 * S11a over HTTP: B16 remaining food (CONTRACT B.3, SPEC §10.1, R-LST-22, R-CON-01/02): GET …/remaining, relist (new
 * listing published at once with a fresh declaration), Donate now (a real Saveful Connect listing through
 * FoodListingService) and close ("No Longer Available") with its outcome. No-show units only after the retailer
 * confirms them. Responses are written to the contract fixtures under savers:contract:write.
 */
import { randomUUID } from 'crypto';
import { BillingModule, ModuleKey, OrgRole, OrgType, PlanScope, SaversActivationStatus, SaversOrder, SubscriptionStatus } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { ErrorBodySchema } from '../../src/modules/internal-api/contract/internal-savers.contract';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { NoShowService } from '../../src/modules/savers/collections/no-show.service';
import { RedemptionService } from '../../src/modules/savers/collections/redemption.service';
import { ListingLifecycleService } from '../../src/modules/savers/listings/listing-lifecycle.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { internalHeaders } from './utils/internal-sign';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

/** Monday 30 Nov 2026, 11:00 in Melbourne; the listing's window is 15:00–17:00 local (04:00–06:00Z). */
const NOW = new Date('2026-11-30T00:00:00Z');
const IN_WINDOW = new Date('2026-11-30T04:30:00Z');
const AFTER_NO_SHOW = new Date('2026-11-30T06:31:00Z'); // window end + AU grace 30 min
const HERE = { lat: -37.8396, lng: 144.9924 };
const BUYER = 'usr_665f1c2ab3d4e5f6a7b8c9d0';
const OTHER = 'usr_665f1c2ab3d4e5f6a7b8c9d1';
const CONNECT_TABLES = ['claim_items', 'food_claims', 'food_items', 'listing_activity', 'food_listings', 'idempotency_keys'];

const RELIST = (over: Record<string, unknown> = {}) => ({
  referencePriceMinor: 1800,
  saverPriceMinor: 500,
  quantityTotal: 7,
  collectionStart: '2026-11-30T08:00:00Z',
  collectionEnd: '2026-11-30T09:00:00Z',
  foodDateType: 'BEST_BEFORE',
  foodDate: '2026-12-02',
  declarationAccepted: true,
  termsVersion: SAVERS_TERMS_VERSION,
  ...over,
});
const DONATE = (over: Record<string, unknown> = {}) => ({
  units: 3,
  weightKg: 1.5,
  pickupFrom: '2026-11-30T06:00:00Z',
  pickupBy: '2026-11-30T08:00:00Z',
  declarationAccepted: true,
  ...over,
});

describe('S11a remaining food over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let ownerId: number;
  let owner: string;
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const remaining = (id: string) => http().get(`/api/v1/savers/listings/${id}/remaining`).set(as(owner));
  const relist = (id: string, body: unknown) => http().post(`/api/v1/savers/listings/${id}/relist`).set(as(owner)).send(body as object);
  const close = (id: string, body: unknown) => http().post(`/api/v1/savers/listings/${id}/close`).set(as(owner)).send(body as object);
  const donate = (id: string, body: unknown, key: string | null = randomUUID()) => {
    const req = http().post(`/api/v1/savers/listings/${id}/donate`).set(as(owner));
    return (key ? req.set('Idempotency-Key', key) : req).send(body as object);
  };
  const fails = (res: request.Response, statusCode: number, code?: string) => {
    expect(res.status).toBe(statusCode);
    if (code) expect(ErrorBodySchema.parse(res.body).code).toBe(code);
    return res.body as { details?: Record<string, unknown> };
  };
  const internal = (method: 'GET' | 'POST', path: string, body: unknown, consumer: string, key?: string) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const headers = internalHeaders(method, path, raw, t.clock.now(), { consumer, consumerName: 'Sam' });
    if (key) headers['Idempotency-Key'] = key;
    const req = method === 'GET' ? http().get(path) : http().post(path);
    return raw ? req.set(headers).set('Content-Type', 'application/json').send(raw) : req.set(headers);
  };
  const paidOrder = async (listingId: string, consumer: string, quantity: number): Promise<SaversOrder> => {
    const body = { siteRef: `site_${siteId}`, lines: [{ listingId, quantity }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600 * quantity };
    const res = (await internal('POST', '/api/v1/internal/savers/checkout', body, consumer, randomUUID()).expect(201)).body as { orderId: string };
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await internal('POST', `/api/v1/internal/savers/orders/${res.orderId}/payment-status`, undefined, consumer).expect(200);
    return t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
  };
  const bag = (quantityTotal = 10) =>
    insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal });
  const row = (publicId: string) => t.prisma.saversListing.findUniqueOrThrow({ where: { publicId } });

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  /** An activated business with Savers and (through its plan) Saveful Connect, selling at one Melbourne site. */
  beforeEach(async () => {
    t.clock.at = NOW;
    process.env.SAVERS_ENABLED = 'true';
    t.payments.fakeReset();
    t.connectQueue.newListings = [];
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, [...CONNECT_TABLES, 'audit_logs', 'org_subscriptions', 'site_accesses', 'site_modules', 'org_modules', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    await prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    await t.app.get(MarketSettingsService).invalidateMarket('AU');

    const plan = await prisma.subscriptionPlan.upsert({
      where: { name: ENTERPRISE_PLAN_NAME },
      create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: BillingModule.COMPLETE, scope: PlanScope.MULTI },
      update: { module: BillingModule.COMPLETE },
    });
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, name: 'Local Bakery', region: 'AU' })).id;
    await prisma.orgSubscription.create({ data: { organisationId: orgId, planId: plan.id, status: SubscriptionStatus.ACTIVE } });
    siteId = (
      await createSite(prisma, orgId, {
        name: 'South Yarra',
        marketCode: 'AU',
        timezone: 'Australia/Melbourne',
        latitude: HERE.lat,
        longitude: HERE.lng,
        address: '1 Chapel St, South Yarra VIC',
        postcode: '3141',
      })
    ).id;
    // Site ids restart at 1 after the truncate: drop a site → market answer another spec file cached (60 s).
    await t.app.get(MarketSettingsService).invalidateSite(siteId);
    await prisma.orgModule.create({ data: { organisationId: orgId, module: ModuleKey.SAVERS, enabled: true } });
    await prisma.saversActivation.create({
      data: { organisationId: orgId, status: SaversActivationStatus.ACTIVE, termsVersion: SAVERS_TERMS_VERSION, activatedAt: NOW, acceptedAt: NOW },
    });
    await prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    await prisma.payoutAccount.create({
      data: { organisationId: orgId, provider: 'FAKE', providerAccountId: 'acct_ready', country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
    });
    const ownerUser = await createUser(prisma);
    ownerId = ownerUser.id;
    await prisma.orgMemeberShip.create({ data: { userId: ownerId, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: ownerId, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN });
  });

  it('GET remaining → relist after the window (R-LST-22): no-show units only when confirmed; source moved on once', async () => {
    const source = await bag(10);
    const collected = await paidOrder(source.publicId, BUYER, 2);
    const noShow = await paidOrder(source.publicId, OTHER, 1);

    expect((await remaining(source.publicId).expect(200)).body).toEqual({ remaining: 7, eligibleForRelist: false, eligibleForDonate: true, noShowUnits: 0 });
    fails(await relist(source.publicId, RELIST()), 409, 'SAVERS_REMAINING_NOT_ELIGIBLE');

    t.clock.at = IN_WINDOW;
    await t.app.get(RedemptionService).redeem(collected.publicId, { type: 'BUSINESS_USER', userId: ownerId, siteId }, randomUUID());
    t.clock.at = AFTER_NO_SHOW;
    expect(await t.app.get(NoShowService).markNoShow(noShow.id)).toBe(true);
    expect(await t.app.get(ListingLifecycleService).end(source.id)).toBe(true);

    const before = (await remaining(source.publicId).expect(200)).body;
    expect(before).toEqual({ remaining: 7, eligibleForRelist: true, eligibleForDonate: true, noShowUnits: 1 });
    recordFixture('business/listing-remaining.json', before, 'response200');

    fails(await relist(source.publicId, RELIST({ declarationAccepted: false })), 400, 'SAVERS_DECLARATION_REQUIRED');
    fails(await relist(source.publicId, RELIST({ collectionStart: '2026-11-30T05:00:00Z', collectionEnd: '2026-11-30T06:00:00Z' })), 400, 'SAVERS_INVALID_WINDOW');
    expect(fails(await relist(source.publicId, RELIST({ quantityTotal: 8 })), 409, 'SAVERS_INSUFFICIENT_STOCK').details).toEqual({
      listingId: source.publicId,
      available: 7,
    });

    const res = await relist(source.publicId, RELIST({ quantityTotal: 8, noShowUnitsConfirmed: true }));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'LIVE',
      name: 'Bakery Bag',
      categoryKey: 'BAKERY',
      allergens: ['GLUTEN'],
      saverPriceMinor: 500,
      quantityTotal: 8,
      remaining: 8,
      collectionStart: '2026-11-30T08:00:00.000Z',
      publishedAt: AFTER_NO_SHOW.toISOString(),
    });
    recordFixture('business/listing-relist.json', res.body, 'response201');

    const created = await row(res.body.id as string);
    expect(created).toMatchObject({ relistOfId: source.id, rootListingId: source.id, createdByUserId: ownerId, version: 1 });
    expect(await row(source.publicId)).toMatchObject({ status: 'ENDED', quantityWithdrawn: 7, quantityNoShowReleased: 1 });
    expect((await remaining(source.publicId).expect(200)).body).toEqual({ remaining: 0, eligibleForRelist: false, eligibleForDonate: false, noShowUnits: 0 });
    fails(await relist(source.publicId, RELIST({ quantityTotal: 1, noShowUnitsConfirmed: true })), 409, 'SAVERS_INSUFFICIENT_STOCK');

    const declaration = await t.prisma.listingDeclaration.findFirstOrThrow({ where: { listingId: created.id } });
    expect(declaration).toMatchObject({ kind: 'RELIST', userId: ownerId, termsVersion: SAVERS_TERMS_VERSION });
    expect(await t.prisma.stockMovement.findMany({ where: { refId: source.publicId, type: 'RELISTED' }, select: { units: true } })).toEqual([{ units: -8 }]);
    const events = await t.prisma.listingEvent.findMany({ where: { listingId: source.id, type: 'RELISTED' } });
    expect(events[0].after).toMatchObject({ fromRemaining: 7, fromNoShow: 1, relistedAs: created.publicId });
    const published = await t.prisma.outboxEvent.findFirstOrThrow({ where: { type: 'savers.listing.published', aggregateId: created.publicId } });
    expect(published.payload).toMatchObject({ data: { isRelist: true } });
    expect(t.listingsQueue.scheduled.map((s) => s.id)).toContain(created.id);
    // A relist writes no outcome: the food is still the root listing's (R-MFC-02).
    expect(await t.prisma.foodOutcome.count({ where: { pathway: { notIn: ['SOLD_TO_CONSUMER', 'NO_SHOW'] } } })).toBe(0);
  });

  it('close (No Longer Available): ends the listing, one outcome for what was left; nothing left → 409', async () => {
    const l = await bag(5);
    const res = await close(l.publicId, { outcome: 'DISCARDED', note: 'Dropped on the floor' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'WITHDRAWN', withdrawn: 5, remaining: 0, endedAt: NOW.toISOString() });
    recordFixture('business/listing-close.json', res.body, 'response200');
    const outcomes = await t.prisma.foodOutcome.findMany();
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      module: 'SAVERS',
      pathway: 'DISCARDED',
      sourceType: 'SAVERS_LISTING_CLOSE',
      siteId,
      organisationId: orgId,
      rootListingId: l.id,
      units: 5,
      weightKg: null,
      weightBasis: 'UNKNOWN',
    });
    expect(fails(await close(l.publicId, { outcome: 'DISCARDED' }), 409, 'SAVERS_INSUFFICIENT_STOCK').details).toEqual({ listingId: l.publicId, available: 0 });
    expect(await t.prisma.foodOutcome.count()).toBe(1);

    const sold = await bag(4);
    await paidOrder(sold.publicId, BUYER, 1);
    expect((await close(sold.publicId, { outcome: 'OTHER' }).expect(200)).body).toMatchObject({ status: 'ENDED', sold: 1, withdrawn: 3, remaining: 0 });
    expect(await t.prisma.foodOutcome.findFirstOrThrow({ where: { rootListingId: sold.id } })).toMatchObject({ pathway: 'OTHER_UNCONFIRMED', units: 3 });
    expect((await close(sold.publicId, { outcome: 'LOST' })).status).toBe(400);
  });

  it('Donate now (R-CON-01/02): a real Connect listing, linked once per key; CONNECT gate; weight rules', async () => {
    const l = await bag(10);
    expect((await donate(l.publicId, DONATE(), null)).status).toBe(400);
    fails(await donate(l.publicId, DONATE({ declarationAccepted: false })), 400, 'SAVERS_DECLARATION_REQUIRED');
    fails(await donate(l.publicId, DONATE({ weightKg: undefined })), 400, 'SAVERS_WEIGHT_REQUIRED'); // no product, so no net weight
    fails(await donate(l.publicId, DONATE({ pickupBy: '2026-11-29T23:00:00Z' })), 400, 'SAVERS_INVALID_WINDOW');
    expect(fails(await donate(l.publicId, DONATE({ units: 11 })), 409, 'SAVERS_INSUFFICIENT_STOCK').details).toEqual({ listingId: l.publicId, available: 10 });

    await t.prisma.siteModule.create({ data: { siteId, module: ModuleKey.CONNECT, enabled: false } });
    expect(fails(await donate(l.publicId, DONATE()), 403, 'SAVERS_MODULE_OFF').details).toEqual({ module: 'CONNECT' });
    expect((await remaining(l.publicId).expect(200)).body).toMatchObject({ remaining: 10, eligibleForDonate: false });
    await t.prisma.siteModule.deleteMany({ where: { siteId } });
    expect(await t.prisma.foodListing.count()).toBe(0);

    const key = randomUUID();
    const res = await donate(l.publicId, DONATE(), key);
    expect(res.status).toBe(201);
    const foodListingId = res.body.foodListingId as number;
    expect(res.body).toEqual({ foodListingId: expect.any(Number) });
    recordFixture('business/listing-donate.json', res.body, 'response201');

    const offer = await t.prisma.foodListing.findUniqueOrThrow({ where: { id: foodListingId }, include: { foodItems: true } });
    expect(offer).toMatchObject({
      organisationId: orgId,
      siteId,
      status: 'ACTIVE',
      listingType: 'HUMAN',
      totalQtyKg: 1.5,
      remainingQtyKg: 1.5,
      pickupAddress: '1 Chapel St, South Yarra VIC',
      pickupLat: HERE.lat,
      pickupLng: HERE.lng,
      needsAmbient: true,
      isSafeForDonation: true,
      pickupFromTime: new Date('2026-11-30T06:00:00Z'),
      pickupByTime: new Date('2026-11-30T08:00:00Z'),
    });
    expect(offer.foodItems).toMatchObject([{ name: 'Bakery Bag', totalQtyKg: 1.5, unit: 'kg', category: 'Bakery' }]);
    expect(t.connectQueue.newListings.map((n) => n.listingId)).toEqual([foodListingId]);
    expect(await t.prisma.saversConnectLink.findMany({ select: { saversListingId: true, foodListingId: true, units: true, createdByUserId: true } })).toEqual([
      { saversListingId: l.id, foodListingId, units: 3, createdByUserId: ownerId },
    ]);
    expect(await row(l.publicId)).toMatchObject({ status: 'LIVE', quantityWithdrawn: 3 });
    expect(await t.prisma.stockMovement.findMany({ where: { refId: l.publicId, type: 'DONATED' }, select: { units: true } })).toEqual([{ units: -3 }]);
    expect(await t.prisma.listingDeclaration.count({ where: { listingId: l.id, kind: 'DONATE' } })).toBe(1);

    // Same key → same Connect listing, nothing moved twice.
    expect((await donate(l.publicId, DONATE(), key).expect(201)).body).toEqual({ foodListingId });
    expect(await t.prisma.foodListing.count()).toBe(1);
    expect(await t.prisma.saversConnectLink.count()).toBe(1);
    expect(await row(l.publicId)).toMatchObject({ quantityWithdrawn: 3 });
    // Donated food counts only once a charity collects it (DonationOutcomeService).
    expect(await t.prisma.foodOutcome.count()).toBe(0);
    expect((await remaining(l.publicId).expect(200)).body).toEqual({ remaining: 7, eligibleForRelist: false, eligibleForDonate: true, noShowUnits: 0 });

    // Donating the rest; its retry still returns the same Connect listing although nothing is left now.
    const rest = randomUUID();
    const all = (await donate(l.publicId, DONATE({ units: 7, weightKg: 3.5 }), rest).expect(201)).body as { foodListingId: number };
    expect(await row(l.publicId)).toMatchObject({ status: 'SOLD_OUT', quantityWithdrawn: 10 });
    expect((await donate(l.publicId, DONATE({ units: 7, weightKg: 3.5 }), rest).expect(201)).body).toEqual(all);
    expect(fails(await donate(l.publicId, DONATE({ units: 1 })), 409, 'SAVERS_INSUFFICIENT_STOCK').details).toEqual({ listingId: l.publicId, available: 0 });
    expect(await t.prisma.foodListing.count()).toBe(2);
  });
});
