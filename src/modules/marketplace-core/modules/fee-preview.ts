import { ModuleKey, ModulePriceKey } from '@prisma/client';

/**
 * Monthly fee preview (R-MOD-05, D06/D07). Pure: the caller loads switches and prices.
 *
 * Per site: MFC + CONNECT both on → the combined price; otherwise the sum of what is on.
 * Single-site organisations: Connect is always free. SAVERS costs nothing per month (commission only).
 * SELL_MORE is one fee for the organisation. Prices: the site's own ModulePrice row, else the org row,
 * else the scope default; enterprise organisations have no defaults for MFC/CONNECT (set per org in D06).
 */

export type PreviewScope = 'SINGLE' | 'MULTI' | 'ENTERPRISE';

export interface PreviewPrice {
  priceKey: ModulePriceKey;
  /** null = organisation default */
  siteId: number | null;
  amountMinor: number;
  effectiveFrom: Date;
}

export interface PreviewSite {
  siteId: number;
  name?: string | null;
  /** Site switches; a missing key means "not off". */
  modules?: Partial<Record<ModuleKey, boolean>>;
}

export interface PreviewInput {
  scope: PreviewScope;
  /** IANA timezone of the organisation (for "fees from the 1st of next month"). */
  timezone: string;
  currency?: string;
  /** Organisation switches in effect (MFC/CONNECT already resolved against the plan by the caller). */
  orgModules: Partial<Record<ModuleKey, boolean>>;
  sites: PreviewSite[];
  prices: PreviewPrice[];
}

export interface PreviewSiteLine {
  siteId: number;
  name: string | null;
  modules: { MFC: boolean; CONNECT: boolean; SAVERS: boolean };
  /** Which price applies (null when nothing billable is on). */
  priceKey: ModulePriceKey | null;
  /** null when a needed price is not set (enterprise without D06 prices). */
  monthlyFeeMinor: number | null;
}

export interface MonthlyFeePreview {
  asOf: Date;
  /** The instant prices were read at (= asOf unless PreviewOptions.pricesAsOf was given). */
  pricesAsOf: Date;
  currency: string;
  /** First day of the month after `asOf`, in the organisation's timezone (YYYY-MM-DD). */
  monthlyFeeFrom: string;
  /** That day's local midnight as a UTC instant. */
  monthlyFeeFromAt: Date;
  sites: PreviewSiteLine[];
  sellMore: { enabled: boolean; monthlyFeeMinor: number | null };
  totalMinor: number;
  /** false when any line is missing its price; totalMinor then counts only priced lines. */
  complete: boolean;
}

/** Scope defaults in minor units (R-MOD-05). Enterprise MFC/CONNECT prices are set per org. */
export const DEFAULT_MODULE_PRICES: Record<PreviewScope, Partial<Record<ModulePriceKey, number>>> = {
  SINGLE: { MFC: 4900, CONNECT: 0, MFC_CONNECT: 4900, SELL_MORE: 9900 },
  MULTI: { MFC: 6900, CONNECT: 6900, MFC_CONNECT: 9900, SELL_MORE: 9900 },
  ENTERPRISE: { SELL_MORE: 9900 },
};

export interface PreviewOptions {
  /** Price the lines at this instant instead of `asOf` (e.g. the 1st of next month, for "fees from…"). */
  pricesAsOf?: Date;
}

