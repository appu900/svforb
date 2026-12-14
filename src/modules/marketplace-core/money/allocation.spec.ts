import { allocate, estimateBusinessShare } from './allocation';
import { roundHalfUp } from './round';

const AU = { commissionBps: 2000, donationEnabled: true, donationShareBps: 1000 };

describe('allocate (SPEC §8.5)', () => {
  it.each([
    // label, gross, fee, net, business, saveful, donation, keeps
    ['brief $10 example', 1000, 50, 950, 760, 190, 19, 171],
    ['odd cents rounds business half-up (761.6 → 762)', 999, 47, 952, 762, 190, 19, 171],
    ['odd cents rounds down below half (762.4 → 762)', 1001, 48, 953, 762, 191, 19, 172],
    ['0 fee', 1000, 0, 1000, 800, 200, 20, 180],
    ['100% refund keeping the original fee: Saveful absorbs it (R-PAY-02)', 0, 50, -50, 0, -50, 0, -50],
    ['fee equals gross', 50, 50, 0, 0, 0, 0, 0],
    ['1 cent', 1, 0, 1, 1, 0, 0, 0],
  ])('%s', (_label, grossMinor, feeMinor, net, business, saveful, donation, keeps) => {
    const r = allocate({ ...AU, grossMinor, feeMinor });
    expect(r).toEqual({
      netMinor: net,
      businessShareMinor: business,
      savefulShareMinor: saveful,
      donationMinor: donation,
      savefulKeepsMinor: keeps,
    });
    expect(r.businessShareMinor + r.donationMinor + r.savefulKeepsMinor).toBe(r.netMinor);
  });

  it('R-PAY-03 partial refund recomputes on gross − refund with the original fee', () => {
    // $10 charged, fee 50c, $4 refunded → gross' 600
    expect(allocate({ ...AU, grossMinor: 600, feeMinor: 50 }).businessShareMinor).toBe(440);
  });

  it('no donation when the market has it switched off', () => {
    const r = allocate({ ...AU, donationEnabled: false, grossMinor: 1000, feeMinor: 50 });
    expect(r.donationMinor).toBe(0);
    expect(r.savefulKeepsMinor).toBe(190);
  });

  it('rounds the donation half-up', () => {
    // net 150, commission 10% → business 135, Saveful 15, donation 10% = 1.5 → 2
    const r = allocate({ commissionBps: 1000, donationEnabled: true, donationShareBps: 1000, grossMinor: 150, feeMinor: 0 });
    expect(r.donationMinor).toBe(2);
  });

  it.each([
    ['negative gross', { grossMinor: -1, feeMinor: 0 }],
    ['negative fee', { grossMinor: 100, feeMinor: -1 }],
    ['fractional cents', { grossMinor: 100.5, feeMinor: 0 }],
  ])('rejects %s', (_label, amounts) => {
    expect(() => allocate({ ...AU, ...amounts })).toThrow(RangeError);
  });

  it('rejects a commission outside 0..10000 bps', () => {
    expect(() => allocate({ ...AU, commissionBps: 10001, grossMinor: 100, feeMinor: 0 })).toThrow(RangeError);
  });
});

describe('estimateBusinessShare (SPEC §5.3)', () => {
  const AU_DEFAULTS = { estimatedFeeBps: 175, estimatedFeeFixedMinor: 30 };
  /** The example fee the brief and design copy use ($10 → $7.60, B06A $6 → $4.56): 5%, no fixed part. */
  const DESIGN_EXAMPLE_FEE = { estimatedFeeBps: 500, estimatedFeeFixedMinor: 0 };

  it('B06A $6 → about $4.56 with the design example fee (5%)', () => {
    expect(estimateBusinessShare(600, DESIGN_EXAMPLE_FEE, 2000)).toBe(456);
  });

  it('$10 → $7.60 with the design example fee', () => {
    expect(estimateBusinessShare(1000, DESIGN_EXAMPLE_FEE, 2000)).toBe(760);
  });

  it('B06A $6 → about $4.48 with the seeded AU defaults (1.75% + 30c)', () => {
    // (600 − (10.5 + 30)) × 0.8 = 447.6 → 448
    expect(estimateBusinessShare(600, AU_DEFAULTS, 2000)).toBe(448);
  });

  it('$10 → $7.62 with the seeded AU defaults', () => {
    expect(estimateBusinessShare(1000, AU_DEFAULTS, 2000)).toBe(762);
  });

  it('rounds once on the exact value, not on the intermediate fee', () => {
    // fee 10.5 would round to 11 first and give 447; the exact value is 447.6 → 448
    expect(estimateBusinessShare(600, AU_DEFAULTS, 2000)).not.toBe(447);
  });

  it('never goes below 0 when the fixed fee exceeds the price', () => {
    expect(estimateBusinessShare(20, AU_DEFAULTS, 2000)).toBe(0);
  });

  it('applies an enterprise commission override', () => {
    expect(estimateBusinessShare(1000, DESIGN_EXAMPLE_FEE, 1500)).toBe(808);
  });
});

describe('roundHalfUp', () => {
  it.each([
    [5, 2, 3],
    [3, 2, 2],
    [1, 2, 1],
    [1, 3, 0],
    [2, 3, 1],
    [-5, 2, -3],
    [0, 7, 0],
  ])('%i / %i → %i', (n, d, expected) => {
    expect(roundHalfUp(n, d)).toBe(expected);
  });

  it('rejects a non-positive denominator', () => {
    expect(() => roundHalfUp(1, 0)).toThrow(RangeError);
  });
});
