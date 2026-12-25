import {
  FeeBasis,
  FeeCalc,
  FeeType,
  MarketStatus,
  ModuleBillingKind,
  ModuleKey,
  ModuleScope,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createPgPool } from '../src/infra/prisma/create-pg-pool';

/**
 * Saveful Savers seed (S1/S2): markets, AU launch settings (SPEC §3), fee schedules (R-FEE-01)
 * and the product module registry (R-MOD-01).
 *
 * Runs as part of `prisma db seed`, or alone with `npm run savers:seed` (only this file; never touches
 * the subscription catalogue). Uses the DATABASE_URL in the environment: check it before running.
 *
 * Idempotent and non-destructive: existing rows are never overwritten, so a re-run creates no
 * duplicates and never undoes a change a platform admin made later (changes are new versions).
 */

/** Effective date of the seeded launch values. Any later change is a new, later version. */
export const SAVERS_SEED_EFFECTIVE_FROM = new Date('2026-01-01T00:00:00.000Z');

const MARKETS: Prisma.MarketCreateInput[] = [
  { code: 'AU', name: 'Australia', currency: 'AUD', taxName: 'GST', taxRateBps: 1000, timezoneDefault: 'Australia/Melbourne', status: MarketStatus.LIVE },
  { code: 'NZ', name: 'New Zealand', currency: 'NZD', taxName: 'GST', taxRateBps: 1500, timezoneDefault: 'Pacific/Auckland', status: MarketStatus.DRAFT },
  { code: 'UK', name: 'United Kingdom', currency: 'GBP', taxName: 'VAT', taxRateBps: 2000, timezoneDefault: 'Europe/London', status: MarketStatus.NOT_SET_UP },
];

/** SPEC §3 allergen wording for AU (brief §7.1). */
export const AU_ALLERGEN_LABELS = [
  { key: 'gluten', label: 'Gluten' },
  { key: 'egg', label: 'Egg' },
  { key: 'milk', label: 'Milk/Dairy' },
  { key: 'soy', label: 'Soy' },
  { key: 'sesame', label: 'Sesame' },
  { key: 'peanut', label: 'Peanut' },
  { key: 'tree_nuts', label: 'Tree nuts' },
  { key: 'fish', label: 'Fish' },
  { key: 'crustacea', label: 'Crustacea' },
  { key: 'mollusc', label: 'Mollusc' },
  { key: 'lupin', label: 'Lupin' },
  { key: 'wheat', label: 'Wheat' },
  { key: 'sulphites', label: 'Sulphites' },
];

/** SPEC §3 AU launch values. */
export const AU_LAUNCH_SETTINGS = {
  commissionBps: 2000,
  donationEnabled: true,
  donationShareBps: 1000,
  donationRecipientName: 'Thankful for Farmers (Thankful Foundation)',
  estimatedFeeBps: 175,
  estimatedFeeFixedMinor: 30,
  cancellationCutoffMinutes: 120,
  noShowGraceMinutes: 30,
  reservationTtlSeconds: 600,
  issueReportWindowHours: 24,
  purchaseLimitsEnabled: false,
  defaultMaxPerCustomer: null,
  minBagDiscountBps: null,
  minItemDiscountBps: null,
  minOrderTotalMinor: null,
  noShowFlagThreshold: 3,
  issueFlagThreshold: 3,
  flagWindowDays: 90,
  allergenLabels: AU_ALLERGEN_LABELS,
  dateRules: { noTimeUseByMeans: '23:59' },
} as const;

/** Sell More AU launch values (client PDF p36); the migration 20270106100000_sell_more_core inserts the same row. */
export const AU_SELL_MORE_SETTINGS = {
  minimumOrderMinor: 25_000,
  savingLimitPercent: 70,
  freeMonths: 0,
  answerHours: 24,
  maxRounds: 3,
  confirmBusinessDays: 5,
  holidays: [
    '2026-12-25', '2026-12-28', '2027-01-01', '2027-01-26', '2027-03-26', '2027-03-29', '2027-12-27', '2027-12-28',
    '2028-01-03', '2028-01-26', '2028-04-14', '2028-04-17', '2028-04-25', '2028-12-25', '2028-12-26',
  ],
  openRequestLimit: 20,
  notHumanEnabled: false,
  termsVersion: 'DRAFT-2026-12',
};

interface SeedFeeSchedule {
  module: ModuleKey;
  feeType: FeeType;
  basis: FeeBasis;
  calc: FeeCalc;
  rateBps?: number;
  amountMinor?: number;
  effectiveFrom: Date | null;
  /** Also the idempotency key: one row per (module, market, feeType, reason). */
  reason: string;
}

