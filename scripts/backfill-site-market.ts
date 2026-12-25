/**
 * npm run sites:backfill-market -- --dry-run     (SM0)
 *
 * Fills `sites.marketCode` and `sites.state` where they are empty, with the same rule new sites use (siteMarketFields).
 * Never changes a value that is already set. `--dry-run` only counts. To write, pass `--apply`; with neither it
 * refuses. Uses the DATABASE_URL in the environment: check it first. Not run on production by the build.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { createPgPool } from '../src/infra/prisma/create-pg-pool';
import { siteMarketFields } from '../src/modules/marketplace-core/markets/site-market';

const BATCH = 500;

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const apply = process.argv.includes('--apply');
  if (dryRun === apply) throw new Error('Pass exactly one of --dry-run or --apply');

  const pool = createPgPool();
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  let cursor = 0;
  const count = { checked: 0, market: 0, state: 0, unknown: 0 };
  try {
    for (;;) {
      const sites = await prisma.site.findMany({
        where: { id: { gt: cursor }, OR: [{ marketCode: null }, { state: null }] },
        select: { id: true, address: true, postcode: true, marketCode: true, state: true, organisationId: true },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (!sites.length) break;
      cursor = sites[sites.length - 1].id;
      // A site has only the id of its organisation, no relation.
      const orgs = await prisma.organisation.findMany({ where: { id: { in: [...new Set(sites.map((s) => s.organisationId))] } }, select: { id: true, region: true } });
      const regions = new Map(orgs.map((o) => [o.id, o.region]));
      for (const s of sites) {
        count.checked++;
        const found = await siteMarketFields(prisma, { region: regions.get(s.organisationId) ?? null, address: s.address, postcode: s.postcode });
        const data = {
          ...(s.marketCode === null && found.marketCode ? { marketCode: found.marketCode } : {}),
          ...(s.state === null && found.state ? { state: found.state } : {}),
        };
        if (data.marketCode) count.market++;
        if (data.state) count.state++;
        if (!data.marketCode && !data.state) count.unknown++;
        else if (apply) await prisma.site.update({ where: { id: s.id }, data });
      }
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
  console.log(`${dryRun ? 'DRY RUN, nothing written' : 'Applied'}: ${JSON.stringify(count)}`);
}

main().catch((err: Error) => {
  console.error(`sites:backfill-market failed: ${err.message}`);
  process.exit(1);
});
