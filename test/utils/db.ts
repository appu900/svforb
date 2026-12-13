/**
 * Database helpers for integration (*.int-spec.ts) and Savers e2e specs.
 * Only ever used under test/setup-env.ts, which has already refused any non-test DATABASE_URL.
 */
import { randomUUID } from 'crypto';
import { OrgType, Organisation, PlatformRole, Prisma, PrismaClient, User } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createPgPool } from '../../src/infra/prisma/create-pg-pool';
import { assertTestDatabaseUrl } from '../../scripts/assert-test-db';

/**
 * Savers tables, children before parents. Empty in S0: each milestone that adds a Savers
 * table appends it here so `truncateSavers()` keeps every spec isolated.
 */
export const SAVERS_TABLES: readonly string[] = [];

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

/** A Prisma client on the same pg pool settings the app uses, pointed at the test DB. */
export function createTestPrisma(): PrismaClient {
  assertTestDatabaseUrl(process.env.DATABASE_URL);
  return new PrismaClient({ adapter: new PrismaPg(createPgPool({ max: 5 })) });
}

/** TRUNCATE the given tables (RESTART IDENTITY CASCADE). */
export async function truncateTables(prisma: PrismaClient, tables: readonly string[]): Promise<void> {
  if (!tables.length) return;
  for (const t of tables) {
    if (!IDENTIFIER.test(t)) throw new Error(`Refusing to truncate unexpected table name: ${t}`);
  }
  assertTestDatabaseUrl(process.env.DATABASE_URL);
  const list = tables.map((t) => `"${t}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

/** Empties every Savers table. Call in `beforeEach` of each Savers spec file. */
export function truncateSavers(prisma: PrismaClient): Promise<void> {
  return truncateTables(prisma, SAVERS_TABLES);
}

// ─── Factories ──────────────────────────────────────────────────────────────

function unique(): string {
  return randomUUID().slice(0, 8);
}

export function createUser(
  prisma: PrismaClient,
  overrides: Partial<Prisma.UserUncheckedCreateInput> = {},
): Promise<User> {
  const id = unique();
  return prisma.user.create({
    data: {
      firstName: 'Test',
      lastName: `User ${id}`,
      email: `user-${id}@example.test`,
      // Not a real hash: factories never log in through the API.
      passwordHash: 'test-hash',
      phoneNumber: '',
      emailVerified: true,
      ...overrides,
    },
  });
}

export function createPlatformAdmin(
  prisma: PrismaClient,
  overrides: Partial<Prisma.UserUncheckedCreateInput> = {},
): Promise<User> {
  return createUser(prisma, { platformRole: PlatformRole.PLATFORM_ADMIN, ...overrides });
}

export function createOrganisation(
  prisma: PrismaClient,
  overrides: Partial<Prisma.OrganisationUncheckedCreateInput> = {},
): Promise<Organisation> {
  return prisma.organisation.create({
    data: {
      name: `Test Business ${unique()}`,
      organizationType: OrgType.BUSINESS_SINGLE,
      address: '1 Test Street, Sydney NSW 2000',
      ...overrides,
    },
  });
}
