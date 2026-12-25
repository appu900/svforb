import { AbnStatus, ModuleKey, Organisation, OrgRole, OrgType, PlatformRole, Prisma, Product, SellMoreBusinessType, SellMoreVerificationStatus, Site, User } from '@prisma/client';
import { Global, Module } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { seedSavers } from '../../../prisma/seed-savers';
import { EmailQueueService } from '../../../src/modules/notifications/queues/email.queue.service';
import { NotificationService } from '../../../src/modules/notifications/services/notification.service';
import { SellMoreJobRegistry } from '../../../src/modules/sell-more/jobs/job-registry';
import { SellMoreQueue } from '../../../src/modules/sell-more/jobs/sell-more.queue';
import { SellMoreWorker } from '../../../src/modules/sell-more/jobs/sell-more.worker';
import { SellMoreModule } from '../../../src/modules/sell-more/sell-more.module';
import { createSaversApp, SaversAppOptions, SaversTestApp } from '../../savers/utils/savers-app';
import { createOrganisation, createPlatformAdmin, createSite, createUser, truncateSellMore } from '../../utils/db';

/** 13 Dec 2026, 2pm Melbourne (AEDT). */
export const NOW = new Date('2026-12-13T03:00:00Z');
export const TERMS = 'DRAFT-2026-12';

export interface TestBusiness {
  org: Organisation;
  site: Site;
  user: User;
  token: string;
}

/** Records pushes and emails instead of sending them. */
export const sent = {
  push: [] as { type: string; users: string[]; title: string; body: string; deepLink: string }[],
  email: [] as { to: string; subject: string; text: string }[],
  /** An address that can't be reached */
  failFor: null as string | null,
  clear() {
    this.push = [];
    this.email = [];
    this.failFor = null;
  },
};
const fakePush = {
  send: (n: { title: string; body: string; data: { type: string }; deepLink: string; targetUserIds: string[] }) => {
    sent.push.push({ type: n.data.type, users: [...n.targetUserIds].sort(), title: n.title, body: n.body, deepLink: n.deepLink });
    return Promise.resolve({ notificationId: 0, message: '', targetCount: n.targetUserIds.length });
  },
};
const fakeEmail = {
  sendSaversNotification: (p: { to: string; subject: string; text: string }) => {
    if (p.to === sent.failFor) return Promise.reject(new Error('SMTP down'));
    sent.email.push({ to: p.to, subject: p.subject, text: p.text });
    return Promise.resolve();
  },
};
const senders = [
  { provide: NotificationService, useValue: fakePush },
  { provide: EmailQueueService, useValue: fakeEmail },
];
@Global()
@Module({ providers: senders, exports: [NotificationService, EmailQueueService] })
class TestSendersModule {}

/** Sends everything that is waiting. The rows get the database's own time, which is not the test clock. */
export async function sendNotices(t: SaversTestApp): Promise<void> {
  await t.prisma.sellMoreNotice.updateMany({ where: { status: 'PENDING' }, data: { nextTryAt: new Date(0) } });
  await runJob(t, 'notices.send');
}

/** The Savers test app plus Sell More, with SELL_MORE_ENABLED on. */
export async function createSellMoreApp(now = NOW, options: SaversAppOptions = {}): Promise<SaversTestApp> {
  process.env.SELL_MORE_ENABLED = 'true';
  return createSaversApp(now, {
    ...options,
    imports: [TestSendersModule, SellMoreModule, ...(options.imports ?? [])],
    configure: (builder) => {
      // Timers never run on their own in specs: `runJob` runs one.
      builder.overrideProvider(SellMoreQueue).useValue({}).overrideProvider(SellMoreWorker).useValue({});
      for (const s of senders) builder.overrideProvider(s.provide).useValue(s.useValue);
      options.configure?.(builder);
    },
  });
}

export const runJob = (t: SaversTestApp, name: string): Promise<void> => t.app.get(SellMoreJobRegistry).run(name);

/** Moves the test clock. */
export function setNow(t: SaversTestApp, at: string | Date): void {
  t.clock.at = new Date(at);
}

