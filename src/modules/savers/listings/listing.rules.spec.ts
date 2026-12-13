import { FoodDateType, ProductKind, SaversListingStatus as S } from '@prisma/client';
import {
  collectionHoursWarnings,
  derivedStatus,
  remaining,
  saving,
  statusAtPublish,
  statusAtResume,
  tabOf,
  useByInstant,
  validateFoodDate,
  validatePrices,
  validateQuantity,
  validateWindow,
} from './listing.rules';

const MEL = 'Australia/Melbourne';
const PER = 'Australia/Perth';
const AU_RULES = { noTimeUseByMeans: '23:59' };
const NO_MIN = { minBagDiscountBps: null, minItemDiscountBps: null };
const at = (iso: string) => new Date(iso);
const code = (fn: () => void): string | null => {
  try {
    fn();
    return null;
  } catch (e) {
    return ((e as { getResponse?: () => { code?: string } }).getResponse?.().code ?? 'THROWN') as string;
  }
};

describe('listing rules', () => {
  describe('R-LST-01 / R-LST-06 prices', () => {
    it.each([
      ['item 900 → 450', ProductKind.ITEM, 900, 450, NO_MIN, null],
      ['saver equal to reference', ProductKind.ITEM, 900, 900, NO_MIN, 'SAVERS_INVALID_PRICE'],
      ['saver above reference', ProductKind.BAG, 900, 901, NO_MIN, 'SAVERS_INVALID_PRICE'],
      ['saver zero', ProductKind.ITEM, 900, 0, NO_MIN, 'SAVERS_INVALID_PRICE'],
      ['fractional cents', ProductKind.ITEM, 900, 450.5, NO_MIN, 'SAVERS_INVALID_PRICE'],
      ['bag min 50%: exactly 50%', ProductKind.BAG, 2400, 1200, { minBagDiscountBps: 5000, minItemDiscountBps: null }, null],
      ['bag min 50%: 49.96%', ProductKind.BAG, 2400, 1201, { minBagDiscountBps: 5000, minItemDiscountBps: null }, 'SAVERS_DISCOUNT_TOO_LOW'],
      ['bag min does not apply to items', ProductKind.ITEM, 2400, 2000, { minBagDiscountBps: 5000, minItemDiscountBps: null }, null],
      ['item min 30%', ProductKind.ITEM, 1000, 800, { minBagDiscountBps: null, minItemDiscountBps: 3000 }, 'SAVERS_DISCOUNT_TOO_LOW'],
    ])('%s', (_label, kind, ref, saver, settings, expected) => {
      expect(code(() => validatePrices({ kind, referencePriceMinor: ref, saverPriceMinor: saver }, settings))).toBe(expected);
    });

    it('saving and percent (SPEC §5.3 examples)', () => {
      expect(saving(2400, 800)).toEqual({ savingMinor: 1600, savingPct: 67 });
      expect(saving(1200, 600)).toEqual({ savingMinor: 600, savingPct: 50 });
    });
  });

  describe('R-LST-02 quantity', () => {
    it.each([
      [1, null],
      [999, null],
      [0, 'SAVERS_INVALID_QUANTITY'],
      [1000, 'SAVERS_INVALID_QUANTITY'],
      [2.5, 'SAVERS_INVALID_QUANTITY'],
    ])('%p', (q, expected) => expect(code(() => validateQuantity(q))).toBe(expected));
  });

  describe('R-LST-03 window', () => {
    it.each([
      ['2 h window', '2026-11-30T01:00:00Z', '2026-11-30T01:00:00Z', '2026-11-30T03:00:00Z', null],
      ['end before start', '2026-11-30T01:00:00Z', '2026-11-30T03:00:00Z', '2026-11-30T01:00:00Z', 'SAVERS_INVALID_WINDOW'],
      ['end equals start', '2026-11-30T01:00:00Z', '2026-11-30T03:00:00Z', '2026-11-30T03:00:00Z', 'SAVERS_INVALID_WINDOW'],
      ['starts before available', '2026-11-30T02:00:00Z', '2026-11-30T01:00:00Z', '2026-11-30T03:00:00Z', 'SAVERS_INVALID_WINDOW'],
      ['exactly 24 h', '2026-11-30T01:00:00Z', '2026-11-30T01:00:00Z', '2026-12-01T01:00:00Z', null],
      ['over 24 h', '2026-11-30T01:00:00Z', '2026-11-30T01:00:00Z', '2026-12-01T01:01:00Z', 'SAVERS_INVALID_WINDOW'],
    ])('%s', (_l, from, start, end, expected) => {
      expect(code(() => validateWindow({ availableFrom: at(from), collectionStart: at(start), collectionEnd: at(end) }))).toBe(expected);
    });
  });

  describe('R-LST-04 use-by instant', () => {
    it.each([
      // AEDT (+11) in summer, AEST (+10) in winter
      ['no time = 23:59 local, summer', '2026-12-01', null, MEL, '2026-12-01T12:59:00.000Z'],
      ['no time = 23:59 local, winter', '2026-07-01', null, MEL, '2026-07-01T13:59:00.000Z'],
      ['with time', '2026-12-01', '14:00', MEL, '2026-12-01T03:00:00.000Z'],
      // DST starts Sun 4 Oct 2026 02:00 → 03:00 AEDT; ends Sun 5 Apr 2026 03:00 → 02:00 AEST
      ['DST start day, 23:59', '2026-10-04', null, MEL, '2026-10-04T12:59:00.000Z'],
      ['DST start day, 01:30 (before the change)', '2026-10-04', '01:30', MEL, '2026-10-03T15:30:00.000Z'],
      ['DST start day, 04:00 (after the change)', '2026-10-04', '04:00', MEL, '2026-10-03T17:00:00.000Z'],
      ['DST end day, 23:59', '2026-04-05', null, MEL, '2026-04-05T13:59:00.000Z'],
      ['DST end day, 01:00 (still AEDT)', '2026-04-05', '01:00', MEL, '2026-04-04T14:00:00.000Z'],
      ['no DST in Perth', '2026-12-01', null, PER, '2026-12-01T15:59:00.000Z'],
    ])('%s', (_l, date, time, tz, expected) => {
      expect(useByInstant(date, time, tz, AU_RULES).toISOString()).toBe(expected);
    });

    it.each([
      ['window ends at 23:59 local on the use-by date', '2026-12-01T12:59:00Z', FoodDateType.USE_BY, '2026-12-01', null, null],
      ['window ends one minute after', '2026-12-01T13:00:00Z', FoodDateType.USE_BY, '2026-12-01', null, 'SAVERS_WINDOW_AFTER_USE_BY'],
      ['use-by 14:00, window to 14:00', '2026-12-01T03:00:00Z', FoodDateType.USE_BY, '2026-12-01', '14:00', null],
      ['use-by 14:00, window to 14:30', '2026-12-01T03:30:00Z', FoodDateType.USE_BY, '2026-12-01', '14:00', 'SAVERS_WINDOW_AFTER_USE_BY'],
      ['best-before in the past is allowed (AU, disclosed)', '2026-12-05T03:00:00Z', FoodDateType.BEST_BEFORE, '2026-12-01', null, null],
      ['best-before with a time', '2026-12-01T03:00:00Z', FoodDateType.BEST_BEFORE, '2026-12-01', '10:00', 'SAVERS_INVALID_WINDOW'],
      ['use-by without a date', '2026-12-01T03:00:00Z', FoodDateType.USE_BY, null, null, 'SAVERS_INVALID_WINDOW'],
      ['not applicable with a date', '2026-12-01T03:00:00Z', FoodDateType.NOT_APPLICABLE, '2026-12-01', null, 'SAVERS_INVALID_WINDOW'],
      ['not applicable', '2026-12-01T03:00:00Z', FoodDateType.NOT_APPLICABLE, null, null, null],
    ])('%s', (_l, end, type, date, time, expected) => {
      expect(
        code(() => validateFoodDate({ foodDateType: type, foodDate: date, foodDateTime: time }, { collectionEnd: at(end) }, MEL, AU_RULES)),
      ).toBe(expected);
    });
  });

  describe('collection hours warning', () => {
    const hours = { collectionDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'], collectionStartTime: '15:00', collectionEndTime: '17:00' };
    it.each([
      // Mon 30 Nov 2026, AEDT
      ['inside, Monday 15:00–17:00', '2026-11-30T04:00:00Z', '2026-11-30T06:00:00Z', hours, []],
      ['too late', '2026-11-30T05:00:00Z', '2026-11-30T07:00:00Z', hours, ['OUTSIDE_COLLECTION_HOURS']],
      ['Saturday', '2026-12-05T04:00:00Z', '2026-12-05T06:00:00Z', hours, ['OUTSIDE_COLLECTION_HOURS']],
      ['no hours set', '2026-12-05T04:00:00Z', '2026-12-05T06:00:00Z', { collectionDays: [], collectionStartTime: null, collectionEndTime: null }, []],
    ])('%s', (_l, start, end, h, expected) => {
      expect(collectionHoursWarnings({ collectionStart: at(start), collectionEnd: at(end) }, h, MEL)).toEqual(expected);
    });
  });

  describe('status and tabs', () => {
    const q = (sold: number, reserved: number, withdrawn: number, total = 10) => ({
      quantityTotal: total,
      quantitySold: sold,
      quantityReserved: reserved,
      quantityWithdrawn: withdrawn,
    });

    it('remaining = total − sold − reserved − withdrawn', () => {
      expect(remaining(q(3, 2, 1))).toBe(4);
      expect(remaining(q(10, 0, 0))).toBe(0);
    });

    it.each([
      [S.LIVE, q(0, 0, 0), S.LIVE],
      [S.LIVE, q(3, 0, 0), 'PARTIALLY_SOLD'],
      [S.LIVE, q(3, 7, 0), S.LIVE], // nothing left to buy right now
      [S.PAUSED, q(3, 0, 0), S.PAUSED],
      [S.SOLD_OUT, q(10, 0, 0), S.SOLD_OUT],
    ])('derived status of %s %j', (status, quantities, expected) => {
      expect(derivedStatus({ status, ...quantities })).toBe(expected);
    });

    it.each([
      [S.DRAFT, 'DRAFT'],
      [S.LIVE, 'ACTIVE'],
      [S.SCHEDULED, 'SCHEDULED'],
      [S.PAUSED, 'PAUSED'],
      [S.SOLD_OUT, 'SOLD_OUT'],
      [S.ENDED, 'ENDED'],
      [S.WITHDRAWN, 'ENDED'],
      [S.REMOVED, 'ENDED'],
    ])('B09 tab of %s is %s', (status, tab) => expect(tabOf(status)).toBe(tab));

    it('publish: LIVE now or SCHEDULED; resume picks SCHEDULED / SOLD_OUT / LIVE', () => {
      const now = at('2026-11-30T01:00:00Z');
      expect(statusAtPublish(at('2026-11-30T01:00:00Z'), now)).toBe(S.LIVE);
      expect(statusAtPublish(at('2026-11-30T01:00:01Z'), now)).toBe(S.SCHEDULED);
      expect(statusAtResume({ ...q(0, 0, 0), availableFrom: at('2026-11-30T02:00:00Z') }, now)).toBe(S.SCHEDULED);
      expect(statusAtResume({ ...q(10, 0, 0), availableFrom: now }, now)).toBe(S.SOLD_OUT);
      expect(statusAtResume({ ...q(4, 0, 0), availableFrom: now }, now)).toBe(S.LIVE);
    });
  });
});
