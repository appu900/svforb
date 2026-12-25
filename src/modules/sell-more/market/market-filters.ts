import { SellMoreDeliveryMethod, SellMoreFormatKey, StorageKind } from '@prisma/client';
import { SAVERS_CATEGORY_KEYS } from '../../savers/taxonomy.constants';
import { STATE_NAME } from '../access/describe';

export const MARKET_SORTS = ['NEAREST', 'PRICE_PER_KG', 'NEWEST', 'ENDING'] as const;
export type MarketSort = (typeof MARKET_SORTS)[number];

/** Search filters as saved and searched (R-SM-MKT-03). Empty lists and nulls mean "any". */
export interface MarketFilters {
  q: string | null;
  category: string[];
  distanceKm: number | null;
  state: string | null;
  format: SellMoreFormatKey[];
  storage: StorageKind[];
  delivery: SellMoreDeliveryMethod[];
  sort: MarketSort;
}

function list<T extends string>(raw: Record<string, unknown>, key: string, allowed: readonly T[]): T[] {
  // `category[]=A&category[]=B`, `category=A&category=B`, `category=A,B`, or a JSON list from a saved search.
  const value = raw[`${key}[]`] ?? raw[key];
  const parts = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []).filter((v): v is string => typeof v === 'string').map((v) => v.trim());
  return allowed.filter((a) => parts.includes(a));
}

const one = (v: unknown): unknown => (Array.isArray(v) ? v[0] : v);

/** Reads filters from a query string or a request body. Anything unknown is left out, so an old saved search still runs. */
export function readFilters(raw: Record<string, unknown>): MarketFilters {
  const q = one(raw.q);
  const km = Number(one(raw.distanceKm));
  const state = one(raw.state);
  const sort = one(raw.sort);
  return {
    q: typeof q === 'string' && q.trim() ? q.trim().slice(0, 100) : null,
    category: list(raw, 'category', SAVERS_CATEGORY_KEYS),
    distanceKm: Number.isFinite(km) && km >= 1 ? Math.min(Math.round(km), 5000) : null,
    state: typeof state === 'string' && Object.hasOwn(STATE_NAME, state) ? state : null,
    format: list(raw, 'format', Object.values(SellMoreFormatKey)),
    storage: list(raw, 'storage', Object.values(StorageKind)),
    delivery: list(raw, 'delivery', Object.values(SellMoreDeliveryMethod)),
    sort: MARKET_SORTS.find((s) => s === sort) ?? 'NEAREST',
  };
}
