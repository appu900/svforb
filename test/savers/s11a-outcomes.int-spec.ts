/**
 * S11a against the local test DB: the food outcome ledger (R-MFC-01/02, R-LST-22) and the Connect handoff
 * (R-CON-01..03).
 * - A relist chain never double counts: every outcome attaches to the root listing, and the food outcomes add up to
 *   the root's units once (NO_SHOW is commercial only, not food).
 * - Tracked stock: relist and donate move units through the one stock balance (R-PRD-03).
 * - Donate now creates a real Connect listing through FoodListingService, visible to charities; DONATED outcomes are
 *   written only when a charity collects (hook + repair sweep), with the charity as recipient and units shared by kg.
 */
import { randomUUID } from 'crypto';
import {
  BillingModule,
  ClaimStatus,
  Consumer,
  FoodDateType,
  FoodType,
  ModuleKey,
  OrgRole,
  OrgType,
  PlanScope,
  Product,
  ProductKind,
  ProductScope,
  SaversActivationStatus,
  SaversListing,
  SaversOrder,
  StorageKind,
  SubscriptionStatus,
} from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { Jwtpayload } from '../../src/modules/auth/interface/jwt.interface';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { FoodListingService } from '../../src/modules/foodlisting/services/food.listing.service';
import { MfcClaimHookService } from '../../src/modules/make-food-count/services/mfc-claim-hook.service';
import { ConsumerContextService } from '../../src/modules/internal-api/consumer-context.service';
import { DonationOutcomeService, unitShare } from '../../src/modules/marketplace-core/outcomes/donation-outcome.service';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { CheckoutService } from '../../src/modules/savers/checkout/checkout.service';
import { NoShowService } from '../../src/modules/savers/collections/no-show.service';
import { RedemptionService } from '../../src/modules/savers/collections/redemption.service';
import { writeLineOutcomes } from '../../src/modules/savers/collections/food-outcomes';
import { ListingLifecycleService } from '../../src/modules/savers/listings/listing-lifecycle.service';
import { LISTING_STOCK_SOURCE } from '../../src/modules/savers/listings/listings.constants';
import { RemainingService } from '../../src/modules/savers/listings/remaining.service';
import { OrderPaymentService } from '../../src/modules/savers/orders/order-payment.service';
import { ProductAccessPolicy, ProductCaller } from '../../src/modules/savers/products/product-access';
import { StockService } from '../../src/modules/savers/stock/stock.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const IN_WINDOW = new Date('2026-11-30T04:30:00Z');
const AFTER_NO_SHOW = new Date('2026-11-30T06:31:00Z');
const RELIST_IN_WINDOW = new Date('2026-11-30T08:15:00Z');
const RELIST_AFTER = new Date('2026-11-30T09:01:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const CONNECT_TABLES = ['food_record_events', 'food_record_listing_links', 'food_record_lines', 'food_records', 'claim_items', 'food_claims', 'food_items', 'listing_activity', 'food_listings', 'idempotency_keys'];

describe('S11a outcomes ledger and Connect handoff (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let ownerId: number;
  let user: Jwtpayload;
  let caller: ProductCaller;
  let buyer: Consumer;
  let yoghurt: Product;
  const remainingFood = () => t.app.get(RemainingService);
  const stock = () => t.app.get(StockService);

  const paidOrder = async (listing: SaversListing, quantity: number): Promise<SaversOrder> => {
    const res = await t.app.get(CheckoutService).checkout(buyer, randomUUID(), {
      siteRef: `site_${siteId}`,
      lines: [{ listingId: listing.publicId, quantity }],
      fulfilmentType: 'SELF_COLLECT',
      termsAccepted: true,
      saveCard: false,
      expectedTotalMinor: listing.saverPriceMinor * quantity,
    });
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await t.app.get(OrderPaymentService).onPaymentSignal(pending.paymentIntentId!, 'SUCCEEDED');
    return t.prisma.saversOrder.findUniqueOrThrow({ where: { id: pending.id } });
  };
  const collect = (order: SaversOrder) =>
    t.app.get(RedemptionService).redeem(order.publicId, { type: 'BUSINESS_USER', userId: ownerId, siteId }, randomUUID());

  /** A published product listing as publish leaves it: its units allocated from the product's stock at the site. */
  const productListing = async (quantityTotal: number, over: Partial<SaversListing> = {}): Promise<SaversListing> => {
    const l = await insertListing(t.prisma, {
      organisationId: orgId,
      siteId,
      lat: HERE.lat,
      lng: HERE.lng,
      productId: yoghurt.id,
      kind: ProductKind.ITEM,
      name: 'Greek yoghurt pot 170 g',
      categoryKey: 'DAIRY_EGGS',
      storage: StorageKind.CHILLED,
      saverPriceMinor: 200,
      referencePriceMinor: 450,
      quantityTotal,
      ...over,
    });
    await stock().allocate({ productId: yoghurt.id, siteId, pathway: 'SAVERS', units: quantityTotal, source: { type: LISTING_STOCK_SOURCE, id: l.publicId } });
    return t.prisma.saversListing.update({ where: { id: l.id }, data: { rootListingId: l.id } });
  };
  const donateBody = (units: number, weightKg?: number) => ({
    units,
    ...(weightKg === undefined ? {} : { weightKg }),
    pickupFrom: new Date('2026-11-30T06:00:00Z'),
    pickupBy: new Date('2026-11-30T08:00:00Z'),
    declarationAccepted: true,
  });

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
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, name: 'Corner Grocer', region: 'AU' })).id;
    await prisma.orgSubscription.create({ data: { organisationId: orgId, planId: plan.id, status: SubscriptionStatus.ACTIVE } });
    siteId = (
      await createSite(prisma, orgId, {
        name: 'South Yarra',
        marketCode: 'AU',
        timezone: 'Australia/Melbourne',
        latitude: HERE.lat,
        longitude: HERE.lng,
        address: '1 Chapel St, South Yarra VIC',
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
    ownerId = (await createUser(prisma)).id;
    await prisma.orgMemeberShip.create({ data: { userId: ownerId, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    user = { sub: ownerId, email: 'owner@example.test', platformRole: 'ORG_USER', orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN };
    caller = await t.app.get(ProductAccessPolicy).resolve(user);
    buyer = await t.app.get(ConsumerContextService).resolve('usr_665f1c2ab3d4e5f6a7b8c9d0', 'Sam');
    yoghurt = await prisma.product.create({
      data: {
        organisationId: orgId,
        scope: ProductScope.ORG,
        kind: ProductKind.ITEM,
        name: 'Greek yoghurt pot 170 g',
        description: 'Plain Greek yoghurt',
        categoryKey: 'DAIRY_EGGS',
        foodType: FoodType.READY_TO_EAT,
        storage: StorageKind.CHILLED,
        netWeightKg: 0.5,
      },
    });
    await stock().setOnHand(yoghurt.id, siteId, 20, { type: 'MANUAL', id: 'count-1' });
  });

  it('E15 relist + donate after a no-show (R-LST-22, R-MFC-02): food outcomes add up to the root’s units once', async () => {
    const root = await productListing(10);
    const collected = await paidOrder(root, 3);
    const noShow = await paidOrder(root, 1);
    t.clock.at = IN_WINDOW;
    await collect(collected);
    t.clock.at = AFTER_NO_SHOW;
    expect(await t.app.get(NoShowService).markNoShow(noShow.id)).toBe(true);
    expect(await t.app.get(ListingLifecycleService).end(root.id)).toBe(true);
    // The 3 collected units left stock on hand at collection (SOLD, ref = the order); the end gave the 6 unsold
    // back to "not listed"; only the no-show unit stays allocated until the business decides what to do with it.
    expect(await stock().summary(yoghurt.id, siteId)).toMatchObject({ onHandUnits: 17, listedSavers: 1, notListed: 16 });
    expect(await t.prisma.stockMovement.findMany({ where: { type: 'SOLD' }, select: { units: true, refType: true, refId: true } })).toEqual([
      { units: -3, refType: 'SAVERS_ORDER', refId: collected.publicId },
    ]);

    const relisted = await remainingFood().relist(caller, root.publicId, {
      referencePriceMinor: 450,
      saverPriceMinor: 150,
      quantityTotal: 7,
      collectionStart: new Date('2026-11-30T08:00:00Z'),
      collectionEnd: new Date('2026-11-30T09:00:00Z'),
      foodDateType: FoodDateType.BEST_BEFORE,
      foodDate: '2026-12-02',
      declarationAccepted: true,
      termsVersion: SAVERS_TERMS_VERSION,
      noShowUnitsConfirmed: true,
    });
    const second = await t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: relisted.id } });
    expect(second).toMatchObject({ relistOfId: root.id, rootListingId: root.id, productId: yoghurt.id, status: 'LIVE' });
    // The no-show unit left the root's allocation (RELISTED); the new listing holds all 7.
    expect(await stock().summary(yoghurt.id, siteId)).toMatchObject({ onHandUnits: 17, listedSavers: 7, notListed: 10 });
    expect(await t.prisma.stockMovement.findMany({ where: { refId: root.publicId, type: 'RELISTED' }, select: { units: true } })).toEqual([{ units: -1 }]);

    const again = await paidOrder(second, 5);
    t.clock.at = RELIST_IN_WINDOW;
    await collect(again);
    expect(await stock().summary(yoghurt.id, siteId)).toMatchObject({ onHandUnits: 12, listedSavers: 2, notListed: 10 });
    t.clock.at = RELIST_AFTER;
    // One of the two left goes to a charity, the other is thrown away.
    const { foodListingId } = await remainingFood().donate(
      caller,
      user,
      second.publicId,
      { ...donateBody(1), pickupFrom: RELIST_AFTER, pickupBy: new Date('2026-11-30T11:00:00Z') },
      randomUUID(),
    );
    const charity = await createOrganisation(t.prisma, { organizationType: OrgType.CHARITY_SINGLE, name: 'Food Bank' });
    const item = await t.prisma.foodItem.findFirstOrThrow({ where: { listingId: foodListingId } });
    const pickup = await t.prisma.foodClaim.create({
      data: {
        listingId: foodListingId,
        claimantOrgId: charity.id,
        status: ClaimStatus.COLLECTED,
        collectedAt: new Date('2026-11-30T10:00:00Z'),
        claimItems: { create: [{ foodItemId: item.id, qtyKg: 0.5 }] },
      },
    });
    await t.app.get(DonationOutcomeService).onClaimCollected(pickup.id);
    await remainingFood().close(caller, second.publicId, { outcome: 'DISCARDED' });

    const outcomes = await t.prisma.foodOutcome.findMany({ orderBy: { id: 'asc' } });
    expect(new Set(outcomes.map((o) => o.rootListingId))).toEqual(new Set([root.id]));
    const units = (pathway: string) => outcomes.filter((o) => o.pathway === pathway).reduce((sum, o) => sum + o.units, 0);
    expect({ sold: units('SOLD_TO_CONSUMER'), noShow: units('NO_SHOW'), donated: units('DONATED'), discarded: units('DISCARDED') }).toEqual({
      sold: 8,
      noShow: 1,
      donated: 1,
      discarded: 1,
    });
    const food = outcomes.filter((o) => o.pathway !== 'NO_SHOW').reduce((sum, o) => sum + o.units, 0);
    expect(food).toBe(root.quantityTotal);
    expect(outcomes.find((o) => o.pathway === 'DISCARDED')).toMatchObject({ weightKg: expect.anything(), weightBasis: 'ESTIMATED' });
    expect(Number(outcomes.find((o) => o.pathway === 'DISCARDED')!.weightKg)).toBe(0.5);
    expect(outcomes.find((o) => o.pathway === 'DONATED')).toMatchObject({ recipientOrganisationId: charity.id, weightBasis: 'MEASURED' });

    // A retried collection writes nothing new (unique on source + pathway).
    const lines = await t.prisma.saversOrderLine.findMany({ where: { orderId: again.id } });
    await t.prisma.$transaction((tx) => writeLineOutcomes(tx, again, lines, 'SOLD_TO_CONSUMER', RELIST_AFTER));
    expect(await t.prisma.foodOutcome.count()).toBe(outcomes.length);
    // Nothing is left anywhere in the chain.
    expect(await remainingFood().remaining(caller, root.publicId)).toEqual({ remaining: 0, eligibleForRelist: false, eligibleForDonate: false, noShowUnits: 0 });
    expect(await remainingFood().remaining(caller, second.publicId)).toMatchObject({ remaining: 0, noShowUnits: 0 });
  });

  it('donating a tracked product: weight from net weight, units leave stock on hand (DONATED), listing stays live', async () => {
    const l = await productListing(10);
    const { foodListingId } = await remainingFood().donate(caller, user, l.publicId, donateBody(4), randomUUID());

    expect(await t.prisma.saversConnectLink.findUniqueOrThrow({ where: { foodListingId } })).toMatchObject({ units: 4 });
    expect(Number((await t.prisma.saversConnectLink.findUniqueOrThrow({ where: { foodListingId } })).weightKg)).toBe(2);
    expect(await t.prisma.foodListing.findUniqueOrThrow({ where: { id: foodListingId } })).toMatchObject({ totalQtyKg: 2, needsRefrigeration: true });
    expect(await stock().summary(yoghurt.id, siteId)).toMatchObject({ onHandUnits: 16, listedSavers: 6, offeredConnect: 0, notListed: 10 });
    const movements = await t.prisma.stockMovement.findMany({
      where: { productId: yoghurt.id, type: { in: ['DONATED', 'WITHDRAWN', 'LISTED'] }, refType: { not: 'MANUAL' } },
      orderBy: { id: 'asc' },
      select: { type: true, pathway: true, units: true },
    });
    expect(movements.slice(1)).toEqual([
      { type: 'WITHDRAWN', pathway: 'SAVERS', units: -4 },
      { type: 'LISTED', pathway: 'CONNECT', units: 4 },
      { type: 'DONATED', pathway: 'CONNECT', units: -4 },
    ]);
    expect(await t.prisma.saversListing.findUniqueOrThrow({ where: { id: l.id } })).toMatchObject({ status: 'LIVE', quantityWithdrawn: 4 });
  });

  it('R-CON-01..03: a real Connect listing for charities; DONATED outcomes only on collection, by kg, hook + sweep, once', async () => {
    const l = await insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 6 });
    const { foodListingId } = await remainingFood().donate(caller, user, l.publicId, donateBody(4, 2), randomUUID());

    // Visible like any Connect listing (charities see ACTIVE listings with their items).
    const visible = await t.app.get(FoodListingService).getListingById(foodListingId);
    expect(visible).toMatchObject({ id: foodListingId, status: 'ACTIVE', totalQtyKg: 2 });
    expect(t.connectQueue.newListings.map((n) => n.listingId)).toEqual([foodListingId]);
    expect(await t.prisma.foodOutcome.count()).toBe(0);

    const charity = await createOrganisation(t.prisma, { organizationType: OrgType.CHARITY_SINGLE, name: 'Food Bank' });
    const item = await t.prisma.foodItem.findFirstOrThrow({ where: { listingId: foodListingId } });
    const claim = async (kg: number, status: ClaimStatus) =>
      t.prisma.foodClaim.create({
        data: {
          listingId: foodListingId,
          claimantOrgId: charity.id,
          status,
          collectedAt: status === ClaimStatus.COLLECTED ? new Date('2026-11-30T07:00:00Z') : null,
          claimItems: { create: [{ foodItemId: item.id, qtyKg: kg }] },
        },
      });
    const hooks = t.app.get(DonationOutcomeService);

    const pending = await claim(1, ClaimStatus.CONFIRMED);
    await hooks.onClaimCollected(pending.id);
    expect(await t.prisma.foodOutcome.count()).toBe(0);

    const first = await claim(0.5, ClaimStatus.COLLECTED);
    await hooks.onClaimCollected(first.id);
    await hooks.onClaimCollected(first.id);
    const one = await t.prisma.foodOutcome.findMany();
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({
      module: 'SAVERS',
      pathway: 'DONATED',
      sourceType: 'CONNECT_CLAIM',
      sourceId: String(first.id),
      siteId,
      organisationId: orgId,
      rootListingId: l.id,
      units: 1,
      weightBasis: 'MEASURED',
      recipientOrganisationId: charity.id,
      occurredAt: new Date('2026-11-30T07:00:00Z'),
    });
    expect(Number(one[0].weightKg)).toBe(0.5);

    // Collected another way (driver pickup): the hook never saw it, the sweep records it, the rest of the units.
    await t.prisma.foodClaim.update({ where: { id: pending.id }, data: { status: ClaimStatus.COLLECTED, collectedAt: new Date('2026-11-30T07:30:00Z') } });
    const last = await claim(0.5, ClaimStatus.COLLECTED);
    expect(await hooks.sweep()).toBe(2);
    expect(await hooks.sweep()).toBe(0);
    const all = await t.prisma.foodOutcome.findMany({ orderBy: { sourceId: 'asc' } });
    expect(all.reduce((sum, o) => sum + o.units, 0)).toBe(4);
    expect(all.reduce((sum, o) => sum + Number(o.weightKg), 0)).toBe(2);
    expect(all.find((o) => o.sourceId === String(last.id))).toBeDefined();

    // Never throws, never counts unrelated claims.
    await expect(hooks.onClaimCollected(999_999)).resolves.toBeUndefined();
  });

  it('units taken while the Connect listing was being created: it is cancelled, 409 SAVERS_INSUFFICIENT_STOCK, nothing moved', async () => {
    const l = await insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 3 });
    const connect = t.app.get(FoodListingService);
    const create = connect.createListing.bind(connect);
    const spy = jest.spyOn(connect, 'createListing').mockImplementationOnce(async (...args: Parameters<FoodListingService['createListing']>) => {
      const created = await create(...args);
      await t.prisma.saversListing.update({ where: { id: l.id }, data: { quantitySold: 2 } }); // bought meanwhile
      return created;
    });
    try {
      await expect(remainingFood().donate(caller, user, l.publicId, donateBody(3, 1.5), randomUUID())).rejects.toMatchObject({
        response: { code: 'SAVERS_INSUFFICIENT_STOCK', details: { listingId: l.publicId, available: 1 } },
      });
    } finally {
      spy.mockRestore();
    }
    expect(await t.prisma.foodListing.findMany({ select: { status: true } })).toEqual([{ status: 'CANCELLED' }]);
    expect(await t.prisma.saversConnectLink.count()).toBe(0);
    expect(await t.prisma.saversListing.findUniqueOrThrow({ where: { id: l.id } })).toMatchObject({ quantityWithdrawn: 0 });
    expect(await t.prisma.stockMovement.count({ where: { refId: l.publicId } })).toBe(0);
  });

  it('unitShare: rounded down until every kg is collected, then all the units', () => {
    expect(unitShare(4, 2, 0.5)).toBe(1);
    expect(unitShare(4, 2, 1.9)).toBe(3);
    expect(unitShare(4, 2, 2)).toBe(4);
    expect(unitShare(4, 2, 1.9996)).toBe(4);
    expect(unitShare(3, 0, 0)).toBe(3);
  });
  it('S13 follow-up: the hourly sweep records Make Food Count events for claims collected without the hook, once', async () => {
    const l = await insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 6 });
    const { foodListingId } = await remainingFood().donate(caller, user, l.publicId, donateBody(4, 2), randomUUID());
    const item = await t.prisma.foodItem.findFirstOrThrow({ where: { listingId: foodListingId } });
    const record = await t.prisma.foodRecord.create({
      data: {
        organisationId: orgId,
        siteId,
        createdById: ownerId,
        updatedById: ownerId,
        clientRequestId: randomUUID(),
        lines: { create: [{ clientKey: 'line-1', source: 'OVERPRODUCTION', category: 'DAIRY', qtyKg: 2 }] },
      },
      include: { lines: true },
    });
    await t.prisma.foodRecordListingLink.create({
      data: { recordId: record.id, lineId: record.lines[0].id, listingId: foodListingId, foodItemId: item.id, kind: 'EDIBLE', listedQtyKg: 2 },
    });
    const charity = await createOrganisation(t.prisma, { organizationType: OrgType.CHARITY_SINGLE, name: 'Food Bank' });
    const claim = (kg: number, collectedAt: Date) =>
      t.prisma.foodClaim.create({
        data: { listingId: foodListingId, claimantOrgId: charity.id, status: ClaimStatus.COLLECTED, collectedAt, claimItems: { create: [{ foodItemId: item.id, qtyKg: kg }] } },
      });
    const now = new Date('2026-11-30T08:00:00Z');
    const byDriver = await claim(0.5, new Date('2026-11-30T07:00:00Z')); // a path that skipped the hook
    const viaHook = await claim(0.5, new Date('2026-11-30T07:10:00Z'));
    const justNow = await claim(0.5, new Date('2026-11-30T07:55:00Z')); // may still be inside its own hook call
    const hook = t.app.get(MfcClaimHookService);
    await hook.onClaimResolved(t.prisma as never, viaHook.id, ClaimStatus.COLLECTED);

    expect(await hook.sweepCollected(t.prisma as never, now)).toBe(1);
    expect(await hook.sweepCollected(t.prisma as never, now)).toBe(0);
    const events = await t.prisma.foodRecordEvent.findMany({ where: { recordId: record.id, type: 'CLAIM_COLLECTED' }, orderBy: { id: 'asc' } });
    expect(events.map((e) => (e.after as { claimId: number }).claimId)).toEqual([viaHook.id, byDriver.id]);
    expect(events.every((e) => e.lineId === record.lines[0].id && e.actorUserId === null)).toBe(true);
    // Ten minutes later the last one is settled and recorded too.
    expect(await hook.sweepCollected(t.prisma as never, new Date('2026-11-30T08:10:00Z'))).toBe(1);
    expect(await t.prisma.foodRecordEvent.count({ where: { type: 'CLAIM_COLLECTED' } })).toBe(3);
    expect(justNow.id).toBeGreaterThan(0);
  });
});
