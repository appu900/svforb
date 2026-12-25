/**
 * npm run sell-more:load-fixtures (SM12) — LOCAL TEST DB ONLY. EMPTIES that database first.
 *
 * One seller with 100 live listings and one "hot" listing of 800 cartons, and 50 buying businesses with 4 logins each, for
 * test/load/sell-more-market.js (200 people searching, 50 buying the same listing). Writes test/load/sell-more.json, which
 * holds login tokens for this test database only and is not committed.
 * `--verify` checks the result: 20 orders of 40 cartons, never more, and stock that adds up.
 */
import '../test/setup-env';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { SellMoreHealthService } from '../src/modules/sell-more/jobs/health.service';
import { SaversTestApp } from '../test/savers/utils/savers-app';
import { approve, business, createSellMoreApp, publishedListing, resetSellMore, tokenFor, yoghurt } from '../test/sell-more/utils/sell-more-app';
import { createUser, truncateTables } from '../test/utils/db';

const OUT = join(__dirname, '..', 'test', 'load', 'sell-more.json');
const LISTINGS = 100;
const BUYERS = 50;
const DAY = 86_400_000;
const date = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

async function seed(t: SaversTestApp): Promise<void> {
  await truncateTables(t.prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
  await resetSellMore(t);
  const seller = await business(t, { name: 'Load Dairy' });
  await approve(t, seller);
  const product = await yoghurt(t, seller);
  const terms = { availableFrom: date(0), availableUntil: date(20) };
  const hot = (await publishedListing(t, seller, terms, { batchNumber: 'HOT', foodDate: date(40) }, product)).listing;
  for (let i = 0; i < LISTINGS; i++) await publishedListing(t, seller, terms, { batchNumber: `LOAD-${i}`, foodDate: date(40), pallets: 2 }, product);

  const buyers: { siteId: number; tokens: string[] }[] = [];
  for (let i = 0; i < BUYERS; i++) {
    const b = await business(t, { name: `Load Buyer ${i + 1}` });
    await approve(t, b, { seller: false });
    const tokens = [b.token];
    while (tokens.length < 4) {
      const user = await createUser(t.prisma);
      await t.prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: b.org.id, orgRole: 'ORG_ADMIN' } });
      tokens.push(tokenFor(t, user, b.org, b.site));
    }
    buyers.push({ siteId: b.site.id, tokens });
  }
  await t.prisma.sellMoreNotice.updateMany({ data: { status: 'SENT' } });
  writeFileSync(OUT, JSON.stringify({ hotListing: hot.id, buyers }, null, 2));
  console.log(`Seeded ${LISTINGS + 1} listings and ${BUYERS} buyers; wrote ${OUT}`);
}

async function verify(t: SaversTestApp): Promise<void> {
  const { hotListing } = JSON.parse(readFileSync(OUT, 'utf8')) as { hotListing: string };
  const l = await t.prisma.sellMoreListing.findUniqueOrThrow({ where: { publicId: hotListing } });
  const orders = await t.prisma.sellMoreOrder.count({ where: { listingId: l.id } });
  const problems = await t.app.get(SellMoreHealthService).check();
  console.log(`orders=${orders} unitsHeld=${l.heldUnits} of ${l.totalUnits} problems=${JSON.stringify(problems)}`);
  if (orders !== 20 || l.heldUnits > l.totalUnits || problems.SELL_MORE_STOCK_MISMATCH) process.exitCode = 1;
}

async function main(): Promise<void> {
  const t = await createSellMoreApp(new Date());
  try {
    await (process.argv.includes('--verify') ? verify(t) : seed(t));
  } finally {
    await t.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