/** Clean tables, AU market live and the Sell More rates switched on (10% and $99) from 1 Jan 2026. */
export async function resetSellMore(t: SaversTestApp): Promise<void> {
  sent.clear();
  await truncateSellMore(t.prisma);
  await seedSavers(t.prisma);
  await t.prisma.market.update({ where: { code: 'AU' }, data: { status: 'LIVE' } });
  const from = new Date('2025-12-31T13:00:00Z');
  await t.prisma.feeSchedule.updateMany({ where: { module: ModuleKey.SELL_MORE, effectiveFrom: null }, data: { effectiveFrom: from } });
  await t.prisma.sellMoreMarketSetting.updateMany({ data: { effectiveFrom: from } });
}

export async function business(
  t: SaversTestApp,
  over: { name?: string; type?: OrgType; address?: string; state?: string; postcode?: string; lat?: number; lng?: number } = {},
): Promise<TestBusiness> {
  const org = await createOrganisation(t.prisma, {
    ...(over.name ? { name: over.name } : {}),
    organizationType: over.type ?? OrgType.BUSINESS_SINGLE,
    region: 'AU',
    timezone: 'Australia/Melbourne',
  });
  const site = await createSite(t.prisma, org.id, {
    organisationName: org.name,
    name: 'Main site',
    address: over.address ?? '12 Dairy Drive, Dandenong South VIC 3175',
    postcode: over.postcode ?? '3175',
    latitude: over.lat ?? -38.0203,
    longitude: over.lng ?? 145.2145,
    timezone: 'Australia/Melbourne',
    marketCode: 'AU',
    state: over.state ?? 'VIC',
  });
  const user = await createUser(t.prisma);
  await t.prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: org.id, orgRole: OrgRole.SUPER_ADMIN } });
  return { org, site, user, token: tokenFor(t, user, org, site) };
}

export function tokenFor(t: SaversTestApp, user: User, org: Organisation, site: Site | null): string {
  return t.token({ sub: user.id, email: user.email, orgId: org.id, orgType: org.organizationType, siteId: site?.id });
}

/** Everything a business needs to sell and buy, without going through the screens. */
export async function approve(t: SaversTestApp, b: TestBusiness, over: { seller?: boolean; buyer?: boolean; type?: SellMoreBusinessType; card?: boolean } = {}): Promise<void> {
  const seller = over.seller ?? true;
  await t.prisma.sellMoreProfile.create({
    data: {
      organisationId: b.org.id,
      isSeller: seller,
      isBuyer: over.buyer ?? true,
      businessType: over.type ?? SellMoreBusinessType.MANUFACTURER,
      contactName: 'Sam Seller',
      contactPhone: '0390000000',
      contactEmail: b.user.email,
      termsVersion: TERMS,
      termsAcceptedAt: NOW,
      termsAcceptedByUserId: b.user.id,
      submittedAt: NOW,
      reviewedAt: NOW,
      sellerApprovedAt: seller ? NOW : null,
    },
  });
  await t.prisma.organisationVerification.create({
    data: {
      organisationId: b.org.id,
      abn: '51824753556',
      abnStatus: AbnStatus.VALID,
      foodRegistrations: [{ state: b.site.state ?? 'VIC', number: 'REG-1' }],
      sellMoreStatus: SellMoreVerificationStatus.APPROVED,
    },
  });
  if (!seller) return;
  await t.prisma.orgModule.create({ data: { organisationId: b.org.id, module: ModuleKey.SELL_MORE, enabled: true } });
  if (over.card !== false) {
    await t.prisma.businessPaymentMethod.create({
      data: { organisationId: b.org.id, provider: 'FAKE', providerCustomerId: `cus_${b.org.id}`, providerPaymentMethodId: `pm_${b.org.id}`, brand: 'visa', last4: '4242', expMonth: 12, expYear: 2030 },
    });
  }
}

export async function adminToken(t: SaversTestApp): Promise<{ user: User; token: string }> {
  const user = await createPlatformAdmin(t.prisma);
  return { user, token: t.token({ sub: user.id, email: user.email, platformRole: PlatformRole.PLATFORM_ADMIN }) };
}

