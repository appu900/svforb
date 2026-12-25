import { AbnStatus, ModuleKey, Organisation, OrgRole, OrgType, PlatformRole, Prisma, Product, SellMoreBusinessType, SellMoreVerificationStatus, Site, User } from '@prisma/client';
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { seedSavers } from '../../../prisma/seed-savers';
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

/** The Savers test app plus Sell More, with SELL_MORE_ENABLED on. */
export async function createSellMoreApp(now = NOW, options: SaversAppOptions = {}): Promise<SaversTestApp> {
  process.env.SELL_MORE_ENABLED = 'true';
  return createSaversApp(now, { ...options, imports: [SellMoreModule, ...(options.imports ?? [])] });
}

/** Clean tables, AU market live and the Sell More rates switched on (10% and $99) from 1 Jan 2026. */
export async function resetSellMore(t: SaversTestApp): Promise<void> {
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
