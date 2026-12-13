import { BadRequestException, Injectable } from '@nestjs/common';
import { ProductKind } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { EnterpriseScopeService } from '../../enterprise/services/enterprise-scope.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { SiteAdminScope } from '../issues/site-admin-scope';
import { ProductCaller } from '../products/product-access';
import { SaversClock } from '../savers-clock';
import { enterpriseOnly, forbiddenSite } from '../savers.errors';
import { MAX_PERIOD_DAYS } from './insights.definitions';
import { SaversInsightsQueryDto } from './insights.dto';
import { siteState } from './site-state';

/** Fallback when nothing better is known (R-RPT-12 platform buckets). */
export const PLATFORM_TIMEZONE = 'Australia/Melbourne';

export interface InsightsPeriod {
  /** Local dates, inclusive */
  from: string;
  to: string;
}

/**
 * Everything one insights query needs, resolved on the server (R-PERM-01). Every endpoint (B17–B23, PB1 D-tabs, S13
 * statements and analytics, PB2 admin overview) reads through this, so the numbers can never differ between screens.
 */
export interface InsightsScope {
  /** null = platform scope (every organisation; admin and analytics) */
  organisationId: number | null;
  /** null = every site of the organisation (or of the platform) */
  siteIds: number[] | null;
  /** Snapshot filters (R-RPT-14), already validated to belong to the organisation */
  groupId?: number;
  clusterId?: number;
  territoryId?: number;
  categoryKey?: string;
  /** Platform analytics (S13 §D `categories=`): any of these taxonomy keys */
  categoryKeys?: string[];
  /** Platform analytics (S13 §D `businessTypes=`): organisations with one of these venue types */
  venueTypes?: string[];
  kind?: ProductKind;
  /**
   * Money is never summed across currencies: every money query is for one currency. null = every currency, for
   * counts only (units, orders, buyers, businesses); money methods refuse it.
   */
  currency: string | null;
  /** Platform scope: only these markets (null = all) */
  marketCodes: string[] | null;
  /** IANA zone the period and day/window buckets are read in (R-RPT-11) */
  timezone: string;
  period: InsightsPeriod;
  /** The previous period of equal length (PB1 `prior=true`) */
  priorPeriod: InsightsPeriod;
}

export interface PlatformScopeInput {
  currency: string | null;
  categoryKeys?: string[];
  venueTypes?: string[];
  marketCodes?: string[] | null;
  timezone?: string;
  from?: string;
  to?: string;
  categoryKey?: string;
  kind?: ProductKind;
}

const DAY_MS = 86_400_000;

