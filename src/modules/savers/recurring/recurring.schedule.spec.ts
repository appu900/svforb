import { declarationValid, isoToWeekdays, nextOccurrence, occurrenceTimes, RecurringSchedule, weekdaysToIso } from './recurring.schedule';

const MEL = 'Australia/Melbourne';
const rule = (over: Partial<RecurringSchedule> = {}): RecurringSchedule => ({
  timezone: MEL,
  daysOfWeek: [6, 7],
  windowStartLocal: '16:00',
  windowEndLocal: '18:00',
  availableFromLocal: null,
  foodDateOffsetDays: 0,
  ...over,
});
const day = (d: string) => new Date(`${d}T00:00:00Z`);

describe('recurring schedule (S14a, site timezone, DST)', () => {
  it('weekday names ↔ ISO numbers', () => {
    expect(weekdaysToIso(['SUN', 'MON', 'MON', 'FRI'])).toEqual([1, 5, 7]);
    expect(isoToWeekdays([7, 1, 3])).toEqual(['MON', 'WED', 'SUN']);
  });

  it('April 2027: 16:00 local stays 16:00 when daylight saving ends (AEDT +11 → AEST +10)', () => {
    const sat = occurrenceTimes(rule(), day('2027-04-03'));
    const sun = occurrenceTimes(rule(), day('2027-04-04'));
    expect(sat.collectionStart.toISOString()).toBe('2027-04-03T05:00:00.000Z');
    expect(sun.collectionStart.toISOString()).toBe('2027-04-04T06:00:00.000Z');
    expect(sun.collectionEnd.toISOString()).toBe('2027-04-04T08:00:00.000Z');
    // Generated exactly 24 h before the window (Saturday 17:00 local, after the Saturday window started).
    expect(sun.generateAt.toISOString()).toBe('2027-04-03T06:00:00.000Z');
  });

  it('October 2026: 16:00 local stays 16:00 when daylight saving starts (AEST +10 → AEDT +11)', () => {
    expect(occurrenceTimes(rule(), day('2026-10-03')).collectionStart.toISOString()).toBe('2026-10-03T06:00:00.000Z');
    expect(occurrenceTimes(rule(), day('2026-10-04')).collectionStart.toISOString()).toBe('2026-10-04T05:00:00.000Z');
  });

  it('a window ending at or before its start ends the next day; food date = day + offset; availableFrom local', () => {
    const t = occurrenceTimes(rule({ windowStartLocal: '23:00', windowEndLocal: '01:00', availableFromLocal: '10:00', foodDateOffsetDays: 2 }), day('2027-04-03'));
    expect(t.collectionStart.toISOString()).toBe('2027-04-03T12:00:00.000Z'); // 23:00 AEDT
    expect(t.collectionEnd.toISOString()).toBe('2027-04-03T14:00:00.000Z'); // 01:00 AEDT Sunday (DST ends at 03:00)
    expect(t.availableFrom?.toISOString()).toBe('2027-04-02T23:00:00.000Z');
    expect(t.foodDate).toBe('2027-04-05');
  });

  it('next occurrence: first rule weekday whose window starts after "now", after the dates already generated', () => {
    // Friday 2027-04-02 17:00 AEDT (06:00Z): the next weekend window is Saturday.
    const fri = new Date('2027-04-02T06:00:00Z');
    expect(nextOccurrence(rule(), fri)?.occurrenceDate.toISOString().slice(0, 10)).toBe('2027-04-03');
    // Saturday 16:30 local: Saturday's window has started, so Sunday.
    expect(nextOccurrence(rule(), new Date('2027-04-03T05:30:00Z'))?.occurrenceDate.toISOString().slice(0, 10)).toBe('2027-04-04');
    // Saturday already generated → Sunday, even before Saturday's window.
    expect(nextOccurrence(rule(), fri, day('2027-04-03'))?.occurrenceDate.toISOString().slice(0, 10)).toBe('2027-04-04');
    // Sunday generated → next Saturday.
    expect(nextOccurrence(rule(), fri, day('2027-04-04'))?.occurrenceDate.toISOString().slice(0, 10)).toBe('2027-04-10');
    expect(nextOccurrence(rule({ daysOfWeek: [] }), fri)).toBeNull();
  });

  it('a declaration lets the rule auto-publish for 7 days', () => {
    const renewed = new Date('2027-04-01T00:00:00Z');
    expect(declarationValid(renewed, new Date('2027-04-07T23:59:59Z'))).toBe(true);
    expect(declarationValid(renewed, new Date('2027-04-08T00:00:00Z'))).toBe(false);
    expect(declarationValid(null, renewed)).toBe(false);
  });
});
