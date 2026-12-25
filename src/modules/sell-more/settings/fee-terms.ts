import { FeeCalc } from '@prisma/client';
import { FeeRule, FeeTier, computeFee, parseTiers } from '../../marketplace-core/fees/compute-fee';

/** Commission as the API shows it (CONTRACT B.1 FeeTerms). */
export interface CommissionTerms {
  calc: 'FLAT' | 'TIERED';
  rateBps: number | null;
  tiers: FeeTier[];
}

export interface FeeTerms {
  commission: CommissionTerms;
  monthlyFeeMinor: number;
  onboardingFeeMinor: number;
  minimumOrderMinor: number;
  savingLimitPercent: number;
  invoicedMonthly: boolean;
  currency: string;
}

export function commissionTerms(rule: FeeRule): CommissionTerms {
  return rule.calc === FeeCalc.TIERED_MARGINAL
    ? { calc: 'TIERED', rateBps: null, tiers: parseTiers(rule.tiers) }
    : { calc: 'FLAT', rateBps: rule.rateBps ?? 0, tiers: [] };
}

export function commissionRule(terms: { calc: 'FLAT' | 'TIERED'; rateBps?: number | null; tiers?: FeeTier[] | null }): FeeRule {
  return terms.calc === 'TIERED'
    ? { calc: FeeCalc.TIERED_MARGINAL, tiers: parseTiers(terms.tiers) }
    : { calc: FeeCalc.FLAT_BPS, rateBps: terms.rateBps ?? null };
}

/** The rule as copied onto an order, read back and checked (R-SM-FEE-03). */
export function storedCommissionRule(value: unknown): FeeRule {
  const v = value as { calc?: FeeCalc; rateBps?: number | null; tiers?: unknown } | null;
  if (v?.calc === FeeCalc.TIERED_MARGINAL) return { calc: v.calc, tiers: parseTiers(v.tiers) };
  if (v?.calc === FeeCalc.FLAT_BPS && typeof v.rateBps === 'number') return { calc: v.calc, rateBps: v.rateBps };
  throw new RangeError('Order has no valid commission rule');
}

export function commissionOn(rule: FeeRule, goodsMinor: number): number {
  return computeFee(rule, goodsMinor);
}

const percent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;
const dollars = (minor: number) => `$${(minor / 100).toLocaleString('en-AU', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** "10%" or "10% up to $5,000, 7.5% to $20,000, then 5%". */
export function commissionLabel(rule: FeeRule): string {
  const terms = commissionTerms(rule);
  if (terms.calc === 'FLAT') return percent(terms.rateBps ?? 0);
  if (terms.tiers.length === 1) return percent(terms.tiers[0].rateBps);
  return terms.tiers
    .map((t, i) => (t.upToMinor === null ? `then ${percent(t.rateBps)}` : `${percent(t.rateBps)} ${i === 0 ? 'up to' : 'to'} ${dollars(t.upToMinor)}`))
    .join(', ');
}
