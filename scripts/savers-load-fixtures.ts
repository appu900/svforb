/**
 * npm run savers:load-fixtures (S15) — LOCAL TEST DB ONLY.
 *
 * Seeds one AU business with one site and 50 LIVE listings of 2 units each (100 units) for the k6 checkout test
 * (test/load/savers-checkout.js: 200 concurrent buyers). Writes the listing ids to test/load/fixtures.json.
 * `--verify` instead checks the result: no listing sold or reserved beyond its quantity, and prints the counts.
 *
 * Refuses to run unless DATABASE_URL is the local Docker test DB (assert-test-db).
 */
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { createPgPool } from '../src/infra/prisma/create-pg-pool';
import { seedSavers } from '../prisma/seed-savers';
import { insertListing } from '../test/savers/utils/listing-factory';
import { assertTestDatabaseUrl } from './assert-test-db';

const ORG_NAME = 'Savers Load Bakery (local fixture)';
const LISTINGS = 50;
const UNITS = 2;
const HERE = { lat: -37.8396, lng: 144.9924 };
const OUT = join(__dirname, '..', 'test', 'load', 'fixtures.json');

async function seed(prisma: PrismaClient) {
  await seedSavers(prisma);
  const org = await prisma.organisation.create({
    data: { name: ORG_NAME, organizationType: 'BUSINESS_SINGLE', address: '1 Load St, Melbourne VIC 3000', region: 'AU' },
  });
  const site = await prisma.site.create({
    data: {
      organisationId: org.id,
      organisationName: ORG_NAME,
      name: 'Load site',
      address: '1 Load St, Melbourne VIC 3000',
      postcode: '3000',
      contactName: 'Load',
      contactEmail: 'load@example.test',
      contactMobile: '',
      marketCode: 'AU',
      timezone: 'Australia/Melbourne',
      latitude: HERE.lat,
      longitude: HERE.lng,
    },
  });
  await prisma.saversSite.create({ data: { organisationId: org.id, siteId: site.id } });

  const now = Date.now();
  const ids: string[] = [];
  for (let i = 0; i < LISTINGS; i++) {
    const l = await insertListing(prisma, {
      organisationId: org.id,
      siteId: site.id,
      lat: HERE.lat,
      lng: HERE.lng,
      name: `Load Bag ${i + 1}`,
      quantityTotal: UNITS,
      availableFrom: new Date(now - 3600_000),
      publishedAt: new Date(now - 3600_000),
      firstLiveAt: new Date(now - 3600_000),
      collectionStart: new Date(now + 3 * 3600_000),
      collectionEnd: new Date(now + 5 * 3600_000),
      foodDate: new Date(now + 2 * 86400_000),
    });
    ids.push(l.publicId);
  }
  writeFileSync(OUT, JSON.stringify({ orgId: org.id, siteRef: `site_${site.id}`, listings: ids, unitsEach: UNITS, priceMinor: 600 }, null, 2));
  console.log(`Seeded ${LISTINGS} listings × ${UNITS} units for site ${site.id}; wrote ${OUT}`);
}

async function verify(prisma: PrismaClient) {
  const { orgId } = JSON.parse(readFileSync(OUT, 'utf8')) as { orgId: number };
  const rows = await prisma.saversListing.findMany({
    where: { organisationId: orgId },
    select: { id: true, quantityTotal: true, quantitySold: true, quantityReserved: true, quantityWithdrawn: true },
  });
  const over = rows.filter((r) => r.quantitySold + r.quantityReserved + r.quantityWithdrawn > r.quantityTotal);
  const units = rows.reduce((s, r) => s + r.quantitySold + r.quantityReserved, 0);
  const orders = await prisma.saversOrder.count({ where: { organisationId: orgId } });
  console.log(`listings=${rows.length} unitsTaken=${units} of ${rows.reduce((s, r) => s + r.quantityTotal, 0)} orders=${orders} oversold=${over.length}`);
  if (over.length) {
    console.error('OVERSOLD:', over);
    process.exitCode = 1;
  }
}

async function main() {
  assertTestDatabaseUrl(process.env.DATABASE_URL);
  const prisma = new PrismaClient({ adapter: new PrismaPg(createPgPool()) });
  try {
    if (process.argv.includes('--verify')) await verify(prisma);
    else await seed(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
