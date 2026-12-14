/**
 * Jest setupFile for integration and e2e suites (test/jest-int.json, test/jest-e2e-savers.json).
 *
 * 1. Loads .env.test over whatever the shell has.
 * 2. Blanks every key the real .env defines that .env.test does not, so ConfigModule
 *    (which reads .env for missing keys) can never pick up a production secret or URL.
 *    Only key names are read from .env; no value is used or printed.
 * 3. Refuses to run unless DATABASE_URL is the local test database.
 */
import * as fs from 'fs';
import * as path from 'path';
import { parse } from 'dotenv';
import { assertTestDatabaseUrl } from '../scripts/assert-test-db';

const root = path.resolve(__dirname, '..');
const testEnv = parse(fs.readFileSync(path.join(root, '.env.test')));

for (const [key, value] of Object.entries(testEnv)) {
  process.env[key] = value;
}

const realEnvPath = path.join(root, '.env');
if (fs.existsSync(realEnvPath)) {
  for (const key of Object.keys(parse(fs.readFileSync(realEnvPath)))) {
    if (!(key in testEnv)) process.env[key] = '';
  }
}

assertTestDatabaseUrl(process.env.DATABASE_URL);
