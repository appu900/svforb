/**
 * npm run savers:contract:write (S6 task 5, TESTING §5)
 *
 * Re-runs the Savers e2e and integration specs against the LOCAL TEST DB with fixture recording on. The specs write
 * real responses to `$SAVERS_MASTER_DIR/contracts/fixtures/{business,internal,events,admin}/`. Then run the master's
 * `scripts/sync-docs.sh` to copy them into every repo. Skipped (exit 0) when SAVERS_MASTER_DIR is unset: it is a
 * developer-machine setting, never set in deployed environments.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const master = process.env.SAVERS_MASTER_DIR?.trim();
if (!master) {
  console.log('savers:contract:write skipped: SAVERS_MASTER_DIR is not set (path to the savers-milestones folder).');
  process.exit(0);
}
const out = path.resolve(master, 'contracts', 'fixtures');
if (!fs.existsSync(path.join(out, 'README.md'))) {
  console.error(`savers:contract:write: ${out} does not look like the master fixtures folder (no README.md). Nothing written.`);
  process.exit(1);
}

const env = { ...process.env, SAVERS_CONTRACT_OUT: out };
for (const config of ['test/jest-e2e-savers.json', 'test/jest-int.json']) {
  const args = ['jest', '-c', config, '--runInBand', ...(config.includes('int') ? ['test/savers/'] : [])];
  const run = spawnSync('npx', args, { stdio: 'inherit', env });
  if (run.status !== 0) {
    console.error(`savers:contract:write: ${config} failed; fixtures may be partial. Fix the specs and run again.`);
    process.exit(run.status ?? 1);
  }
}
console.log(`Fixtures written to ${out}. Next: ${path.resolve(master, 'scripts', 'sync-docs.sh')}`);
