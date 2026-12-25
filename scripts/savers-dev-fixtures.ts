/**
 * npm run savers:dev-fixtures — data for trying Saveful Savers by hand (TESTING §3). LOCAL TEST DB ONLY; EMPTIES it first.
 *
 * One bakery with 2 sites, products and three weeks of orders. The orders are made through the same signed internal API
 * the consumer app's server uses, with the clock set back, so B11 to B24 and D01 to D03 show real records. Times count from
 * now: run it again when today's collection window is over. Six-digit collection codes for B13 are printed.
 */
import '../test/setup-env';
import { randomUUID } from 'crypto';
import { ModuleKey, OrgRole, OrgType, Product, ProductKind, SiteRole, VenueType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as request from 'supertest';
import { seedSavers } from '../prisma/seed-savers';
import { SAVERS_TERMS_VERSION } from '../src/modules/savers/activation/activation.constants';
import { NoShowService } from '../src/modules/savers/collections/no-show.service';
import { ListingLifecycleService } from '../src/modules/savers/listings/listing-lifecycle.service';
import { CollectionCodeCrypto } from '../src/modules/savers/orders/collection-code.crypto';
import { PayoutService } from '../src/modules/savers/payouts/payout.service';
import { internalHeaders } from '../test/savers/utils/internal-sign';
import { insertListing } from '../test/savers/utils/listing-factory';
import { createSaversApp, SaversTestApp } from '../test/savers/utils/savers-app';
import { createOrganisation, createPlatformAdmin, createSite, createUser, truncateSellMore, truncateTables } from '../test/utils/db';

const PASSWORD = 'Savers!2026';
const DOMAIN = 'savers.test';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HERE = { lat: -37.8396, lng: 144.9924 };
const BUYERS = Array.from({ length: 9 }, (_, i) => `usr_665f1c2ab3d4e5f6a7b8c9d${i}`);

async function seed(t: SaversTestApp): Promise<string[]> {
  const { prisma } = t;
  const real = Date.now();
  const at = (ms: number) => new Date(real + ms);
  await truncateSellMore(prisma);
  await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
  await seedSavers(prisma);

  // ─── The business ────────────────────────────────────────────────────────
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const org = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, name: 'Local Bakery', venueType: VenueType.BAKERY, region: 'AU', timezone: 'Australia/Melbourne' });
  const place = { marketCode: 'AU', state: 'VIC', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng };
  const sites = [
    await createSite(prisma, org.id, { name: 'South Yarra', address: '18 Toorak Road, South Yarra VIC 3141', postcode: '3141', ...place }),
    await createSite(prisma, org.id, { name: 'Richmond', address: '210 Swan Street, Richmond VIC 3121', postcode: '3121', ...place }),
  ];
  const owner = await createUser(prisma, { firstName: 'Jo', lastName: 'Taylor', email: `owner@${DOMAIN}`, passwordHash });
  const staff = await createUser(prisma, { firstName: 'Alex', lastName: 'Lee', email: `staff@${DOMAIN}`, passwordHash });
  await createPlatformAdmin(prisma, { email: `admin@${DOMAIN}`, passwordHash });
  await prisma.orgMemeberShip.create({ data: { userId: owner.id, organisationId: org.id, orgRole: OrgRole.SUPER_ADMIN } });
  await prisma.orgMemeberShip.create({ data: { userId: staff.id, organisationId: org.id, orgRole: OrgRole.ORG_MEMBER } });
  await prisma.siteAccess.create({ data: { userId: staff.id, siteId: sites[0].id, organisationId: org.id, siteRole: SiteRole.STAFF, grantedBy: owner.id } });
  for (const site of sites) await prisma.saversSite.create({ data: { organisationId: org.id, siteId: site.id } });
  await prisma.orgModule.createMany({ data: [ModuleKey.SAVERS, ModuleKey.CONNECT, ModuleKey.MFC].map((module) => ({ organisationId: org.id, module, enabled: true })), skipDuplicates: true });
  await prisma.saversActivation.create({ data: { organisationId: org.id, status: 'ACTIVE', termsVersion: SAVERS_TERMS_VERSION, activatedAt: at(-30 * DAY), acceptedAt: at(-30 * DAY), acceptedByUserId: owner.id } });
  await prisma.payoutAccount.create({ data: { organisationId: org.id, provider: 'FAKE', providerAccountId: 'acct_dev', country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true } });

  const product = (name: string, kind: ProductKind, kg: string | null): Promise<Product> =>
    prisma.product.create({
      data: { organisationId: org.id, scope: 'ORG', kind, name, description: `${name}, baked today.`, categoryKey: 'BAKERY', foodType: 'READY_TO_EAT', storage: 'AMBIENT', allergens: ['GLUTEN'], netWeightKg: kg },
    });
  const bag = await product('Bakery Bag', 'BAG', '1.000');
  const loaf = await product('Sourdough Loaf', 'ITEM', '0.750');
  const mixed = await product('Mixed Pastries', 'ITEM', null); // no known weight: donating it asks for one (B16)

  // ─── Orders, as the consumer app's server sends them ─────────────────────
  const http = () => request(t.app.getHttpServer());
  const internal = async (path: string, body: object | undefined, consumer: string, status: number) => {
    const raw = body ? JSON.stringify(body) : '';
    const headers = { ...internalHeaders('POST', path, raw, t.clock.now(), { consumer, consumerName: 'Mia' }), 'Idempotency-Key': randomUUID() };
    return (raw ? await http().post(path).set(headers).send(raw).expect(status) : await http().post(path).set(headers).expect(status)).body as { orderId: string };
  };
  const base = '/api/v1/internal/savers';
  const order = async (listing: { publicId: string; siteId: number; saverPriceMinor: number }, consumer: string, quantity: number): Promise<string> => {
    const { orderId } = await internal(
      `${base}/checkout`,
      { siteRef: `site_${listing.siteId}`, lines: [{ listingId: listing.publicId, quantity }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: listing.saverPriceMinor * quantity },
      consumer,
      201,
    );
    const { paymentIntentId } = await prisma.saversOrder.findUniqueOrThrow({ where: { publicId: orderId } });
    t.payments.fakeSetPaymentStatus(paymentIntentId as string, 'succeeded');
    await internal(`${base}/orders/${orderId}/payment-status`, undefined, consumer, 200);
    return orderId;
  };
  const list = (p: Product, siteId: number, start: number, quantityTotal: number, saverPriceMinor: number, referencePriceMinor: number) => {
    const onSale = at(Math.min(start - 6 * HOUR, -HOUR)); // tomorrow's food is already on sale today
    return insertListing(prisma, {
      organisationId: org.id,
      siteId,
      ...HERE,
      productId: p.id,
      kind: p.kind,
      name: p.name,
      quantityTotal,
      saverPriceMinor,
      referencePriceMinor,
      availableFrom: onSale,
      publishedAt: onSale,
      firstLiveAt: onSale,
      collectionStart: at(start),
      collectionEnd: at(start + 4 * HOUR),
      foodDate: at(start + 3 * DAY),
      createdByUserId: owner.id,
    });
  };

  // Three weeks: most collected, some not picked up, some food left.
  for (let day = 21; day >= 1; day -= 2) {
    const start = -day * DAY;
    const site = sites[day % 4 === 1 ? 0 : 1].id;
    const bags = await list(bag, site, start, 6, 800, 2400);
    const loaves = await list(loaf, site, start, 4, 400, 900);
    t.clock.at = at(start - 3 * HOUR);
    const made: { id: string; consumer: string }[] = [];
    for (let i = 0; i < 4; i++) {
      const consumer = BUYERS[(day + i) % BUYERS.length];
      made.push({ id: await order(i < 3 ? bags : loaves, consumer, i === 0 ? 2 : 1), consumer });
    }
    t.clock.at = at(start + HOUR);
    const missed = day % 6 === 3 ? made.pop() : undefined;
    for (const o of made) await internal(`${base}/orders/${o.id}/redeem`, undefined, o.consumer, 200);
    if (day === 5) await internal(`${base}/orders/${made[0].id}/issues`, { reason: 'MISSING_ITEMS', details: 'Only two rolls in the bag.' }, made[0].consumer, 200);
    t.clock.at = at(start + 6 * HOUR);
    if (missed) await t.app.get(NoShowService).sweep();
    await t.app.get(ListingLifecycleService).sweep();
  }

  // Now: a window that is open, one for tomorrow, and food left from an hour ago.
  const open = await list(bag, sites[0].id, -HOUR, 8, 800, 2400);
  const over = await list(mixed, sites[0].id, -6 * HOUR, 5, 500, 1500);
  const tomorrow = await list(loaf, sites[0].id, 20 * HOUR, 10, 400, 900);
  t.clock.at = at(-7 * HOUR);
  await order(over, BUYERS[0], 2);
  t.clock.at = at(-2 * HOUR);
  const waiting = [await order(open, BUYERS[1], 1), await order(open, BUYERS[2], 2), await order(open, BUYERS[3], 1)];
  t.clock.at = at(0);
  await order(tomorrow, BUYERS[4], 1);
  await t.app.get(NoShowService).sweep();
  await t.app.get(ListingLifecycleService).sweep();
  await t.app.get(PayoutService).sweep();

  const codes = await prisma.collectionCode.findMany({ where: { order: { publicId: { in: waiting } } }, orderBy: { id: 'asc' } });
  return codes.map((c) => t.app.get(CollectionCodeCrypto).decrypt(c.codeCipher));
}

async function main(): Promise<void> {
  process.env.SAVERS_ENABLED = 'true';
  const t = await createSaversApp(new Date());
  let codes: string[];
  try {
    codes = await seed(t);
  } finally {
    await t.close();
  }
  console.log(`savers:dev-fixtures: ready. Log in as owner@${DOMAIN}, staff@${DOMAIN} or admin@${DOMAIN}; password ${PASSWORD}`);
  console.log(`Orders to hand over now at South Yarra, codes: ${codes.join(', ')}`);
}

main().catch((err: Error) => {
  console.error(`savers:dev-fixtures: ${err.stack ?? err.message}`);
  process.exit(1);
});
