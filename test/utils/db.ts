/**
 * Database helpers for integration (*.int-spec.ts) and Savers e2e specs.
 * Only ever used under test/setup-env.ts, which has already refused any non-test DATABASE_URL.
 */
import { randomUUID } from 'crypto';
import { OrgType, Organisation, PlatformRole, Prisma, PrismaClient, Site, User } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createPgPool } from '../../src/infra/prisma/create-pg-pool';
import { assertTestDatabaseUrl } from '../../scripts/assert-test-db';

/**
 * Savers tables, children before parents. Each milestone that adds a Savers table appends it here
 * so `truncateSavers()` keeps every spec isolated. `markets` is left out on purpose: sites reference
 * it, so truncating it would cascade into `sites`; specs re-seed markets with `seedSavers()` (idempotent).
 */
export const SAVERS_TABLES: readonly string[] = [
  // S14c
  'product_import_jobs',
  'business_notification_preferences',
  // S14b
  'savers_bulk_listing_requests',
  'site_savers_defaults',
  // S14a (occurrences are children of rules and savers_listings; rules of sites and products)
  'recurring_listing_occurrences',
  'recurring_listing_rules',
  // S13 (no foreign keys)
  'savers_statements',
  // S11 (child of savers_listings and food_listings)
  'support_issues',
  'savers_recalls',
  'savers_connect_links',
  // S10 (children of savers_orders, savers_order_lines and consumers)
  'item_ratings',
  'collection_invites',
  // S9 (business_charges → refunds → savers_orders)
  'reconciliation_runs',
  'disputes',
  'admin_tasks',
  'site_closures',
  'business_charge_recoveries',
  'business_charges',
  'business_charge_collections',
  'refunds',
  // S8 (children of savers_orders, payout_accounts and consumers, so listed first)
  'consumer_flags',
  'ledger_entries',
  'payouts',
  'food_outcomes',
  // S1
  'org_fee_overrides',
  'organisation_verifications',
  'fee_schedules',
  'market_setting_versions',
  // S2 (product_module_defs is reference data: the migration and seedSavers() keep it filled)
  'sell_more_agreements',
  'module_prices',
  'site_modules',
  'org_modules',
  // S3 (children before parents)
  'stock_movements',
  'stock_allocations',
  'stock_balances',
  'products',
  // S4
  'business_payment_methods',
  'payment_records',
  'payout_accounts',
  'savers_sites',
  'savers_activations',
  // S7 (children of savers_listings and consumers, so listed before them)
  'collection_authorisations',
  'collection_codes',
  'stock_reservations',
  'order_events',
  'savers_order_lines',
  'savers_orders',
  // S5 (children before parents)
  'listing_events',
  'listing_declarations',
  'savers_listings',
  'outbox_events',
  // S6
  'consumers',
];

/** Sell More tables, children before parents. Each milestone that adds a table appends it here. */
export const SELL_MORE_TABLES: readonly string[] = [
  'sell_more_notices',
  'sell_more_idempotency_keys',
  'sell_more_recall_updates',
  'sell_more_recall_recipients',
  'sell_more_recalls',
  'sell_more_leftovers',
  'sell_more_month_closes',
  'sell_more_charge_attempts',
  'sell_more_charges',
  'sell_more_saving_flags',
  'sell_more_saved_searches',
  'sell_more_messages',
  'sell_more_threads',
  'sell_more_order_events',
  'sell_more_documents',
  'sell_more_orders',
  'sell_more_offer_rounds',
  'sell_more_offers',
  'sell_more_stock_holds',
  'sell_more_listing_events',
  'sell_more_declarations',
  'sell_more_listing_formats',
  'sell_more_listings',
  'stock_lots',
  'sell_more_profiles',
  'sell_more_org_terms',
  'sell_more_market_settings',
];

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

/** Empties every Sell More and Savers table (products and stock are shared). Call in `beforeEach` of Sell More specs. */
export function truncateSellMore(prisma: PrismaClient): Promise<void> {
  return truncateTables(prisma, [...SELL_MORE_TABLES, ...SAVERS_TABLES]);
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

export function createSite(
  prisma: PrismaClient,
  organisationId: number,
  overrides: Partial<Prisma.SiteUncheckedCreateInput> = {},
): Promise<Site> {
  return prisma.site.create({
    data: {
      organisationId,
      organisationName: `Test Site ${unique()}`,
      address: '1 Test Street, Sydney NSW 2000',
      contactName: 'Test Contact',
      contactEmail: `site-${unique()}@example.test`,
      contactMobile: '',
      ...overrides,
    },
  });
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
