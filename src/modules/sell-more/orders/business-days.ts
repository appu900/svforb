import { instantForLocalTime, isoWeekdayOf, localDateAt } from '../../connections/connection.schedule';

const DAY_MS = 86_400_000;
const key = (d: Date) => d.toISOString().slice(0, 10);

/** Monday to Friday, without the national holidays in the market settings (R-SM-ORD-11). */
export function isBusinessDay(localDate: Date, holidays: readonly string[]): boolean {
  return isoWeekdayOf(localDate) <= 5 && !holidays.includes(key(localDate));
}

/** The n-th business day after the delivery's local date. */
export function businessDayAfter(delivered: Date, n: number, holidays: readonly string[]): Date {
  let day = delivered;
  for (let left = n; left > 0; ) {
    day = new Date(day.getTime() + DAY_MS);
    if (isBusinessDay(day, holidays)) left--;
  }
  return day;
}

/** 00:00 after the n-th business day: Sat 12 Dec + 5 → business days 14 to 18 → the start of 19 Dec. */
export function autoConfirmAt(deliveredAt: Date, timezone: string, days: number, holidays: readonly string[]): Date {
  const last = businessDayAfter(localDateAt(timezone, deliveredAt), days, holidays);
  return instantForLocalTime(timezone, new Date(last.getTime() + DAY_MS), 0);
}

/** Which business day after delivery it is now (1, 2, …); null on weekends, holidays and the delivery day itself. */
export function businessDayNumber(deliveredAt: Date, now: Date, timezone: string, holidays: readonly string[]): number | null {
  const from = localDateAt(timezone, deliveredAt);
  const today = localDateAt(timezone, now);
  if (today <= from || !isBusinessDay(today, holidays)) return null;
  let n = 0;
  for (let d = new Date(from.getTime() + DAY_MS); d <= today; d = new Date(d.getTime() + DAY_MS)) if (isBusinessDay(d, holidays)) n++;
  return n;
}