const AU_FEE_SCHEDULES: SeedFeeSchedule[] = [
  {
    module: ModuleKey.SAVERS,
    feeType: FeeType.COMMISSION,
    basis: FeeBasis.NET_TRANSACTION,
    calc: FeeCalc.FLAT_BPS,
    rateBps: 2000,
    effectiveFrom: SAVERS_SEED_EFFECTIVE_FROM,
    reason: 'seed: Savers AU launch commission 20% of net (SPEC §3)',
  },
  // Sell More (later): stored inactive until launch (effectiveFrom null). Brief §34: 10% commission,
  // $99 monthly credited against commission. Onboarding fee still to confirm, so not seeded.
  {
    module: ModuleKey.SELL_MORE,
    feeType: FeeType.COMMISSION,
    basis: FeeBasis.GROSS_EX_TAX,
    calc: FeeCalc.FLAT_BPS,
    rateBps: 1000,
    effectiveFrom: null,
    reason: 'seed: Sell More AU commission 10% (inactive until launch)',
  },
  {
    module: ModuleKey.SELL_MORE,
    feeType: FeeType.MONTHLY,
    basis: FeeBasis.PER_MONTH,
    calc: FeeCalc.FIXED,
    amountMinor: 9900,
    effectiveFrom: null,
    reason: 'seed: Sell More AU monthly $99 credited against commission (inactive until launch)',
  },
  {
    module: ModuleKey.SELL_MORE,
    feeType: FeeType.ONBOARDING,
    basis: FeeBasis.ONE_OFF,
    calc: FeeCalc.FIXED,
    amountMinor: 0,
    effectiveFrom: null,
    reason: 'seed: Sell More AU onboarding $0 (inactive until launch)',
  },
];

/** R-MOD-01 registry; the S2 migration inserts the same rows. */
export const PRODUCT_MODULE_DEFS: Prisma.ProductModuleDefCreateInput[] = [
  { key: ModuleKey.MFC, name: 'Make Food Count', scope: ModuleScope.SITE, billingKind: ModuleBillingKind.PER_SITE_MONTHLY },
  { key: ModuleKey.CONNECT, name: 'Saveful Connect', scope: ModuleScope.SITE, billingKind: ModuleBillingKind.PER_SITE_MONTHLY },
  { key: ModuleKey.SAVERS, name: 'Saveful Savers', scope: ModuleScope.SITE, billingKind: ModuleBillingKind.COMMISSION },
  { key: ModuleKey.SELL_MORE, name: 'Sell More', scope: ModuleScope.ORG, billingKind: ModuleBillingKind.ORG_MONTHLY },
];

export async function seedSavers(prisma: PrismaClient): Promise<void> {
  for (const def of PRODUCT_MODULE_DEFS) {
    await prisma.productModuleDef.upsert({ where: { key: def.key }, create: def, update: {} });
  }

  for (const market of MARKETS) {
    await prisma.market.upsert({ where: { code: market.code }, create: market, update: {} });
  }
  const au = await prisma.market.findUniqueOrThrow({ where: { code: 'AU' } });

  await prisma.marketSettingVersion.upsert({
    where: { marketId_effectiveFrom: { marketId: au.id, effectiveFrom: SAVERS_SEED_EFFECTIVE_FROM } },
    create: {
      ...AU_LAUNCH_SETTINGS,
      allergenLabels: AU_LAUNCH_SETTINGS.allergenLabels as unknown as Prisma.InputJsonValue,
      dateRules: AU_LAUNCH_SETTINGS.dateRules as unknown as Prisma.InputJsonValue,
      marketId: au.id,
      effectiveFrom: SAVERS_SEED_EFFECTIVE_FROM,
      reason: 'seed: AU launch values (SPEC §3)',
    },
    update: {},
  });

  await prisma.sellMoreMarketSetting.upsert({
    where: { marketId_effectiveFrom: { marketId: au.id, effectiveFrom: SAVERS_SEED_EFFECTIVE_FROM } },
    create: { ...AU_SELL_MORE_SETTINGS, marketId: au.id, effectiveFrom: SAVERS_SEED_EFFECTIVE_FROM, reason: 'seed: AU launch values (PDF p36)' },
    update: {},
  });

  for (const fee of AU_FEE_SCHEDULES) {
    const existing = await prisma.feeSchedule.findFirst({
      where: { module: fee.module, marketId: au.id, feeType: fee.feeType, reason: fee.reason },
      select: { id: true },
    });
    if (existing) continue;
    await prisma.feeSchedule.create({
      data: {
        module: fee.module,
        marketId: au.id,
        feeType: fee.feeType,
        basis: fee.basis,
        calc: fee.calc,
        rateBps: fee.rateBps ?? null,
        amountMinor: fee.amountMinor ?? null,
        effectiveFrom: fee.effectiveFrom,
        reason: fee.reason,
      },
    });
  }
  console.log('  savers module defs, markets AU/NZ/UK, AU settings and fee schedules seeded');
}

if (require.main === module) {
  const pool = createPgPool();
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  seedSavers(prisma)
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
      await pool.end();
    });
}
