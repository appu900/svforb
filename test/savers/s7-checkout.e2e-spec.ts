/**
 * S7a over HTTP: `POST /internal/savers/checkout` as sv1 calls it (CONTRACT §C; R-ORD-01..07, R-INV-03, R-MKT-02),
 * responses checked against the zod contract and written to contracts/fixtures/internal/checkout.json under
 * savers:contract:write. E11 (listing edits with units reserved) and E14 (snapshots) are here too, because they need
 * the business routes.
 */
import { randomUUID } from 'crypto';
import { ModuleKey, OrgRole, OrgType, SaversActivationStatus, SaversListingStatus, StockReservationStatus, VenueType } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { CheckoutResponseSchema, ErrorBodySchema } from '../../src/modules/internal-api/contract/internal-savers.contract';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { ORDER_REFERENCE } from '../../src/modules/marketplace-core/orders/order-reference';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { SAVERS_CONSUMER_TERMS_VERSION } from '../../src/modules/savers/checkout/checkout.constants';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { internalHeaders } from './utils/internal-sign';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const CONSUMER = 'usr_665f1c2ab3d4e5f6a7b8c9d0';
const OTHER_CONSUMER = 'usr_665f1c2ab3d4e5f6a7b8c9d1';
const PATH = '/api/v1/internal/savers/checkout';

