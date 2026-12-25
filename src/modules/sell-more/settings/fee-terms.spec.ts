import { FeeCalc } from '@prisma/client';
import { commissionLabel, commissionOn, commissionRule, commissionTerms, storedCommissionRule } from './fee-terms';

const TIERS = [
  { upToMinor: 500_000, rateBps: 1000 },
  { upToMinor: 2_000_000, rateBps: 750 },
  { upToMinor: null, rateBps: 500 },
];

describe('Sell More commission (R-SM-FEE-02)', () => {
  const flat = commissionRule({ calc: 'FLAT', rateBps: 1000 });
  const tiered = commissionRule({ calc: 'TIERED', tiers: TIERS });

  it('$8,000 is $800 flat and $725 tiered', () => {
    expect(commissionOn(flat, 800_000)).toBe(80_000);
    expect(commissionOn(tiered, 800_000)).toBe(72_500);
  });

  it.each([
    [0, 0],
    [500_000, 50_000],
    [2_000_000, 162_500],
    [2_000_020, 162_501],
    [100_000_000, 5_062_500],
  ])('tier edges: %i → %i', (goods, fee) => expect(commissionOn(tiered, goods)).toBe(fee));

  it('a 0% deal charges nothing', () => {
    expect(commissionOn(commissionRule({ calc: 'FLAT', rateBps: 0 }), 800_000)).toBe(0);
  });

  it('a rule survives being stored on an order', () => {
    for (const rule of [flat, tiered]) {
      expect(commissionOn(storedCommissionRule(JSON.parse(JSON.stringify(rule))), 800_000)).toBe(commissionOn(rule, 800_000));
    }
  });

  it.each([[null], [{}], [{ calc: FeeCalc.FIXED, amountMinor: 1 }], [{ calc: FeeCalc.FLAT_BPS }]])('refuses a broken stored rule: %j', (v) => {
    expect(() => storedCommissionRule(v)).toThrow(RangeError);
  });

  it('labels', () => {
    expect(commissionLabel(flat)).toBe('10%');
    expect(commissionLabel(tiered)).toBe('10% up to $5,000, 7.5% to $20,000, then 5%');
    expect(commissionTerms(tiered)).toEqual({ calc: 'TIERED', rateBps: null, tiers: TIERS });
  });
});
