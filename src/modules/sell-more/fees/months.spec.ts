import { addMonths, firstFeeMonth, isMonth, monthOf, monthStart, nextTry, topUp } from './months';

const tz = 'Australia/Melbourne';

describe('fee months', () => {
  it('uses the seller’s calendar, across years and daylight saving', () => {
    expect(monthOf(new Date('2026-12-31T12:59:59Z'), tz)).toBe('2026-12');
    expect(monthOf(new Date('2026-12-31T13:00:00Z'), tz)).toBe('2027-01');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(monthStart('2027-01', tz)).toEqual(new Date('2026-12-31T13:00:00Z'));
    expect(monthStart('2026-07', tz)).toEqual(new Date('2026-06-30T14:00:00Z'));
  });

  it('starts on the 1st after approval, plus free months', () => {
    expect(firstFeeMonth(new Date('2026-12-13T03:00:00Z'), tz, 0)).toBe('2027-01');
    expect(firstFeeMonth(new Date('2026-12-13T03:00:00Z'), tz, 2)).toBe('2027-03');
  });

  it.each([
    [6_000, 3_900],
    [0, 9_900],
    [24_000, 0],
    [9_900, 0],
  ])('commission %i → top-up %i', (commission, expected) => expect(topUp(9_900, commission)).toBe(expected));

  it('tries again 1, 3 and 7 days after the first failure', () => {
    const first = new Date('2027-01-01T00:00:00Z');
    const after = (days: number) => nextTry(first, new Date(first.getTime() + days * 86_400_000))?.toISOString().slice(0, 10) ?? null;
    expect([0, 0.5, 1, 2, 3.01, 7].map(after)).toEqual(['2027-01-02', '2027-01-02', '2027-01-04', '2027-01-04', '2027-01-08', null]);
  });

  it('checks what is typed in the address bar', () => {
    expect(['2026-12', '2026-13', '2026-1', '', '2026-12-01'].map(isMonth)).toEqual([true, false, false, false, false]);
  });
});