describe('S7a checkout over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let owner: string;
  let bag: string;
  const http = () => request(t.app.getHttpServer());
  const markets = () => t.app.get(MarketSettingsService);

  const checkout = (body: Record<string, unknown>, key: string | null = randomUUID(), consumer: string | null = CONSUMER) => {
    const raw = JSON.stringify(body);
    const headers = internalHeaders('POST', PATH, raw, t.clock.now(), consumer ? { consumer, consumerName: 'Sam' } : {});
    if (key) headers['Idempotency-Key'] = key;
    return http().post(PATH).set(headers).send(raw);
  };
  const body = (over: Record<string, unknown> = {}) => ({
    siteRef: `site_${siteId}`,
    lines: [{ listingId: bag, quantity: 1 }],
    fulfilmentType: 'SELF_COLLECT',
    termsAccepted: true,
    saveCard: false,
    expectedTotalMinor: 600,
    ...over,
  });
  const fails = (res: request.Response, status: number, code: string) => {
    expect(res.status).toBe(status);
    return ErrorBodySchema.parse(res.body) && expect(res.body).toMatchObject({ code });
  };
  const listing = (publicId: string) => t.prisma.saversListing.findUniqueOrThrow({ where: { publicId } });
  /** R-INV-02 invariant: quantityReserved = Σ HELD reservation units. */
  const expectReservedMatchesHeld = async (publicId: string) => {
    const l = await listing(publicId);
    const held = await t.prisma.stockReservation.aggregate({ _sum: { units: true }, where: { listingId: l.id, status: StockReservationStatus.HELD } });
    expect(l.quantityReserved).toBe(held._sum.units ?? 0);
  };

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    process.env.SAVERS_ENABLED = 'true';
    t.payments.fakeReset();
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    await prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    await markets().invalidateMarket('AU');
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_SINGLE, name: 'Local Bakery', venueType: VenueType.BAKERY, region: 'AU' })).id;
    siteId = (
      await createSite(prisma, orgId, {
        name: 'South Yarra', address: '123 Toorak Rd, South Yarra VIC 3141', postcode: '3141', marketCode: 'AU',
        timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng, collectionInstructions: 'Front counter.',
      })
    ).id;
    await prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    await prisma.orgModule.create({ data: { organisationId: orgId, module: ModuleKey.SAVERS, enabled: true } });
    await prisma.saversActivation.create({
      data: { organisationId: orgId, status: SaversActivationStatus.ACTIVE, termsVersion: SAVERS_TERMS_VERSION, activatedAt: NOW, acceptedAt: NOW },
    });
    await prisma.payoutAccount.create({
      data: { organisationId: orgId, provider: 'FAKE', providerAccountId: 'acct_ready', country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
    });
    const ownerUser = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: ownerUser.id, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: ownerUser.id, orgId, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.SUPER_ADMIN });
    bag = (await insertListing(prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng })).publicId;
  });

  it('creates a PENDING_PAYMENT order, reserves the units and returns the payment sheet (201)', async () => {
    const req = body();
    const res = await checkout(req).expect(201);
    const out = CheckoutResponseSchema.parse(res.body);
    expect(out).toMatchObject({ totalMinor: 600, currency: 'AUD', savingMinor: 1200, payment: { provider: 'FAKE', merchantCountry: 'AU' } });
    expect(out.reference).toMatch(ORDER_REFERENCE);
    expect(out.reservationExpiresAt).toBe(new Date(NOW.getTime() + 600_000).toISOString());

    const order = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: out.orderId }, include: { lines: true, events: true } });
    expect(order).toMatchObject({
      status: 'PENDING_PAYMENT', grossMinor: 600, savingMinor: 1200, termsVersion: SAVERS_CONSUMER_TERMS_VERSION,
      collectionStart: new Date('2026-11-30T04:00:00Z'), collectionEnd: new Date('2026-11-30T06:00:00Z'),
    });
    expect(order.paymentIntentId).toMatch(/^pi_fake_/);
    expect(order.lines).toEqual([expect.objectContaining({ name: 'Bakery Bag', quantity: 1, unitPriceMinor: 600, referencePriceMinor: 1800 })]);
    expect(order.events.map((e) => e.type)).toEqual(['CREATED']);
    expect((await listing(bag)).quantityReserved).toBe(1);
    await expectReservedMatchesHeld(bag);

    const consumer = await t.prisma.consumer.findUniqueOrThrow({ where: { consumerRef: CONSUMER } });
    expect(consumer.providerCustomerId).toBe(out.payment.customerId);
    expect(await t.prisma.paymentRecord.count({ where: { orderId: order.id } })).toBe(1);
    recordFixture('internal/checkout.json', req, 'request');
    recordFixture('internal/checkout.json', out, 'response201');
  });

  describe('R-ORD-05 idempotency', () => {
    it('same key + same body → the same order and one PaymentIntent', async () => {
      const key = randomUUID();
      const a = (await checkout(body(), key).expect(201)).body;
      const b = (await checkout(body(), key).expect(201)).body;
      expect(b.orderId).toBe(a.orderId);
      expect(b.payment.clientSecret).toBe(a.payment.clientSecret);
      expect(await t.prisma.saversOrder.count()).toBe(1);
      expect((await listing(bag)).quantityReserved).toBe(1);
      expect(t.payments.payments.size).toBe(1);
    });

    it('same key + different body → 409 SAVERS_IDEMPOTENCY_CONFLICT', async () => {
      const key = randomUUID();
      await checkout(body(), key).expect(201);
      const res = await checkout(body({ saveCard: true }), key);
      fails(res, 409, 'SAVERS_IDEMPOTENCY_CONFLICT');
      recordFixture('internal/checkout.json', res.body, 'response409IdempotencyConflict');
    });

    it('a double submit (in parallel) still makes one order', async () => {
      const key = randomUUID();
      const [a, b] = await Promise.all([checkout(body(), key), checkout(body(), key)]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(a.body.orderId).toBe(b.body.orderId);
      expect(await t.prisma.saversOrder.count()).toBe(1);
      await expectReservedMatchesHeld(bag);
    });

    it('the key is per consumer: another consumer with the same key gets their own order', async () => {
      const key = randomUUID();
      const a = (await checkout(body(), key).expect(201)).body;
      const b = (await checkout(body(), key, OTHER_CONSUMER).expect(201)).body;
      expect(b.orderId).not.toBe(a.orderId);
    });

    it('provider down → 503 SAVERS_PAYMENT_FAILED, units stay held; retry with the same key resumes', async () => {
      t.payments.failPayments = true;
      const key = randomUUID();
      fails(await checkout(body(), key), 503, 'SAVERS_PAYMENT_FAILED');
      const order = await t.prisma.saversOrder.findFirstOrThrow();
      expect(order.paymentIntentId).toBeNull();
      t.payments.failPayments = false;
      const res = (await checkout(body(), key).expect(201)).body;
      expect(res.orderId).toBe(order.publicId);
      expect((await t.prisma.saversOrder.findFirstOrThrow()).paymentIntentId).toMatch(/^pi_fake_/);
      expect((await listing(bag)).quantityReserved).toBe(1);
    });
  });

  describe('refusals', () => {
    it('missing Idempotency-Key or a non-uuid key → 400', async () => {
      expect((await checkout(body(), null)).status).toBe(400);
      expect((await checkout(body(), 'abc')).status).toBe(400);
    });

    it('no X-Saveful-Consumer → 401 INTERNAL_AUTH_INVALID', async () => {
      fails(await checkout(body(), randomUUID(), null), 401, 'INTERNAL_AUTH_INVALID');
    });

    it('DELIVERY → 400 SAVERS_DELIVERY_NOT_SUPPORTED; terms not ticked → 400 SAVERS_TERMS_REQUIRED', async () => {
      fails(await checkout(body({ fulfilmentType: 'DELIVERY' })), 400, 'SAVERS_DELIVERY_NOT_SUPPORTED');
      fails(await checkout(body({ termsAccepted: false })), 400, 'SAVERS_TERMS_REQUIRED');
      expect(await t.prisma.saversOrder.count()).toBe(0);
    });

    it('R-ORD-06: expectedTotalMinor ≠ server total → 409 SAVERS_PRICE_CHANGED with the new total', async () => {
      const res = await checkout(body({ expectedTotalMinor: 500 }));
      fails(res, 409, 'SAVERS_PRICE_CHANGED');
      expect(res.body.details).toEqual({ totalMinor: 600 });
      recordFixture('internal/checkout.json', res.body, 'response409PriceChanged');
      expect((await listing(bag)).quantityReserved).toBe(0);
    });

    it('more than remaining → 409 SAVERS_INSUFFICIENT_STOCK { listingId, available }', async () => {
      const res = await checkout(body({ lines: [{ listingId: bag, quantity: 6 }], expectedTotalMinor: 3600 }));
      fails(res, 409, 'SAVERS_INSUFFICIENT_STOCK');
      expect(res.body.details).toEqual({ listingId: bag, available: 5 });
      recordFixture('internal/checkout.json', res.body, 'response409InsufficientStock');
    });

    it('paused, ended or unknown listing → 409 SAVERS_LISTING_NOT_AVAILABLE', async () => {
      await t.prisma.saversListing.update({ where: { publicId: bag }, data: { status: SaversListingStatus.PAUSED } });
      const res = await checkout(body());
      fails(res, 409, 'SAVERS_LISTING_NOT_AVAILABLE');
      recordFixture('internal/checkout.json', res.body, 'response409NotAvailable');
      await t.prisma.saversListing.update({ where: { publicId: bag }, data: { status: SaversListingStatus.LIVE } });
      t.clock.at = new Date('2026-11-30T06:00:00Z');
      fails(await checkout(body()), 409, 'SAVERS_LISTING_NOT_AVAILABLE');
      t.clock.at = NOW;
      fails(await checkout(body({ lines: [{ listingId: 'cknotalisting', quantity: 1 }] })), 409, 'SAVERS_LISTING_NOT_AVAILABLE');
    });

    it('R-ORD-04: maxPerCustomer counts earlier live orders → 409 SAVERS_PURCHASE_LIMIT', async () => {
      await t.prisma.saversListing.update({ where: { publicId: bag }, data: { maxPerCustomer: 2 } });
      await checkout(body({ lines: [{ listingId: bag, quantity: 2 }], expectedTotalMinor: 1200 })).expect(201);
      const res = await checkout(body());
      fails(res, 409, 'SAVERS_PURCHASE_LIMIT');
      expect(res.body.details).toEqual({ listingId: bag, limit: 2, alreadyBought: 2 });
      await checkout(body(), randomUUID(), OTHER_CONSUMER).expect(201);
    });

    it('R-ORD-01: lines from another site, wrong siteRef, or windows that do not overlap → 400 SAVERS_INCOMPATIBLE_LINES', async () => {
      const otherSite = (await createSite(t.prisma, orgId, { name: 'Richmond', marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng })).id;
      const there = (await insertListing(t.prisma, { organisationId: orgId, siteId: otherSite, lat: HERE.lat, lng: HERE.lng })).publicId;
      const two = [{ listingId: bag, quantity: 1 }, { listingId: there, quantity: 1 }];
      fails(await checkout(body({ lines: two, expectedTotalMinor: 1200 })), 400, 'SAVERS_INCOMPATIBLE_LINES');
      fails(await checkout(body({ siteRef: `site_${otherSite}` })), 400, 'SAVERS_INCOMPATIBLE_LINES');
      const later = (
        await insertListing(t.prisma, {
          organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng,
          collectionStart: new Date('2026-11-30T06:00:00Z'), collectionEnd: new Date('2026-11-30T08:00:00Z'),
        })
      ).publicId;
      fails(await checkout(body({ lines: [{ listingId: bag, quantity: 1 }, { listingId: later, quantity: 1 }], expectedTotalMinor: 1200 })), 400, 'SAVERS_INCOMPATIBLE_LINES');
      expect((await listing(bag)).quantityReserved).toBe(0);
    });

    it('two lines at one site → one order over the overlapping window', async () => {
      const second = (
        await insertListing(t.prisma, {
          organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, name: 'Bread Bag', saverPriceMinor: 500, referencePriceMinor: 1500,
          collectionStart: new Date('2026-11-30T05:00:00Z'), collectionEnd: new Date('2026-11-30T07:00:00Z'),
        })
      ).publicId;
      const res = (await checkout(body({ lines: [{ listingId: bag, quantity: 1 }, { listingId: second, quantity: 2 }], expectedTotalMinor: 1600 })).expect(201)).body;
      expect(res).toMatchObject({ totalMinor: 1600, savingMinor: 1200 + 2000 });
      const order = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
      expect(order.collectionStart).toEqual(new Date('2026-11-30T05:00:00Z'));
      expect(order.collectionEnd).toEqual(new Date('2026-11-30T06:00:00Z'));
      expect((await checkout(body({ lines: [{ listingId: bag, quantity: 1 }, { listingId: bag, quantity: 1 }], expectedTotalMinor: 1200 }))).status).toBe(400);
    });

    it('404 while SAVERS_ENABLED is off', async () => {
      process.env.SAVERS_ENABLED = 'false';
      expect((await checkout(body())).status).toBe(404);
    });
  });

  it('sells the last unit: the listing goes SOLD_OUT and the next checkout gets 409 SAVERS_INSUFFICIENT_STOCK', async () => {
    await checkout(body({ lines: [{ listingId: bag, quantity: 5 }], expectedTotalMinor: 3000 })).expect(201);
    expect((await listing(bag)).status).toBe(SaversListingStatus.SOLD_OUT);
    const res = await checkout(body(), randomUUID(), OTHER_CONSUMER);
    fails(res, 409, 'SAVERS_INSUFFICIENT_STOCK');
    expect(res.body.details).toEqual({ listingId: bag, available: 0 });
  });

  describe('E11: the business edits a listing with units reserved', () => {
    const patch = (publicId: string, dto: Record<string, unknown>) =>
      http().patch(`/api/v1/savers/listings/${publicId}`).set({ Authorization: `Bearer ${owner}` }).send(dto);

    it('a price change does not touch the order; quantity cannot go below sold + reserved', async () => {
      const out = (await checkout(body({ lines: [{ listingId: bag, quantity: 2 }], expectedTotalMinor: 1200 })).expect(201)).body;
      const v = (await listing(bag)).version;
      await patch(bag, { version: v, saverPriceMinor: 500 }).expect(200);
      const order = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: out.orderId }, include: { lines: true } });
      expect(order.grossMinor).toBe(1200);
      expect(order.lines[0].unitPriceMinor).toBe(600);
      const res = await patch(bag, { version: v + 1, quantityTotal: 1 });
      fails(res, 400, 'SAVERS_QTY_BELOW_COMMITTED');
      await patch(bag, { version: v + 1, quantityTotal: 2 }).expect(200);
      expect((await listing(bag)).status).toBe(SaversListingStatus.SOLD_OUT);
      await expectReservedMatchesHeld(bag);
    });
  });

  describe('E14: snapshots (R-MKT-02)', () => {
    afterEach(async () => {
      await t.prisma.marketSettingVersion.deleteMany({ where: { reason: 'S7 E14 spec' } });
      await markets().invalidateMarket('AU');
    });

    it('a market settings or commission change after the order does not change it; the next order gets the new values', async () => {
      const first = (await checkout(body()).expect(201)).body;
      const before = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: first.orderId } });
      const market = await t.prisma.market.findUniqueOrThrow({ where: { code: 'AU' } });
      const latest = await t.prisma.marketSettingVersion.findFirstOrThrow({ where: { marketId: market.id }, orderBy: { effectiveFrom: 'desc' } });
      const { id: _id, createdAt: _c, allergenLabels, dateRules, ...rest } = latest;
      await t.prisma.marketSettingVersion.create({
        data: {
          ...rest,
          allergenLabels: allergenLabels as object,
          dateRules: dateRules as object,
          effectiveFrom: new Date(NOW.getTime() + 60_000),
          reason: 'S7 E14 spec',
          cancellationCutoffMinutes: before.cancellationCutoffMinutes + 30,
          noShowGraceMinutes: before.noShowGraceMinutes + 5,
        },
      });
      // Commission comes from the org override first (FeeService); a new one starts after the first order.
      await t.prisma.orgFeeOverride.create({
        data: { organisationId: orgId, module: ModuleKey.SAVERS, feeType: 'COMMISSION', calc: 'FLAT_BPS', rateBps: before.commissionBps + 500, effectiveFrom: new Date(NOW.getTime() + 60_000), reason: 'S7 E14 spec' },
      });
      await markets().invalidateMarket('AU');
      t.clock.at = new Date(NOW.getTime() + 120_000);

      const after = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: first.orderId } });
      expect(after).toEqual(before);
      const second = (await checkout(body(), randomUUID(), OTHER_CONSUMER).expect(201)).body;
      const next = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: second.orderId } });
      expect(next.commissionBps).toBe(before.commissionBps + 500);
      expect(next.cancellationCutoffMinutes).toBe(before.cancellationCutoffMinutes + 30);
      expect(next.noShowGraceMinutes).toBe(before.noShowGraceMinutes + 5);
    });

    it('GST is charged inside the price only when the business is GST-registered', async () => {
      const plain = (await checkout(body()).expect(201)).body;
      expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: plain.orderId } })).taxMinor).toBe(0);
      await t.prisma.organisationVerification.upsert({
        where: { organisationId: orgId },
        create: { organisationId: orgId, gstRegistered: true },
        update: { gstRegistered: true },
      });
      const gst = (await checkout(body(), randomUUID(), OTHER_CONSUMER).expect(201)).body;
      const order = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: gst.orderId } });
      expect(order.gstRegistered).toBe(true);
      expect(order.taxMinor).toBe(Math.round((600 * order.taxRateBps) / (10_000 + order.taxRateBps)));
    });
  });
});
