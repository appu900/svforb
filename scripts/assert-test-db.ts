/**
 * Refuses to continue unless DATABASE_URL points at the local Docker test database:
 * host localhost/127.0.0.1, port 5433, database name ending in `_test`.
 *
 * Run before anything that writes to a database (test:db:reset, savers:dev-fixtures)
 * and from test/setup-env.ts. Never prints the URL: on failure it names only the rule broken.
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const TEST_PORT = '5433';

export class UnsafeDatabaseError extends Error {}

export function assertTestDatabaseUrl(url: string | undefined): void {
  if (!url) throw new UnsafeDatabaseError('DATABASE_URL is not set');

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UnsafeDatabaseError('DATABASE_URL is not a valid URL');
  }

  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new UnsafeDatabaseError('DATABASE_URL must be a postgres:// URL');
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new UnsafeDatabaseError('DATABASE_URL host must be localhost or 127.0.0.1');
  }
  if (parsed.port !== TEST_PORT) {
    throw new UnsafeDatabaseError(`DATABASE_URL port must be ${TEST_PORT} (docker compose service postgres-test)`);
  }
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!dbName.endsWith('_test')) {
    throw new UnsafeDatabaseError('DATABASE_URL database name must end with _test');
  }
}

if (require.main === module) {
  try {
    assertTestDatabaseUrl(process.env.DATABASE_URL);
    console.log('assert-test-db: OK (local test database)');
  } catch (err) {
    console.error(`assert-test-db: REFUSED: ${(err as Error).message}`);
    process.exit(1);
  }
}
