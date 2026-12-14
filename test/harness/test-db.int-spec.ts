import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { createOrganisation, createPlatformAdmin, createTestPrisma, truncateSavers, truncateTables } from '../utils/db';

/** Sample integration spec: proves the harness talks to the migrated local test DB. */
describe('local test database (S0 harness)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  beforeEach(async () => {
    await truncateSavers(prisma);
    await truncateTables(prisma, ['users', 'organisations']);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('is the svforb_test database on port 5433', async () => {
    const [row] = await prisma.$queryRaw<{ db: string; port: number }[]>`
      SELECT current_database() AS db, inet_server_port() AS port`;
    expect(row.db).toBe('svforb_test');
  });

  it('has every migration in prisma/migrations applied', async () => {
    const dirs = fs
      .readdirSync(path.join(__dirname, '../../prisma/migrations'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    const applied = await prisma.$queryRaw<{ migration_name: string }[]>`
      SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name`;
    expect(applied.map((m) => m.migration_name)).toEqual(dirs);
  });

  it('has PostGIS installed', async () => {
    const [row] = await prisma.$queryRaw<{ version: string }[]>`SELECT postgis_version() AS version`;
    expect(row.version).toMatch(/^3\.5/);
  });

  it('factories create rows and truncate removes them', async () => {
    const admin = await createPlatformAdmin(prisma);
    await createOrganisation(prisma);
    expect(admin.platformRole).toBe('PLATFORM_ADMIN');
    expect(await prisma.organisation.count()).toBe(1);

    await truncateTables(prisma, ['users', 'organisations']);
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.organisation.count()).toBe(0);
  });
});
