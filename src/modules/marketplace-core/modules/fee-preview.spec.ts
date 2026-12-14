import { ModuleKey, ModulePriceKey } from '@prisma/client';
import { firstDayOfNextMonth, PreviewInput, PreviewPrice, previewMonthlyFee } from './fee-preview';

const AS_OF = new Date('2026-12-13T03:00:00Z');
const MEL = 'Australia/Melbourne';

const sites = (n: number, off: Partial<Record<number, Partial<Record<ModuleKey, boolean>>>> = {}) =>
  Array.from({ length: n }, (_, i) => ({ siteId: i + 1, modules: off[i + 1] ?? {} }));

const orgPrice = (priceKey: ModulePriceKey, amountMinor: number, from = '2026-01-01T00:00:00Z'): PreviewPrice => ({
  priceKey,
  siteId: null,
  amountMinor,
  effectiveFrom: new Date(from),
});

const base = (over: Partial<PreviewInput>): PreviewInput => ({
  scope: 'MULTI',
  timezone: MEL,
  orgModules: { MFC: true, CONNECT: true },
  sites: [],
  prices: [],
  ...over,
});

describe('previewMonthlyFee (R-MOD-05, deck examples)', () => {
  it('single café with MFC and Connect: $49 (Connect free for a single site)', () => {
    const p = previewMonthlyFee(base({ scope: 'SINGLE', sites: sites(1) }), AS_OF);
    expect(p.totalMinor).toBe(4900);
    expect(p.sites[0]).toMatchObject({ priceKey: ModulePriceKey.MFC, monthlyFeeMinor: 4900 });
    expect(p.complete).toBe(true);
  });

  it('single site with only Connect pays nothing', () => {
    const p = previewMonthlyFee(base({ scope: 'SINGLE', orgModules: { CONNECT: true }, sites: sites(1) }), AS_OF);
    expect(p.totalMinor).toBe(0);
    expect(p.sites[0].priceKey).toBe(ModulePriceKey.CONNECT);
  });

  it('8-site group at $99: $792, then $732 after switching Connect off at 2 sites', () => {
    expect(previewMonthlyFee(base({ sites: sites(8) }), AS_OF).totalMinor).toBe(79200);

    const after = previewMonthlyFee(base({ sites: sites(8, { 3: { CONNECT: false }, 7: { CONNECT: false } }) }), AS_OF);
    expect(after.totalMinor).toBe(73200);
    expect(after.sites.filter((s) => s.priceKey === ModulePriceKey.MFC).map((s) => s.siteId)).toEqual([3, 7]);
  });

  it('enterprise 20 sites at $129 combined / $79 MFC only (15 + 5): $2,330', () => {
    const off: Record<number, Partial<Record<ModuleKey, boolean>>> = {};
    for (let id = 16; id <= 20; id++) off[id] = { CONNECT: false };
    const p = previewMonthlyFee(
      base({
        scope: 'ENTERPRISE',
        sites: sites(20, off),
        prices: [orgPrice(ModulePriceKey.MFC_CONNECT, 12900), orgPrice(ModulePriceKey.MFC, 7900)],
      }),
      AS_OF,
    );
    expect(p.totalMinor).toBe(233000);
    expect(p.complete).toBe(true);
  });

  it('enterprise without a set price reports the line as missing, not $0', () => {
    const p = previewMonthlyFee(base({ scope: 'ENTERPRISE', sites: sites(2) }), AS_OF);
    expect(p.complete).toBe(false);
    expect(p.sites.every((s) => s.monthlyFeeMinor === null)).toBe(true);
    expect(p.totalMinor).toBe(0);
  });

  it('separate prices add up when one module is on per site; nothing on costs nothing', () => {
    const p = previewMonthlyFee(
      base({ sites: sites(3, { 2: { MFC: false }, 3: { MFC: false, CONNECT: false } }) }),
      AS_OF,
    );
    expect(p.sites.map((s) => [s.priceKey, s.monthlyFeeMinor])).toEqual([
      [ModulePriceKey.MFC_CONNECT, 9900],
      [ModulePriceKey.CONNECT, 6900],
      [null, 0],
    ]);
    expect(p.totalMinor).toBe(16800);
  });

  it('org switch off overrides site switches', () => {
    const p = previewMonthlyFee(base({ orgModules: { MFC: false, CONNECT: true }, sites: sites(2) }), AS_OF);
    expect(p.totalMinor).toBe(2 * 6900);
  });

  it('Savers adds no monthly fee', () => {
    const p = previewMonthlyFee(base({ orgModules: { MFC: true, CONNECT: true, SAVERS: true }, sites: sites(2) }), AS_OF);
    expect(p.totalMinor).toBe(2 * 9900);
    expect(p.sites[0].modules.SAVERS).toBe(true);
  });

  it('Sell More is one $99 fee for the organisation', () => {
    const p = previewMonthlyFee(base({ orgModules: { MFC: true, SELL_MORE: true }, sites: sites(2) }), AS_OF);
    expect(p.sellMore).toEqual({ enabled: true, monthlyFeeMinor: 9900 });
    expect(p.totalMinor).toBe(2 * 6900 + 9900);
  });

  it('site price beats org price; the latest effective row at asOf wins; future rows are ignored', () => {
    const p = previewMonthlyFee(
      base({
        sites: sites(2),
        prices: [
          orgPrice(ModulePriceKey.MFC_CONNECT, 9000, '2026-01-01T00:00:00Z'),
          orgPrice(ModulePriceKey.MFC_CONNECT, 9500, '2026-06-01T00:00:00Z'),
          orgPrice(ModulePriceKey.MFC_CONNECT, 1, '2027-01-01T00:00:00Z'),
          { priceKey: ModulePriceKey.MFC_CONNECT, siteId: 2, amountMinor: 8000, effectiveFrom: new Date('2026-02-01T00:00:00Z') },
        ],
      }),
      AS_OF,
    );
    expect(p.sites.map((s) => s.monthlyFeeMinor)).toEqual([9500, 8000]);
  });

  it('monthly fees start on the 1st of next month in the organisation timezone', () => {
    const p = previewMonthlyFee(base({ sites: sites(1) }), AS_OF);
    expect(p.monthlyFeeFrom).toBe('2027-01-01');
    // Melbourne is UTC+11 in January (AEDT).
    expect(p.monthlyFeeFromAt.toISOString()).toBe('2026-12-31T13:00:00.000Z');
  });

  it('uses the local month, not the UTC month', () => {
    // 30 Nov 14:00 UTC is already 1 Dec in Melbourne.
    expect(firstDayOfNextMonth(new Date('2026-11-30T14:00:00Z'), MEL).date).toBe('2027-01-01');
    expect(firstDayOfNextMonth(new Date('2026-11-30T12:00:00Z'), MEL).date).toBe('2026-12-01');
    // Perth has no DST: midnight 1 Dec AWST = 16:00 UTC 30 Nov.
    expect(firstDayOfNextMonth(new Date('2026-11-15T00:00:00Z'), 'Australia/Perth').at.toISOString()).toBe(
      '2026-11-30T16:00:00.000Z',
    );
    // Melbourne switches to AEST (UTC+10) in April: 1 May midnight = 14:00 UTC 30 Apr.
    expect(firstDayOfNextMonth(new Date('2026-04-10T00:00:00Z'), MEL).at.toISOString()).toBe('2026-04-30T14:00:00.000Z');
  });
});
