import { Injectable, Logger } from '@nestjs/common';
import { MarketSettingVersion, MarketStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { RedisService } from '../../../infra/redis/redis.service';
import { marketNotLive } from '../../savers/savers.errors';
import { pickEffective } from '../fees/compute-fee';
import { AllergenLabel, MarketDateRules, MarketInfo, MarketSettings, ResolvedMarketSettings } from './market.types';

export const MARKET_CACHE_TTL_SECONDS = 60;

const marketKey = (code: string) => `savers:market:v1:${code}`;
const siteMarketKey = (siteId: number) => `savers:site-market:v1:${siteId}`;
const orgTimezoneKey = (orgId: number) => `savers:org-tz:v1:${orgId}`;

/** What is cached per market: the market plus every settings version (dates as ISO strings). */
interface CachedMarket {
  market: MarketInfo;
  versions: (Omit<MarketSettings, 'effectiveFrom'> & { effectiveFrom: string })[];
}

/**
 * Markets and their effective-dated settings (SPEC §3).
 * - resolve(): R-MKT-03, the version with the greatest effectiveFrom ≤ at.
 * - marketForSite(): R-MKT-01, from Site.marketCode; none → SAVERS_MARKET_NOT_LIVE.
 * - orgTimezone(): Organisation.timezone → oldest site timezone → market default.
 * Lookups are cached in Redis for 60 s; writes call the invalidate* methods. Redis failures fall back to the DB.
 */
@Injectable()
export class MarketSettingsService {
  private readonly logger = new Logger(MarketSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async getMarket(code: string): Promise<MarketInfo | null> {
    return (await this.loadMarket(code))?.market ?? null;
  }

  /** Settings in effect for the market at `at`. Throws SAVERS_MARKET_NOT_LIVE if the market or a version is missing. */
  async resolve(marketCode: string, at: Date = new Date()): Promise<ResolvedMarketSettings> {
    const cached = await this.loadMarket(marketCode);
    if (!cached) throw marketNotLive({ marketCode });
    const versions = cached.versions.map((v) => ({ ...v, effectiveFrom: new Date(v.effectiveFrom) }));
    const settings = pickEffective(versions, at);
    if (!settings) throw marketNotLive({ marketCode });
    return { market: cached.market, settings };
  }

  /** The site's market (R-MKT-01). Throws SAVERS_MARKET_NOT_LIVE when the site has none. */
  async marketForSite(siteId: number): Promise<MarketInfo> {
    const code = await this.cached(siteMarketKey(siteId), async () => {
      const site = await this.prisma.site.findUnique({ where: { id: siteId }, select: { marketCode: true } });
      return { code: site?.marketCode ?? null };
    });
    const market = code.code ? await this.getMarket(code.code) : null;
    if (!market) throw marketNotLive({ siteId });
    return market;
  }

  /** As marketForSite, and the market must be LIVE (sites in other markets cannot activate Savers). */
  async liveMarketForSite(siteId: number): Promise<MarketInfo> {
    const market = await this.marketForSite(siteId);
    if (market.status !== MarketStatus.LIVE) throw marketNotLive({ siteId, marketCode: market.code });
    return market;
  }

  /** IANA timezone for org-level display, or null when nothing is known. */
  async orgTimezone(orgId: number): Promise<string | null> {
    const { timezone } = await this.cached(orgTimezoneKey(orgId), async () => {
      const org = await this.prisma.organisation.findUnique({
        where: { id: orgId },
        select: { timezone: true, region: true },
      });
      if (!org) return { timezone: null };
      if (org.timezone) return { timezone: org.timezone };

      const site = await this.prisma.site.findFirst({
        where: { organisationId: orgId, timezone: { not: null }, NOT: { timezone: '' } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { timezone: true },
      });
      if (site?.timezone) return { timezone: site.timezone };

      const marketCode =
        org.region ??
        (
          await this.prisma.site.findFirst({
            where: { organisationId: orgId, marketCode: { not: null } },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { marketCode: true },
          })
        )?.marketCode;
      const market = marketCode ? await this.getMarket(marketCode) : null;
      return { timezone: market?.timezoneDefault ?? null };
    });
    return timezone;
  }

  invalidateMarket(code: string): Promise<void> {
    return this.forget(marketKey(code));
  }

  invalidateSite(siteId: number): Promise<void> {
    return this.forget(siteMarketKey(siteId));
  }

  invalidateOrg(orgId: number): Promise<void> {
    return this.forget(orgTimezoneKey(orgId));
  }

  private async loadMarket(code: string): Promise<CachedMarket | null> {
    const value = await this.cached(marketKey(code), async () => {
      const market = await this.prisma.market.findUnique({
        where: { code },
        include: { settings: { orderBy: { effectiveFrom: 'asc' } } },
      });
      if (!market) return { found: null };
      const found: CachedMarket = {
        market: {
          code: market.code,
          name: market.name,
          currency: market.currency,
          taxName: market.taxName,
          taxRateBps: market.taxRateBps,
          timezoneDefault: market.timezoneDefault,
          status: market.status,
        },
        versions: market.settings.map(toCachedVersion),
      };
      return { found };
    });
    return value.found;
  }

  private async cached<T extends object>(key: string, load: () => Promise<T>): Promise<T> {
    try {
      const hit = await this.redis.getJson<T>(key);
      if (hit) return hit;
    } catch (err) {
      this.logger.warn(`Redis read failed for ${key}: ${(err as Error).message}`);
    }
    const value = await load();
    try {
      await this.redis.setJson(key, value, MARKET_CACHE_TTL_SECONDS);
    } catch (err) {
      this.logger.warn(`Redis write failed for ${key}: ${(err as Error).message}`);
    }
    return value;
  }

  private async forget(key: string): Promise<void> {
    try {
      await this.redis.del(key);
    } catch (err) {
      this.logger.warn(`Redis delete failed for ${key}: ${(err as Error).message}`);
    }
  }
}

function toCachedVersion(v: MarketSettingVersion): CachedMarket['versions'][number] {
  return {
    versionId: v.id,
    effectiveFrom: v.effectiveFrom.toISOString(),
    commissionBps: v.commissionBps,
    donationEnabled: v.donationEnabled,
    donationShareBps: v.donationShareBps,
    donationRecipientName: v.donationRecipientName,
    estimatedFeeBps: v.estimatedFeeBps,
    estimatedFeeFixedMinor: v.estimatedFeeFixedMinor,
    cancellationCutoffMinutes: v.cancellationCutoffMinutes,
    noShowGraceMinutes: v.noShowGraceMinutes,
    reservationTtlSeconds: v.reservationTtlSeconds,
    issueReportWindowHours: v.issueReportWindowHours,
    purchaseLimitsEnabled: v.purchaseLimitsEnabled,
    defaultMaxPerCustomer: v.defaultMaxPerCustomer,
    minBagDiscountBps: v.minBagDiscountBps,
    minItemDiscountBps: v.minItemDiscountBps,
    minOrderTotalMinor: v.minOrderTotalMinor,
    noShowFlagThreshold: v.noShowFlagThreshold,
    issueFlagThreshold: v.issueFlagThreshold,
    flagWindowDays: v.flagWindowDays,
    allergenLabels: v.allergenLabels as unknown as AllergenLabel[],
    dateRules: v.dateRules as unknown as MarketDateRules,
  };
}
