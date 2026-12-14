import { FeeCalc } from '@prisma/client';
import { computeFee, parseTiers, pickEffective } from './compute-fee';

const TIERS_10_75_5 = [
  { upToMinor: 500_000, rateBps: 1000 },
  { upToMinor: 1_000_000, rateBps: 750 },
  { upToMinor: null, rateBps: 500 },
];

describe('computeFee (R-FEE-01)', () => {
  it('tiered brackets: $8,000 with 10% / 7.5% / 5% → $725', () => {
    // $5,000 × 10% + $3,000 × 7.5%
    expect(computeFee({ calc: FeeCalc.TIERED_MARGINAL, tiers: TIERS_10_75_5 }, 800_000)).toBe(72_500);
  });

  it.each([
    [0, 0],
    [500_000, 50_000],
    [500_001, 50_000], // 1c at 7.5% = 0.075c → 0
    [1_000_000, 87_500],
    [1_200_000, 97_500], // + $2,000 × 5%
  ])('tiered on %i → %i', (base, expected) => {
    expect(computeFee({ calc: FeeCalc.TIERED_MARGINAL, tiers: TIERS_10_75_5 }, base)).toBe(expected);
  });

  it('flat bps rounds half-up', () => {
    expect(computeFee({ calc: FeeCalc.FLAT_BPS, rateBps: 2000 }, 950)).toBe(190);
    expect(computeFee({ calc: FeeCalc.FLAT_BPS, rateBps: 175 }, 600)).toBe(11); // 10.5 → 11
  });

  it('fixed returns the amount whatever the base', () => {
    expect(computeFee({ calc: FeeCalc.FIXED, amountMinor: 9900 }, 0)).toBe(9900);
    expect(computeFee({ calc: FeeCalc.FIXED, amountMinor: 9900 }, 123_456)).toBe(9900);
  });

  it('rejects a rule missing its parameter', () => {
    expect(() => computeFee({ calc: FeeCalc.FLAT_BPS }, 100)).toThrow(RangeError);
    expect(() => computeFee({ calc: FeeCalc.FIXED }, 100)).toThrow(RangeError);
    expect(() => computeFee({ calc: FeeCalc.TIERED_MARGINAL }, 100)).toThrow(RangeError);
  });

  it('rejects a negative base', () => {
    expect(() => computeFee({ calc: FeeCalc.FLAT_BPS, rateBps: 100 }, -1)).toThrow(RangeError);
  });
});

describe('parseTiers', () => {
  it.each([
    ['empty', []],
    ['not ascending', [{ upToMinor: 100, rateBps: 100 }, { upToMinor: 50, rateBps: 100 }, { upToMinor: null, rateBps: 1 }]],
    ['unbounded tier not last', [{ upToMinor: null, rateBps: 100 }, { upToMinor: 50, rateBps: 100 }]],
    ['last tier bounded', [{ upToMinor: 100, rateBps: 100 }]],
    ['rate over 100%', [{ upToMinor: null, rateBps: 10_001 }]],
    ['missing rate', [{ upToMinor: null }]],
  ])('rejects %s', (_label, tiers) => {
    expect(() => parseTiers(tiers)).toThrow(RangeError);
  });

  it('accepts a single open tier', () => {
    expect(parseTiers([{ upToMinor: null, rateBps: 1000 }])).toEqual([{ upToMinor: null, rateBps: 1000 }]);
  });
});

describe('pickEffective (R-MKT-03)', () => {
  const at = new Date('2026-06-01T00:00:00.000Z');
  const row = (id: number, iso: string | null) => ({ id, effectiveFrom: iso ? new Date(iso) : null });

  it('picks the latest past version, ignoring future ones', () => {
    const rows = [row(1, '2026-01-01T00:00:00Z'), row(2, '2026-05-01T00:00:00Z'), row(3, '2026-07-01T00:00:00Z')];
    expect(pickEffective(rows, at)?.id).toBe(2);
  });

  it('a version effective exactly at `at` is in effect', () => {
    const rows = [row(1, '2026-01-01T00:00:00Z'), row(2, '2026-06-01T00:00:00Z')];
    expect(pickEffective(rows, at)?.id).toBe(2);
  });

  it('a version 1 ms in the future is not', () => {
    const rows = [row(1, '2026-01-01T00:00:00Z'), row(2, '2026-06-01T00:00:00.001Z')];
    expect(pickEffective(rows, at)?.id).toBe(1);
  });

  it('ignores inactive rows (effectiveFrom null) and order of input', () => {
    const rows = [row(3, null), row(2, '2026-05-01T00:00:00Z'), row(1, '2026-01-01T00:00:00Z')];
    expect(pickEffective(rows, at)?.id).toBe(2);
  });

  it('returns null when nothing is in effect yet', () => {
    expect(pickEffective([row(1, '2026-07-01T00:00:00Z'), row(2, null)], at)).toBeNull();
  });
});
