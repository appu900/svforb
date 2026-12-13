import { UnsafeDatabaseError, assertTestDatabaseUrl } from '../../scripts/assert-test-db';

describe('assert-test-db guard (R-SEC-05 / TESTING §3)', () => {
  it('accepts the local docker test database', () => {
    expect(() => assertTestDatabaseUrl('postgresql://postgres:postgres@localhost:5433/svforb_test')).not.toThrow();
    expect(() => assertTestDatabaseUrl('postgres://u:p@127.0.0.1:5433/other_test?schema=public')).not.toThrow();
  });

  it.each([
    ['unset', undefined],
    ['not a URL', 'not-a-url'],
    ['remote host', 'postgresql://u:p@db.example.com:5433/svforb_test'],
    ['remote host with sslmode', 'postgresql://u:p@prod.rds.amazonaws.com:5432/app?sslmode=require'],
    ['local dev port 5432', 'postgresql://u:p@localhost:5432/svforb_test'],
    ['default port', 'postgresql://u:p@localhost/svforb_test'],
    ['db name without _test', 'postgresql://u:p@localhost:5433/app_db'],
    ['_test only in a param', 'postgresql://u:p@localhost:5433/app_db?x=_test'],
    ['host that merely starts with localhost', 'postgresql://u:p@localhost.evil.com:5433/svforb_test'],
    ['non-postgres scheme', 'mysql://u:p@localhost:5433/svforb_test'],
  ])('refuses %s', (_label, url) => {
    expect(() => assertTestDatabaseUrl(url)).toThrow(UnsafeDatabaseError);
  });

  it('never echoes the URL (no credentials in errors)', () => {
    try {
      assertTestDatabaseUrl('postgresql://admin:sup3rsecret@prod.example.com:5432/app');
    } catch (err) {
      expect((err as Error).message).not.toContain('sup3rsecret');
      expect((err as Error).message).not.toContain('prod.example.com');
    }
  });
});
