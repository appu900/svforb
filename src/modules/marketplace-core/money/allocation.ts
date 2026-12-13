import { BPS, assertBps, assertMinor, roundHalfUp } from './round';

export interface AllocationInput {
  /** Amount charged (or, after a partial refund, gross − refunded: R-PAY-03). */
  grossMinor: number;
  /** Actual provider processing fee for the charge. */
  feeMinor: number;
  commissionBps: number;
  donationEnabled: boolean;
  donationShareBps: number;
}

export interface Allocation {
  netMinor: number;
  businessShareMinor: number;
  savefulShareMinor: number;
  donationMinor: number;
  savefulKeepsMinor: number;
}

/**
 * SPEC §8.5:
 *   net = gross − fee
 *   businessShare = roundHalfUp(net × (10000 − commissionBps) / 10000)
 *   savefulShare  = net − businessShare
 *   donation      = donationEnabled ? roundHalfUp(savefulShare × donationShareBps / 10000) : 0
 *   savefulKeeps  = savefulShare − donation
 *
 * When the fee is not covered (net ≤ 0, e.g. a full refund keeping the original fee), the business gets 0
 * and Saveful absorbs the shortfall (R-PAY-02). Business-caused fees are charged separately (R-PAY-04).
 */
export function allocate(input: AllocationInput): Allocation {
  const { grossMinor, feeMinor, commissionBps, donationEnabled, donationShareBps } = input;
  assertMinor('grossMinor', grossMinor);
  assertMinor('feeMinor', feeMinor);
  if (grossMinor < 0) throw new RangeError('grossMinor must not be negative');
  if (feeMinor < 0) throw new RangeError('feeMinor must not be negative');
  assertBps('commissionBps', commissionBps);
  assertBps('donationShareBps', donationShareBps);

  const netMinor = grossMinor - feeMinor;
  if (netMinor <= 0) {
    return {
      netMinor,
      businessShareMinor: 0,
      savefulShareMinor: netMinor,
      donationMinor: 0,
      savefulKeepsMinor: netMinor,
    };
  }

  const businessShareMinor = roundHalfUp(netMinor * (BPS - commissionBps), BPS);
  const savefulShareMinor = netMinor - businessShareMinor;
  const donationMinor = donationEnabled ? roundHalfUp(savefulShareMinor * donationShareBps, BPS) : 0;
  return {
    netMinor,
    businessShareMinor,
    savefulShareMinor,
    donationMinor,
    savefulKeepsMinor: savefulShareMinor - donationMinor,
  };
}

export interface EstimateSettings {
  estimatedFeeBps: number;
  estimatedFeeFixedMinor: number;
}

/**
 * "You receive about $X" (SPEC §5.3, B06A/B06C/B00):
 *   round((saverPrice − (saverPrice × estimatedFeeBps / 10000 + estimatedFeeFixed)) × (1 − commission))
 * computed as one exact fraction and rounded once. Never below 0.
 */
export function estimateBusinessShare(
  saverPriceMinor: number,
  settings: EstimateSettings,
  commissionBps: number,
): number {
  assertMinor('saverPriceMinor', saverPriceMinor);
  if (saverPriceMinor < 0) throw new RangeError('saverPriceMinor must not be negative');
  assertBps('estimatedFeeBps', settings.estimatedFeeBps);
  assertMinor('estimatedFeeFixedMinor', settings.estimatedFeeFixedMinor);
  assertBps('commissionBps', commissionBps);

  // (p·10000 − p·feeBps − fixed·10000) / 10000 = net after the example fee
  const netTimesBps = saverPriceMinor * (BPS - settings.estimatedFeeBps) - settings.estimatedFeeFixedMinor * BPS;
  if (netTimesBps <= 0) return 0;
  return roundHalfUp(netTimesBps * (BPS - commissionBps), BPS * BPS);
}
