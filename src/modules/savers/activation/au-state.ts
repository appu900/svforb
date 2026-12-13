import { AU_STATES, AuState } from '../../marketplace-core/verification/verification.service';

/** Australia Post postcode ranges → state (inclusive). */
const RANGES: readonly [number, number, AuState][] = [
  [200, 299, 'ACT'],
  [800, 999, 'NT'],
  [1000, 2599, 'NSW'],
  [2600, 2618, 'ACT'],
  [2619, 2899, 'NSW'],
  [2900, 2920, 'ACT'],
  [2921, 2999, 'NSW'],
  [3000, 3999, 'VIC'],
  [4000, 4999, 'QLD'],
  [5000, 5999, 'SA'],
  [6000, 6999, 'WA'],
  [7000, 7999, 'TAS'],
  [8000, 8999, 'VIC'],
  [9000, 9999, 'QLD'],
];

const NAMES: readonly [RegExp, AuState][] = [
  [/\bnew south wales\b/i, 'NSW'],
  [/\baustralian capital territory\b/i, 'ACT'],
  [/\bnorthern territory\b/i, 'NT'],
  [/\bvictoria\b/i, 'VIC'],
  [/\bqueensland\b/i, 'QLD'],
  [/\bsouth australia\b/i, 'SA'],
  [/\bwestern australia\b/i, 'WA'],
  [/\btasmania\b/i, 'TAS'],
];

export function stateFromPostcode(postcode: string | null | undefined): AuState | null {
  const digits = (postcode ?? '').trim();
  if (!/^\d{3,4}$/.test(digits)) return null;
  const n = Number(digits);
  return RANGES.find(([from, to]) => n >= from && n <= to)?.[2] ?? null;
}

/**
 * A site's AU state for the food-registration rule: the postcode column, else a state abbreviation or name in the
 * address ("… Sydney NSW 2000"), else a postcode at the end of the address. Null when none of these works.
 */
export function siteState(site: { postcode: string | null; address: string }): AuState | null {
  const fromPostcode = stateFromPostcode(site.postcode);
  if (fromPostcode) return fromPostcode;

  const address = site.address ?? '';
  const abbreviation = address.match(new RegExp(`\\b(${AU_STATES.join('|')})\\b`));
  if (abbreviation) return abbreviation[1] as AuState;
  const named = NAMES.find(([re]) => re.test(address));
  if (named) return named[1];
  const trailing = address.match(/\b(\d{4})\s*(,?\s*australia)?\s*$/i);
  return trailing ? stateFromPostcode(trailing[1]) : null;
}
