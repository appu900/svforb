/**
 * The `state` filter (D-tabs, PB1) without a new column: sites store an address and postcode, and an Australian
 * postcode decides its state (Australia Post ranges). Other markets have no state, so a state filter never matches
 * them. Pure, so the same rule serves the query layer, `/sites` rows and CSV headers.
 */
export const AU_STATES = ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'] as const;
export type AuState = (typeof AU_STATES)[number];

const RANGES: readonly [number, number, AuState][] = [
  [200, 299, 'ACT'],
  [2600, 2618, 'ACT'],
  [2900, 2920, 'ACT'],
  [1000, 2599, 'NSW'],
  [2619, 2899, 'NSW'],
  [2921, 2999, 'NSW'],
  [800, 999, 'NT'],
  [3000, 3999, 'VIC'],
  [8000, 8999, 'VIC'],
  [4000, 4999, 'QLD'],
  [9000, 9999, 'QLD'],
  [5000, 5999, 'SA'],
  [6000, 6999, 'WA'],
  [7000, 7999, 'TAS'],
];

export function siteState(marketCode: string | null, postcode: string | null): AuState | null {
  if (marketCode !== 'AU' || !postcode) return null;
  const digits = postcode.trim();
  if (!/^\d{3,4}$/.test(digits)) return null;
  const n = Number(digits);
  // ACT ranges overlap NSW's wide range, so they are listed (and matched) first.
  for (const [lo, hi, state] of RANGES) if (n >= lo && n <= hi) return state;
  return null;
}
