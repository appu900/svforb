/**
 * npm run savers:dev-fixtures — seed data for manual testing of Saveful Savers (TESTING §3).
 *
 * S0: guarded scaffold only. Later milestones add the AU market, a business with 2 sites,
 * products, live listings and simulated consumer orders. Runs only against the local test DB.
 */
import { assertTestDatabaseUrl } from './assert-test-db';

async function main(): Promise<void> {
  assertTestDatabaseUrl(process.env.DATABASE_URL);
  console.log('savers:dev-fixtures: local test database confirmed. Nothing to seed yet (S0 scaffold).');
}

main().catch((err: Error) => {
  console.error(`savers:dev-fixtures: REFUSED: ${err.message}`);
  process.exit(1);
});
