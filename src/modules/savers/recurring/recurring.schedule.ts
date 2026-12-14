import { instantForLocalTime, isoWeekdayOf, localDateAt, parseLocalTime } from '../../connections/connection.schedule';

/** CONTRACT B.3 recurring `daysOfWeek` values, in ISO order (index + 1 = ISO weekday). */
export const RECURRING_WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
export type RecurringWeekday = (typeof RECURRING_WEEKDAYS)[number];

/** SPEC §5.8: listings are generated 24 h before their collection window starts. */
export const GENERATE_AHEAD_MS = 24 * 60 * 60 * 1000;
/** SPEC §5.8 / brief §8.2: the rule's stored declaration lets it auto-publish for 7 days. */
export const DECLARATION_VALID_MS = 7 * 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

export const weekdaysToIso = (days: readonly string[]): number[] =>
  [...new Set(days.map((d) => RECURRING_WEEKDAYS.indexOf(d as RecurringWeekday) + 1))].filter((n) => n > 0).sort((a, b) => a - b);

export const isoToWeekdays = (days: readonly number[]): RecurringWeekday[] =>
  [...days].sort((a, b) => a - b).map((n) => RECURRING_WEEKDAYS[n - 1]);

/** What a rule's schedule needs (all times site-local). */
export interface RecurringSchedule {
  timezone: string;
  /** ISO weekdays 1–7 */
  daysOfWeek: number[];
  windowStartLocal: string;
  windowEndLocal: string;
  availableFromLocal: string | null;
  foodDateOffsetDays: number;
}

export interface OccurrenceTimes {
  /** Site-local date the window starts, as UTC midnight (keys the unique index) */
  occurrenceDate: Date;
  collectionStart: Date;
  collectionEnd: Date;
  /** null = available as soon as published */
  availableFrom: Date | null;
  /** YYYY-MM-DD: occurrence date + offset */
  foodDate: string;
  generateAt: Date;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The instants of one occurrence. Wall-clock times are resolved in the site's timezone for that date, so a rule
 * "16:00–18:00" stays 16:00–18:00 local across daylight-saving changes. An end at or before the start ends the next
 * day (a late window 23:00–01:00).
 */
export function occurrenceTimes(s: RecurringSchedule, occurrenceDate: Date): OccurrenceTimes {
  const start = parseLocalTime(s.windowStartLocal);
  const end = parseLocalTime(s.windowEndLocal);
  const collectionStart = instantForLocalTime(s.timezone, occurrenceDate, start);
  const endDate = end <= start ? new Date(occurrenceDate.getTime() + DAY_MS) : occurrenceDate;
  const collectionEnd = instantForLocalTime(s.timezone, endDate, end);
  const availableFrom =
    s.availableFromLocal === null ? null : instantForLocalTime(s.timezone, occurrenceDate, parseLocalTime(s.availableFromLocal));
  return {
    occurrenceDate,
    collectionStart,
    collectionEnd,
    availableFrom,
    foodDate: ymd(new Date(occurrenceDate.getTime() + s.foodDateOffsetDays * DAY_MS)),
    generateAt: new Date(collectionStart.getTime() - GENERATE_AHEAD_MS),
  };
}

/**
 * The first occurrence whose window starts after `after`, on a rule weekday, on a local date later than
 * `notOnOrBefore` when given (dates already generated). Null when the rule has no weekdays.
 */
export function nextOccurrence(s: RecurringSchedule, after: Date, notOnOrBefore: Date | null = null): OccurrenceTimes | null {
  if (!s.daysOfWeek.length) return null;
  // Yesterday too: a window that started "yesterday" locally can still be ahead of `after` only if it is in the
  // future, which it is not, so starting from today's local date is enough; 8 days cover every weekday once.
  let date = localDateAt(s.timezone, after);
  if (notOnOrBefore && date.getTime() <= notOnOrBefore.getTime()) date = new Date(notOnOrBefore.getTime() + DAY_MS);
  for (let i = 0; i < 15; i++, date = new Date(date.getTime() + DAY_MS)) {
    if (!s.daysOfWeek.includes(isoWeekdayOf(date))) continue;
    const times = occurrenceTimes(s, date);
    if (times.collectionStart.getTime() > after.getTime()) return times;
  }
  return null;
}

/** The rule's declaration still lets it auto-publish at `now` (renewed less than 7 days ago). */
export function declarationValid(renewedAt: Date | null, now: Date): boolean {
  return renewedAt !== null && now.getTime() - renewedAt.getTime() < DECLARATION_VALID_MS;
}
