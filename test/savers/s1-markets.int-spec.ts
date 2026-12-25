import { AbnStatus, FeeCalc, FeeType, MarketStatus, ModuleKey, PrismaClient, Region } from '@prisma/client';
import { HttpException } from '@nestjs/common';
import { AU_LAUNCH_SETTINGS, SAVERS_SEED_EFFECTIVE_FROM, seedSavers } from '../../prisma/seed-savers';
import { PrismaService } from '../../src/infra/prisma/prisma.service';
import { RedisService } from '../../src/infra/redis/redis.service';
import { FeeService } from '../../src/modules/marketplace-core/fees/fee.service';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { NoAbnLookupProvider } from '../../src/modules/marketplace-core/verification/abn-lookup.provider';
import { VerificationService } from '../../src/modules/marketplace-core/verification/verification.service';
import { createOrganisation, createSite, createTestPrisma, createUser, truncateSavers, truncateTables } from '../utils/db';

const DAY = 24 * 60 * 60 * 1000;

async function expectSaversCode(promise: Promise<unknown>, code: string): Promise<void> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HttpException);
  expect((err as HttpException).getResponse()).toMatchObject({ code });
}

describe('S1 markets, settings, fees, verification (local test DB)', () => {
  let prisma: PrismaClient;
  let redis: RedisService;
  let markets: MarketSettingsService;
  let fees: FeeService;
  let verification: VerificationService;

  beforeAll(() => {
    prisma = createTestPrisma();
    redis = new RedisService();
    markets = new MarketSettingsService(prisma as unknown as PrismaService, redis);
    fees = new FeeService(prisma as unknown as PrismaService, markets);
    verification = new VerificationService(prisma as unknown as PrismaService, new NoAbnLookupProvider());
  });

  beforeEach(async () => {
    await truncateSavers(prisma);
    // sites has no FK to organisations, so it is truncated explicitly.
    await truncateTables(prisma, ['users', 'organisations', 'sites']);
    await redis.deleteByPattern('savers:*');
    await seedSavers(prisma);
    // markets is never truncated (sites reference it): put statuses back to their seed values.
    for (const [code, status] of [['AU', MarketStatus.LIVE], ['NZ', MarketStatus.DRAFT], ['UK', MarketStatus.NOT_SET_UP]] as const) {
      await prisma.market.update({ where: { code }, data: { status } });
    }
  });

  afterAll(async () => {
    const closed = new Promise((resolve) => redis.getClient().once('end', resolve));
    await redis.onModuleDestroy();
    await closed;
    await prisma.$disconnect();
  });

  describe('seed', () => {
    it('re-running the seed creates no duplicates', async () => {
      await seedSavers(prisma);
      await seedSavers(prisma);
      expect(await prisma.market.count()).toBe(3);
      expect(await prisma.marketSettingVersion.count()).toBe(1);
      expect(await prisma.feeSchedule.count()).toBe(4);
    });

    it('AU LIVE with SPEC §3 values; NZ DRAFT; UK NOT_SET_UP', async () => {
      const rows = await prisma.market.findMany({ orderBy: { code: 'asc' } });
      expect(rows.map((m) => [m.code, m.status, m.currency])).toEqual([
        ['AU', MarketStatus.LIVE, 'AUD'],
        ['NZ', MarketStatus.DRAFT, 'NZD'],
        ['UK', MarketStatus.NOT_SET_UP, 'GBP'],
      ]);
      const { settings } = await markets.resolve('AU');
      expect(settings).toMatchObject({
        commissionBps: 2000,
        donationShareBps: 1000,
        estimatedFeeBps: 175,
        estimatedFeeFixedMinor: 30,
        cancellationCutoffMinutes: 120,
        reservationTtlSeconds: 600,
      });
      expect(settings.allergenLabels).toHaveLength(13);
    });

    it('Savers commission FLAT_BPS 2000 active; Sell More schedules stored inactive', async () => {
      const rows = await prisma.feeSchedule.findMany({ orderBy: { id: 'asc' } });
      const savers = rows.find((r) => r.module === ModuleKey.SAVERS);
      expect(savers).toMatchObject({ feeType: FeeType.COMMISSION, calc: FeeCalc.FLAT_BPS, rateBps: 2000 });
      expect(savers?.effectiveFrom).toEqual(SAVERS_SEED_EFFECTIVE_FROM);
      const sellMore = rows.filter((r) => r.module === ModuleKey.SELL_MORE);
      expect(sellMore).toHaveLength(3);
      expect(sellMore.every((r) => r.effectiveFrom === null)).toBe(true);
    });

    it('does not overwrite a value changed after seeding', async () => {
      await prisma.market.update({ where: { code: 'NZ' }, data: { status: MarketStatus.LIVE } });
      try {
        await seedSavers(prisma);
        expect((await prisma.market.findUniqueOrThrow({ where: { code: 'NZ' } })).status).toBe(MarketStatus.LIVE);
      } finally {
        // markets is not truncated between tests
        await prisma.market.update({ where: { code: 'NZ' }, data: { status: MarketStatus.DRAFT } });
      }
    });
  });

  describe('MarketSettingsService.resolve (R-MKT-03)', () => {
    const addVersion = async (effectiveFrom: Date, commissionBps: number) => {
      const au = await prisma.market.findUniqueOrThrow({ where: { code: 'AU' } });
      await prisma.marketSettingVersion.create({
        data: {
          ...AU_LAUNCH_SETTINGS,
          allergenLabels: AU_LAUNCH_SETTINGS.allergenLabels as unknown as object[],
          dateRules: AU_LAUNCH_SETTINGS.dateRules,
          marketId: au.id,
          effectiveFrom,
          commissionBps,
          reason: 'test',
        },
      });
      await markets.invalidateMarket('AU');
    };

    it('picks the latest past version; future versions wait', async () => {
      const now = new Date();
      const past = new Date(now.getTime() - DAY);
      const future = new Date(now.getTime() + DAY);
      await addVersion(past, 1900);
      await addVersion(future, 1800);

      expect((await markets.resolve('AU', now)).settings.commissionBps).toBe(1900);
      expect((await markets.resolve('AU', past)).settings.commissionBps).toBe(1900); // equal timestamp
      expect((await markets.resolve('AU', new Date(past.getTime() - 1))).settings.commissionBps).toBe(2000);
      expect((await markets.resolve('AU', future)).settings.commissionBps).toBe(1800);
    });

    it('serves from cache until invalidated (busted on write)', async () => {
      expect((await markets.resolve('AU')).settings.commissionBps).toBe(2000);
      const au = await prisma.market.findUniqueOrThrow({ where: { code: 'AU' } });
      await prisma.marketSettingVersion.create({
        data: {
          ...AU_LAUNCH_SETTINGS,
          allergenLabels: AU_LAUNCH_SETTINGS.allergenLabels as unknown as object[],
          dateRules: AU_LAUNCH_SETTINGS.dateRules,
          marketId: au.id,
          effectiveFrom: new Date(Date.now() - 1000),
          commissionBps: 1700,
          reason: 'test',
        },
      });
      expect((await markets.resolve('AU')).settings.commissionBps).toBe(2000);
      await markets.invalidateMarket('AU');
      expect((await markets.resolve('AU')).settings.commissionBps).toBe(1700);
    });

    it('before the first version, and for a market without settings → SAVERS_MARKET_NOT_LIVE', async () => {
      await expectSaversCode(markets.resolve('AU', new Date('2025-01-01T00:00:00Z')), 'SAVERS_MARKET_NOT_LIVE');
      await expectSaversCode(markets.resolve('NZ'), 'SAVERS_MARKET_NOT_LIVE');
      await expectSaversCode(markets.resolve('XX'), 'SAVERS_MARKET_NOT_LIVE');
    });
  });

  describe('marketForSite (R-MKT-01)', () => {
    it('returns the site market, and SAVERS_MARKET_NOT_LIVE when the site has none', async () => {
      const org = await createOrganisation(prisma, { region: Region.AU });
      const au = await createSite(prisma, org.id, { marketCode: 'AU' });
      const none = await createSite(prisma, org.id);
      expect((await markets.marketForSite(au.id)).code).toBe('AU');
      await expectSaversCode(markets.marketForSite(none.id), 'SAVERS_MARKET_NOT_LIVE');
    });

    it('liveMarketForSite refuses a DRAFT market', async () => {
      const org = await createOrganisation(prisma);
      const nz = await createSite(prisma, org.id, { marketCode: 'NZ' });
      expect((await markets.marketForSite(nz.id)).status).toBe(MarketStatus.DRAFT);
      await expectSaversCode(markets.liveMarketForSite(nz.id), 'SAVERS_MARKET_NOT_LIVE');
    });
  });

  describe('orgTimezone', () => {
    it('uses Organisation.timezone first', async () => {
      const org = await createOrganisation(prisma, { region: Region.AU, timezone: 'Australia/Sydney' });
      await createSite(prisma, org.id, { timezone: 'Australia/Perth' });
      expect(await markets.orgTimezone(org.id)).toBe('Australia/Sydney');
    });

    it('then the oldest site that has a timezone', async () => {
      const org = await createOrganisation(prisma, { region: Region.AU });
      await createSite(prisma, org.id, { createdAt: new Date('2026-01-01T00:00:00Z') });
      await createSite(prisma, org.id, { timezone: 'Australia/Perth', createdAt: new Date('2026-02-01T00:00:00Z') });
      await createSite(prisma, org.id, { timezone: 'Australia/Brisbane', createdAt: new Date('2026-03-01T00:00:00Z') });
      expect(await markets.orgTimezone(org.id)).toBe('Australia/Perth');
    });

    it('then the market default', async () => {
      const org = await createOrganisation(prisma, { region: Region.AU });
      await createSite(prisma, org.id);
      expect(await markets.orgTimezone(org.id)).toBe('Australia/Melbourne');
    });

    it('null when nothing is known', async () => {
      const org = await createOrganisation(prisma, { region: Region.IN });
      expect(await markets.orgTimezone(org.id)).toBeNull();
    });
  });

  describe('resolveCommissionBps (R-FEE-01)', () => {
    const override = async (organisationId: number, rateBps: number, effectiveFrom: Date) =>
      prisma.orgFeeOverride.create({
        data: {
          organisationId,
          module: ModuleKey.SAVERS,
          feeType: FeeType.COMMISSION,
          calc: FeeCalc.FLAT_BPS,
          rateBps,
          effectiveFrom,
          reason: 'D06 enterprise price',
        },
      });

    it('uses the market fee schedule by default', async () => {
      const org = await createOrganisation(prisma);
      expect(await fees.resolveCommissionBps(org.id, ModuleKey.SAVERS, 'AU')).toEqual({
        commissionBps: 2000,
        source: 'FEE_SCHEDULE',
      });
    });

    it('an org override beats the market', async () => {
      const org = await createOrganisation(prisma);
      const other = await createOrganisation(prisma);
      await override(org.id, 1500, new Date(Date.now() - DAY));
      expect(await fees.resolveCommissionBps(org.id, ModuleKey.SAVERS, 'AU')).toEqual({
        commissionBps: 1500,
        source: 'ORG_OVERRIDE',
      });
      expect((await fees.resolveCommissionBps(other.id, ModuleKey.SAVERS, 'AU')).commissionBps).toBe(2000);
    });

    it('a future override is not in effect yet; the latest past override wins', async () => {
      const org = await createOrganisation(prisma);
      await override(org.id, 1600, new Date(Date.now() - 2 * DAY));
      await override(org.id, 1500, new Date(Date.now() - DAY));
      await override(org.id, 1000, new Date(Date.now() + DAY));
      expect((await fees.resolveCommissionBps(org.id, ModuleKey.SAVERS, 'AU')).commissionBps).toBe(1500);
      expect(
        (await fees.resolveCommissionBps(org.id, ModuleKey.SAVERS, 'AU', new Date(Date.now() + 2 * DAY))).commissionBps,
      ).toBe(1000);
    });

    it('falls back to market settings when the market has no schedule', async () => {
      await prisma.feeSchedule.deleteMany({ where: { module: ModuleKey.SAVERS } });
      const org = await createOrganisation(prisma);
      expect(await fees.resolveCommissionBps(org.id, ModuleKey.SAVERS, 'AU')).toEqual({
        commissionBps: 2000,
        source: 'MARKET_SETTINGS',
      });
    });

    it('ignores inactive (null effectiveFrom) schedules', async () => {
      const org = await createOrganisation(prisma);
      // Sell More's seeded commission is inactive and there is no market setting for it → falls through to settings
      const r = await fees.resolveCommissionBps(org.id, ModuleKey.SELL_MORE, 'AU');
      expect(r.source).toBe('MARKET_SETTINGS');
    });
  });

  describe('VerificationService (R-ACT-03)', () => {
    it('stores one record per organisation and checks the ABN checksum', async () => {
      const org = await createOrganisation(prisma);
      const user = await createUser(prisma);

      const valid = await verification.upsert(org.id, { abn: '51 824 753 556', gstRegistered: true }, user.id);
      expect(valid).toMatchObject({ abn: '51824753556', abnStatus: AbnStatus.VALID, gstRegistered: true });

      const invalid = await verification.upsert(org.id, { abn: '51 824 753 557' }, user.id);
      expect(invalid.abnStatus).toBe(AbnStatus.INVALID);

      const cleared = await verification.upsert(org.id, { abn: null }, user.id);
      expect(cleared).toMatchObject({ abn: null, abnStatus: AbnStatus.UNCHECKED, gstRegistered: true });

      expect(await prisma.organisationVerification.count({ where: { organisationId: org.id } })).toBe(1);
    });

    it('records food registrations and the insurance confirmation', async () => {
      const org = await createOrganisation(prisma);
      const user = await createUser(prisma);
      const v = await verification.upsert(
        org.id,
        { foodRegistrations: [{ state: 'VIC', number: ' 12345 ' }], insuranceConfirmed: true },
        user.id,
      );
      expect(v.foodRegistrations).toEqual([{ state: 'VIC', number: '12345' }]);
      expect(v.insuranceConfirmedByUserId).toBe(user.id);
      expect(v.insuranceConfirmedAt).toBeInstanceOf(Date);
    });

    it('rejects a non-AU state or a duplicate state', async () => {
      const org = await createOrganisation(prisma);
      const user = await createUser(prisma);
      await expect(
        verification.upsert(org.id, { foodRegistrations: [{ state: 'XX' as 'VIC', number: '1' }] }, user.id),
      ).rejects.toThrow(/AU state/);
      await expect(
        verification.upsert(
          org.id,
          { foodRegistrations: [{ state: 'VIC', number: '1' }, { state: 'VIC', number: '2' }] },
          user.id,
        ),
      ).rejects.toThrow(/twice/);
    });
  });
});