export function previewMonthlyFee(input: PreviewInput, asOf: Date, opts: PreviewOptions = {}): MonthlyFeePreview {
  const priceAt = opts.pricesAsOf ?? asOf;
  const orgOn = (m: ModuleKey) => input.orgModules[m] === true;
  const priceFor = (key: ModulePriceKey, siteId: number | null) =>
    resolveModulePrice(input.scope, input.prices, key, siteId, priceAt);

  let total = 0;
  let complete = true;

  const sites: PreviewSiteLine[] = input.sites.map((site) => {
    const on = (m: ModuleKey) => orgOn(m) && site.modules?.[m] !== false;
    const modules = { MFC: on(ModuleKey.MFC), CONNECT: on(ModuleKey.CONNECT), SAVERS: on(ModuleKey.SAVERS) };

    let priceKey: ModulePriceKey | null = null;
    if (modules.MFC && modules.CONNECT) {
      // Single sites: Connect is free, so "both" costs the MFC price.
      priceKey = input.scope === 'SINGLE' ? ModulePriceKey.MFC : ModulePriceKey.MFC_CONNECT;
    } else if (modules.MFC) {
      priceKey = ModulePriceKey.MFC;
    } else if (modules.CONNECT) {
      priceKey = ModulePriceKey.CONNECT;
    }

    const monthlyFeeMinor = priceKey ? priceFor(priceKey, site.siteId) : 0;
    if (monthlyFeeMinor === null) complete = false;
    else total += monthlyFeeMinor;

    return { siteId: site.siteId, name: site.name ?? null, modules, priceKey, monthlyFeeMinor };
  });

  const sellMoreEnabled = orgOn(ModuleKey.SELL_MORE);
  const sellMoreFee = sellMoreEnabled ? priceFor(ModulePriceKey.SELL_MORE, null) : 0;
  if (sellMoreFee === null) complete = false;
  else total += sellMoreFee;

  const next = firstDayOfNextMonth(asOf, input.timezone);
  return {
    asOf,
    pricesAsOf: priceAt,
    currency: input.currency ?? 'AUD',
    monthlyFeeFrom: next.date,
    monthlyFeeFromAt: next.at,
    sites,
    sellMore: { enabled: sellMoreEnabled, monthlyFeeMinor: sellMoreFee },
    totalMinor: total,
    complete,
  };
}

/**
 * The price for one key at `at`: the site's own row, else the org row, else the scope default; null when none
 * (enterprise without D06 prices). Rows are append-only: the latest `effectiveFrom ≤ at` wins and, on a tie, the
 * row that comes later in `prices` (load them in insertion order). Connect is always free for single sites.
 */
export function resolveModulePrice(
  scope: PreviewScope,
  prices: readonly PreviewPrice[],
  key: ModulePriceKey,
  siteId: number | null,
  at: Date,
): number | null {
  if (scope === 'SINGLE' && key === ModulePriceKey.CONNECT) return 0;
  const latest = (rows: PreviewPrice[]) => {
    let best: PreviewPrice | null = null;
    for (const row of rows) {
      if (row.effectiveFrom.getTime() > at.getTime()) continue;
      if (!best || row.effectiveFrom.getTime() >= best.effectiveFrom.getTime()) best = row;
    }
    return best;
  };
  const rows = prices.filter((p) => p.priceKey === key);
  const own = siteId === null ? null : latest(rows.filter((p) => p.siteId === siteId));
  const chosen = own ?? latest(rows.filter((p) => p.siteId === null));
  if (chosen) return chosen.amountMinor;
  return DEFAULT_MODULE_PRICES[scope][key] ?? null;
}

// ─── Time zone helpers (Intl only, no dependency) ────────────────────────────

function zonedParts(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

/** Offset of `timeZone` from UTC at instant `at`, in ms. */
function offsetMs(at: Date, timeZone: string): number {
  const p = zonedParts(at, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** UTC instant of local midnight on y-m-d in `timeZone`. */
export function zonedMidnight(year: number, month: number, day: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day);
  let at = guess - offsetMs(new Date(guess), timeZone);
  // Re-check once in case the offset differs at the target instant (DST change).
  at = guess - offsetMs(new Date(at), timeZone);
  return new Date(at);
}

/** First day of the month after `asOf`, in `timeZone`. */
export function firstDayOfNextMonth(asOf: Date, timeZone: string): { date: string; at: Date } {
  const { year, month } = zonedParts(asOf, timeZone);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const date = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;
  return { date, at: zonedMidnight(nextYear, nextMonth, 1, timeZone) };
}
