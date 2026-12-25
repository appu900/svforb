/**
 * npm run sell-more:dev-fixtures — LOCAL TEST DB ONLY (assert-test-db refuses anything else).
 *
 * The client's own example businesses (docs/savers/sell-more/TESTING.md §5), so every screen can be tried by hand.
 * Safe to run again: it deletes and rebuilds only its own organisations (names in BUSINESSES) and users
 * (`…@sellmore.test`). Each milestone adds its data here. Every login uses the password printed at the end.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { FoodType, ModuleKey, OrgRole, OrgType, PrismaClient, ProductKind, ProductScope, SiteRole, StorageKind } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { seedSavers } from '../prisma/seed-savers';
import { createPgPool } from '../src/infra/prisma/create-pg-pool';
import { assertTestDatabaseUrl } from './assert-test-db';

const PASSWORD = 'SellMore!2026';
const DOMAIN = 'sellmore.test';

interface Business {
  key: string;
  name: string;
  type: OrgType;
  site: { name: string; address: string; postcode: string; lat: number; lng: number };
  sellMoreOn: boolean;
}

export const BUSINESSES: readonly Business[] = [
  { key: 'dairy', name: 'Fresh Valley Dairy', type: OrgType.BUSINESS_SINGLE, sellMoreOn: true, site: { name: 'Dandenong', address: '12 Dairy Drive, Dandenong South VIC 3175', postcode: '3175', lat: -38.0203, lng: 145.2145 } },
  { key: 'greenleaf', name: 'Green Leaf Catering', type: OrgType.BUSINESS_SINGLE, sellMoreOn: false, site: { name: 'Port Melbourne', address: '80 Bay Street, Port Melbourne VIC 3207', postcode: '3207', lat: -37.8399, lng: 144.9423 } },
  { key: 'harbour', name: 'Harbour Wholesale', type: OrgType.BUSINESS_SINGLE, sellMoreOn: false, site: { name: 'Footscray', address: '5 Dock Road, Footscray VIC 3011', postcode: '3011', lat: -37.8, lng: 144.9 } },
  { key: 'northside', name: 'Northside Foodservice', type: OrgType.BUSINESS_SINGLE, sellMoreOn: false, site: { name: 'Preston', address: '200 High Street, Preston VIC 3072', postcode: '3072', lat: -37.7419, lng: 145.0009 } },
  { key: 'grower', name: 'Goulburn Orchards', type: OrgType.FARMER_PRODUCER, sellMoreOn: true, site: { name: 'Shepparton', address: '1 Orchard Lane, Shepparton VIC 3630', postcode: '3630', lat: -36.3805, lng: 145.3987 } },
  { key: 'pending', name: 'Bayside Bakers', type: OrgType.BUSINESS_SINGLE, sellMoreOn: false, site: { name: 'Brighton', address: '9 Church Street, Brighton VIC 3186', postcode: '3186', lat: -37.9134, lng: 144.9947 } },
  { key: 'suspended', name: 'Closed Gate Foods', type: OrgType.BUSINESS_SINGLE, sellMoreOn: true, site: { name: 'Altona', address: '3 Port Road, Altona VIC 3018', postcode: '3018', lat: -37.8676, lng: 144.8306 } },
];

const PRODUCTS = [
  { owner: 'dairy', name: 'Greek Yoghurt 1 kg', description: 'Plain Greek yoghurt.', categoryKey: 'DAIRY_EGGS', foodType: FoodType.READY_TO_EAT, storage: StorageKind.CHILLED, kg: '1.000', perCarton: 12, perPallet: 40, sku: 'FVD-GY1000', allergens: ['MILK'] },
  { owner: 'dairy', name: 'Natural Yoghurt 500 g', description: 'Natural yoghurt.', categoryKey: 'DAIRY_EGGS', foodType: FoodType.READY_TO_EAT, storage: StorageKind.CHILLED, kg: '0.500', perCarton: 12, perPallet: 60, sku: 'FVD-NY500', allergens: ['MILK'] },
  { owner: 'grower', name: 'Hass Avocados', description: 'Ripen 5–7 days.', categoryKey: 'FRUIT_VEG', foodType: FoodType.READY_TO_EAT, storage: StorageKind.AMBIENT, kg: '0.250', perCarton: 20, perPallet: 80, sku: null, allergens: [] },
] as const;

async function seed(prisma: PrismaClient): Promise<void> {
  await seedSavers(prisma);
  // Only our own rows, on a database assert-test-db has confirmed is the local test one.
  const old = await prisma.organisation.findMany({ where: { name: { in: BUSINESSES.map((b) => b.name) } }, select: { id: true } });
  const orgIds = old.map((o) => o.id);
  await prisma.siteAccess.deleteMany({ where: { organisationId: { in: orgIds } } });
  await prisma.site.deleteMany({ where: { organisationId: { in: orgIds } } });
  await prisma.organisation.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `@${DOMAIN}` } } });
  const passwordHash = await bcrypt.hash(PASSWORD, 10);

  for (const b of BUSINESSES) {
    const org = await prisma.organisation.create({
      data: { name: b.name, organizationType: b.type, address: b.site.address, region: 'AU', timezone: 'Australia/Melbourne' },
    });
    const site = await prisma.site.create({
      data: {
        organisationId: org.id,
        organisationName: b.site.name,
        name: b.site.name,
        address: b.site.address,
        postcode: b.site.postcode,
        marketCode: 'AU',
        state: 'VIC',
        timezone: 'Australia/Melbourne',
        latitude: b.site.lat,
        longitude: b.site.lng,
        contactName: 'Sam Nguyen',
        contactEmail: `${b.key}@${DOMAIN}`,
        contactMobile: '0395550142',
      },
    });
    for (const role of ['owner', 'staff'] as const) {
      const user = await prisma.user.create({
        data: {
          firstName: role === 'owner' ? 'Sam' : 'Alex',
          lastName: b.name.split(' ')[0],
          email: `${b.key}-${role}@${DOMAIN}`,
          passwordHash,
          phoneNumber: '',
          emailVerified: true,
        },
      });
      await prisma.orgMemeberShip.create({
        data: { userId: user.id, organisationId: org.id, orgRole: role === 'owner' ? OrgRole.SUPER_ADMIN : OrgRole.ORG_MEMBER },
      });
      await prisma.siteAccess.create({
        data: { userId: user.id, siteId: site.id, organisationId: org.id, siteRole: role === 'owner' ? SiteRole.SITE_ADMIN : SiteRole.STAFF, grantedBy: user.id },
      });
    }
    if (b.sellMoreOn) {
      await prisma.orgModule.create({ data: { organisationId: org.id, module: ModuleKey.SELL_MORE, enabled: true } });
    }
    for (const p of PRODUCTS.filter((x) => x.owner === b.key)) {
      await prisma.product.create({
        data: {
          organisationId: org.id,
          scope: ProductScope.ORG,
          kind: ProductKind.ITEM,
          name: p.name,
          description: p.description,
          categoryKey: p.categoryKey,
          foodType: p.foodType,
          storage: p.storage,
          netWeightKg: p.kg,
          itemsPerCarton: p.perCarton,
          cartonsPerPallet: p.perPallet,
          sku: p.sku,
          allergens: [...p.allergens],
        },
      });
    }
  }
}

async function main(): Promise<void> {
  assertTestDatabaseUrl(process.env.DATABASE_URL);
  const pool = createPgPool();
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    await seed(prisma);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
  console.log(`sell-more:dev-fixtures: ${BUSINESSES.length} businesses ready. Log in as <key>-owner@${DOMAIN} or <key>-staff@${DOMAIN}, password ${PASSWORD}`);
  console.log(`Keys: ${BUSINESSES.map((b) => b.key).join(', ')}`);
}

main().catch((err: Error) => {
  console.error(`sell-more:dev-fixtures: ${err.message}`);
  process.exit(1);
});