function parseDate(d: string): number {
  const t = Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  // 2026-02-31 → March: a date that does not round-trip is not a date.
  if (new Date(t).toISOString().slice(0, 10) !== d) throw new BadRequestException(`${d} is not a valid date`);
  return t;
}

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** YYYY-MM-DD of `at` in `timeZone`. */
export function localDateIn(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** Validates and defaults a period: `from` = first of this month, `to` = today (local), ≤ MAX_PERIOD_DAYS, from ≤ to. */
export function resolvePeriod(
  input: { from?: string; to?: string },
  now: Date,
  timeZone: string,
): { period: InsightsPeriod; priorPeriod: InsightsPeriod } {
  const today = localDateIn(now, timeZone);
  const to = input.to ?? (input.from && input.from > today ? input.from : today);
  const from = input.from ?? `${to.slice(0, 7)}-01`;
  const f = parseDate(from);
  const t = parseDate(to);
  if (f > t) throw new BadRequestException('from must be on or before to');
  const days = Math.round((t - f) / DAY_MS) + 1;
  if (days > MAX_PERIOD_DAYS) throw new BadRequestException(`The period can be at most ${MAX_PERIOD_DAYS} days`);
  return {
    period: { from, to },
    priorPeriod: { from: iso(f - days * DAY_MS), to: iso(f - DAY_MS) },
  };
}

function isValidZone(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Turns a business caller and the B.7 query into an InsightsScope:
 * - who: SITE_ADMIN or above, and the view-only Enterprise Admin (SPEC §2 "Payments / net earnings": staff ❌);
 *   the same rule for every insight, since the overview carries net earnings;
 * - `siteId`: one site in reach, else 404 SAVERS_FORBIDDEN_SITE;
 * - `groupId`/`clusterId`/`territoryId`: enterprise orgs only (400 SAVERS_ENTERPRISE_ONLY), ids of the caller's
 *   organisation only (404); filtered on the records' snapshot ids, and still inside the caller's reach;
 * - `state`: sites whose postcode is in that state;
 * - timezone: the site's for one site, the organisation's primary timezone for all sites (R-RPT-11);
 * - currency: the market currency of the sites in view (the most common one if an organisation spans markets).
 */
@Injectable()
export class InsightsScopeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly siteAdmins: SiteAdminScope,
    private readonly enterprise: EnterpriseScopeService,
    private readonly markets: MarketSettingsService,
    private readonly clock: SaversClock,
  ) {}

  async forBusiness(caller: ProductCaller, query: SaversInsightsQueryDto): Promise<InsightsScope> {
    const organisationId = caller.organisationId;
    const managed = await this.siteAdmins.requireSites(caller, 'see Savers insights and payments');

    const hasStructure = query.groupId !== undefined || query.clusterId !== undefined || query.territoryId !== undefined;
    if (hasStructure) {
      if (!(await this.enterprise.isEnterprise(organisationId))) throw enterpriseOnly();
      // Each throws 404 when the id is not one of this organisation's.
      if (query.groupId !== undefined) await this.enterprise.resolveGroup(organisationId, query.groupId);
      if (query.clusterId !== undefined) await this.enterprise.resolveCluster(organisationId, query.clusterId);
      if (query.territoryId !== undefined) await this.enterprise.resolveTerritory(organisationId, query.territoryId);
    }

    const sites = await this.prisma.site.findMany({
      where: { organisationId, ...(managed === null ? {} : { id: { in: managed } }) },
      select: { id: true, postcode: true, marketCode: true, timezone: true, market: { select: { currency: true, timezoneDefault: true } } },
      orderBy: { id: 'asc' },
    });

    let inView = sites;
    const single = query.siteId && query.siteId !== 'all' ? Number(query.siteId) : null;
    if (single !== null) {
      inView = sites.filter((s) => s.id === single);
      if (!inView.length) throw forbiddenSite({ siteId: single });
    }
    if (query.state) inView = inView.filter((s) => siteState(s.marketCode, s.postcode) === query.state);

    // Narrowed (a site, a state, or a reach smaller than the organisation) → explicit ids; otherwise every site,
    // which also keeps orders of sites created after this request in view.
    const narrowed = single !== null || !!query.state || managed !== null;
    const siteIds = narrowed ? inView.map((s) => s.id) : null;

    let timezone: string | null = null;
    if (single !== null) {
      const s = inView[0];
      timezone = isValidZone(s?.timezone) ? s.timezone : (s?.market?.timezoneDefault ?? null);
    }
    if (!isValidZone(timezone)) timezone = await this.markets.orgTimezone(organisationId);
    if (!isValidZone(timezone)) timezone = PLATFORM_TIMEZONE;

    const currencyCount = new Map<string, number>();
    for (const s of inView.length ? inView : sites) {
      const c = s.market?.currency;
      if (c) currencyCount.set(c, (currencyCount.get(c) ?? 0) + 1);
    }
    const currency = [...currencyCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? 'AUD';

    const { period, priorPeriod } = resolvePeriod(query, this.clock.now(), timezone);
    return {
      organisationId,
      siteIds,
      groupId: query.groupId,
      clusterId: query.clusterId,
      territoryId: query.territoryId,
      categoryKey: query.categoryKey,
      kind: query.kind === 'BAG' ? ProductKind.BAG : query.kind === 'ITEM' ? ProductKind.ITEM : undefined,
      currency,
      marketCodes: null,
      timezone,
      period,
      priorPeriod,
    };
  }

  /** Platform scope (all organisations, one currency): S13 analytics and statements' maths, PB2 admin overview. */
  forPlatform(input: PlatformScopeInput): InsightsScope {
    const timezone = isValidZone(input.timezone) ? input.timezone : PLATFORM_TIMEZONE;
    const { period, priorPeriod } = resolvePeriod(input, this.clock.now(), timezone);
    return {
      organisationId: null,
      siteIds: null,
      currency: input.currency,
      marketCodes: input.marketCodes?.length ? input.marketCodes : null,
      categoryKey: input.categoryKey,
      categoryKeys: input.categoryKeys?.length ? input.categoryKeys : undefined,
      venueTypes: input.venueTypes?.length ? input.venueTypes : undefined,
      kind: input.kind,
      timezone,
      period,
      priorPeriod,
    };
  }

  /** One organisation, every site, one currency (S13 monthly statement). */
  forOrganisation(organisationId: number, currency: string, timezone: string, period: InsightsPeriod): InsightsScope {
    const { priorPeriod } = resolvePeriod(period, this.clock.now(), timezone);
    return { organisationId, siteIds: null, currency, marketCodes: null, timezone, period, priorPeriod };
  }
}