/** One call to the API. POSTs carry a new Idempotency-Key unless `key` is given. */
export function api(t: SaversTestApp, token: string) {
  const at = (path: string) => `/api/v1${path}`;
  const http = () => request(t.app.getHttpServer());
  return {
    get: (path: string) => http().get(at(path)).set('Authorization', `Bearer ${token}`),
    post: (path: string, body: object = {}, key: string = randomUUID()) =>
      http().post(at(path)).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(body),
    put: (path: string, body: object) => http().put(at(path)).set('Authorization', `Bearer ${token}`).send(body),
    patch: (path: string, body: object) => http().patch(at(path)).set('Authorization', `Bearer ${token}`).send(body),
    delete: (path: string) => http().delete(at(path)).set('Authorization', `Bearer ${token}`),
  };
}

export async function yoghurt(t: SaversTestApp, b: TestBusiness, over: Partial<Prisma.ProductUncheckedCreateInput> = {}): Promise<Product> {
  return t.prisma.product.create({
    data: {
      organisationId: b.org.id,
      scope: 'ORG',
      kind: 'ITEM',
      name: 'Greek Yoghurt 1 kg',
      description: 'Plain Greek yoghurt.',
      categoryKey: 'DAIRY_EGGS',
      foodType: 'READY_TO_EAT',
      storage: 'CHILLED',
      storageNotes: '0–4°C',
      allergens: ['MILK'],
      netWeightKg: '1.000',
      itemsPerCarton: 12,
      cartonsPerPallet: 40,
      sku: 'FVD-GY1000',
      ...over,
    },
  });
}

export function lotBody(product: Product, b: TestBusiness, over: Record<string, unknown> = {}) {
  return {
    productId: product.publicId,
    siteId: b.site.id,
    pallets: 20,
    batchNumber: 'L2391',
    foodDateType: 'BEST_BEFORE',
    foodDate: '2027-01-14',
    condition: 'GOOD',
    surplusReason: 'PRODUCTION_OVERRUN',
    locationNote: 'Bay 4',
    ...over,
  };
}

/** The client's M05/M06 example: $12.00 a carton, $440 a pallet, $8,000 the lot; 15 Dec to 10 Jan. */
export const EXAMPLE_TERMS = {
  formats: [
    { format: 'CARTON', enabled: true, priceMinor: 1200, minQuantity: 10, multipleOf: 5 },
    { format: 'PALLET', enabled: true, priceMinor: 44000, minQuantity: 1 },
    { format: 'WHOLE_LOT', enabled: true, priceMinor: 800000 },
    { format: 'UNIT', enabled: false },
  ],
  buyersCan: ['BUY_NOW', 'OFFER', 'QUESTION'],
  minimumOrderMinor: 25000,
  comparison: { type: 'NORMAL_WHOLESALE', format: 'CARTON', priceMinor: 1800, genuineConfirmed: true },
  availableFrom: '2026-12-13',
  availableUntil: '2027-01-10',
  pickupTimes: { days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], from: '06:00', to: '14:00' },
  deliveryMethods: ['BUYER_COLLECTS', 'THIRD_PARTY_FREIGHT'],
  freightPaidBy: 'BUYER',
  loadingNotes: 'Forklift on site. Refrigerated transport needed.',
  buyerStates: [] as string[],
  hideSellerName: true,
  resaleLimits: ['NOT_FOR_RETAIL'],
};

/** A lot and a listing of it, published through the API. */
export async function publishedListing(t: SaversTestApp, b: TestBusiness, over: Record<string, unknown> = {}, lot: Record<string, unknown> = {}, product?: Product) {
  const me = api(t, b.token);
  const p = product ?? (await yoghurt(t, b));
  const created = (await me.post('/sell-more/lots', lotBody(p, b, lot)).expect(201)).body;
  const draft = (await me.post('/sell-more/listings', { lotId: created.id, quantity: { format: 'WHOLE_LOT', amount: 1 } }).expect(201)).body;
  const saved = (await me.patch(`/sell-more/listings/${draft.id}`, { version: draft.version, ...EXAMPLE_TERMS, ...over }).expect(200)).body;
  const live = (await me.post(`/sell-more/listings/${draft.id}/publish`, { version: saved.version, declarationAccepted: true, termsVersion: TERMS }).expect(200)).body;
  return { product: p, lot: created, listing: live };
}

