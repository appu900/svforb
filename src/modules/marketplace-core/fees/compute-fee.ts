import { FeeCalc } from '@prisma/client';
import { BPS, assertBps, assertMinor, roundHalfUp } from '../money/round';

export interface FeeTier {
  /** Upper bound of this bracket in minor units; null = no upper bound (must be last). */
  upToMinor: number | null;
  rateBps: number;
}

export interface FeeRule {
  calc: FeeCalc;
  rateBps?: number | null;
  amountMinor?: number | null;
  tiers?: FeeTier[] | null;
}

/** Validates the JSON stored in FeeSchedule.tiers / OrgFeeOverride.tiers. */
export function parseTiers(value: unknown): FeeTier[] {
  if (!Array.isArray(value) || value.length === 0) throw new RangeError('tiers must be a non-empty array');
  let previous = 0;
  return value.map((raw, i) => {
    const tier = raw as Partial<FeeTier>;
    const isLast = i === value.length - 1;
    if (typeof tier.rateBps !== 'number') throw new RangeError(`tier ${i}: rateBps is required`);
    assertBps(`tier ${i} rateBps`, tier.rateBps);
    if (tier.upToMinor === null || tier.upToMinor === undefined) {
      if (!isLast) throw new RangeError(`tier ${i}: only the last tier may be unbounded`);
      return { upToMinor: null, rateBps: tier.rateBps };
    }
    assertMinor(`tier ${i} upToMinor`, tier.upToMinor);
    if (tier.upToMinor <= previous) throw new RangeError(`tier ${i}: upToMinor must be ascending`);
    if (isLast) throw new RangeError('the last tier must be unbounded (upToMinor: null)');
    previous = tier.upToMinor;
    return { upToMinor: tier.upToMinor, rateBps: tier.rateBps };
  });
}

/**
 * R-FEE-01. Pure: the fee on `baseMinor` under one rule.
 * - FLAT_BPS: base × rate
 * - FIXED: amountMinor
 * - TIERED_MARGINAL: each bracket's rate applies only to the part of the base inside it (like tax brackets).
 * Rounded once, half-up.
 */
export function computeFee(rule: FeeRule, baseMinor: number): number {
  assertMinor('baseMinor', baseMinor);
  if (baseMinor < 0) throw new RangeError('baseMinor must not be negative');

  switch (rule.calc) {
    case FeeCalc.FIXED: {
      if (rule.amountMinor === null || rule.amountMinor === undefined) throw new RangeError('FIXED fee needs amountMinor');
      assertMinor('amountMinor', rule.amountMinor);
      return rule.amountMinor;
    }
    case FeeCalc.FLAT_BPS: {
      if (rule.rateBps === null || rule.rateBps === undefined) throw new RangeError('FLAT_BPS fee needs rateBps');
      assertBps('rateBps', rule.rateBps);
      return roundHalfUp(baseMinor * rule.rateBps, BPS);
    }
    case FeeCalc.TIERED_MARGINAL: {
      const tiers = parseTiers(rule.tiers);
      let lower = 0;
      let numerator = 0;
      for (const tier of tiers) {
        const upper = tier.upToMinor ?? Number.POSITIVE_INFINITY;
        const portion = Math.min(baseMinor, upper) - lower;
        if (portion > 0) numerator += portion * tier.rateBps;
        if (baseMinor <= upper) break;
        lower = upper;
      }
      return roundHalfUp(numerator, BPS);
    }
    default:
      throw new RangeError(`unknown fee calc ${String(rule.calc)}`);
  }
}

/** The row in effect at `at`: greatest effectiveFrom ≤ at (R-MKT-03). Rows with null effectiveFrom are inactive. */
export function pickEffective<T extends { effectiveFrom: Date | null }>(rows: readonly T[], at: Date): T | null {
  let best: T | null = null;
  for (const row of rows) {
    if (!row.effectiveFrom || row.effectiveFrom.getTime() > at.getTime()) continue;
    if (!best || row.effectiveFrom.getTime() > (best.effectiveFrom as Date).getTime()) best = row;
  }
  return best;
}