/** Everything about a seller that a buyer must not be able to read while the name is hidden (T18). */
export function secretsOf(b: TestBusiness, lot: { batchNumber: string }, product: Product): string[] {
  return [b.org.name, b.site.name ?? '', b.site.address, `"organisationId"`, b.user.email, lot.batchNumber, product.sku ?? '', product.publicId, String(b.site.latitude), String(b.site.longitude)].filter(Boolean);
}

export function expectNoSecrets(body: unknown, secrets: string[]): void {
  const text = JSON.stringify(body);
  for (const s of secrets) expect(text).not.toContain(s);
}

/** A Buy Now body for this buyer; the default is scenario 1: 40 cartons at $12. */
export function buyBody(b: TestBusiness, over: Record<string, unknown> = {}) {
  return { siteId: b.site.id, format: 'CARTON', quantity: 40, deliveryMethod: 'BUYER_COLLECTS', acceptedResaleLimits: ['NOT_FOR_RETAIL'], expectedGoodsMinor: 48000, ...over };
}

export function offerBody(b: TestBusiness, over: Record<string, unknown> = {}) {
  return { siteId: b.site.id, format: 'WHOLE_LOT', quantity: 1, deliveryMethod: 'BUYER_COLLECTS', acceptedResaleLimits: ['NOT_FOR_RETAIL'], priceMinor: 700000, ...over };
}

/** Buys and confirms, as both sides would. */
export async function confirmedOrder(t: SaversTestApp, seller: TestBusiness, buyer: TestBusiness, listingId: string, over: Record<string, unknown> = {}, confirm: Record<string, unknown> = {}) {
  const order = (await api(t, buyer.token).post(`/sell-more/market/${listingId}/buy`, buyBody(buyer, over)).expect(201)).body;
  return (await api(t, seller.token).post(`/sell-more/orders/${order.id}/confirm`, { version: order.version, ...confirm }).expect(200)).body;
}

/** …collected, and answered by the buyer with `accepted` of what was ordered. */
export async function finishedOrder(t: SaversTestApp, seller: TestBusiness, buyer: TestBusiness, listingId: string, over: Record<string, unknown> = {}, accepted?: number, reason = 'DAMAGED') {
  const order = await confirmedOrder(t, seller, buyer, listingId, over);
  const collected = (await api(t, seller.token).post(`/sell-more/orders/${order.id}/collected`, { version: order.version }).expect(200)).body;
  const amount = accepted ?? collected.receive.orderedQuantity;
  return (
    await api(t, buyer.token)
      .post(`/sell-more/orders/${order.id}/receive`, { version: collected.version, format: collected.receive.format, acceptedQuantity: amount, ...(amount < collected.receive.orderedQuantity ? { reason } : {}) })
      .expect(200)
  ).body;
}

/** Nothing is ever promised twice, whatever happened before. */
export async function expectStockAddsUp(t: SaversTestApp): Promise<void> {
  for (const l of await t.prisma.sellMoreListing.findMany({ include: { holds: true } })) {
    const active = l.holds.filter((h) => h.status === 'ACTIVE').reduce((n, h) => n + h.units, 0);
    expect(l.heldUnits).toBe(active);
    expect(l.heldUnits + l.soldUnits + l.withdrawnUnits).toBeLessThanOrEqual(l.totalUnits);
  }
  for (const lot of await t.prisma.stockLot.findMany()) {
    expect(lot.listedUnits).toBeGreaterThanOrEqual(0);
    expect(lot.listedUnits + lot.soldUnits + lot.movedOutUnits + lot.pendingReturnUnits).toBeLessThanOrEqual(lot.totalUnits);
  }
}
