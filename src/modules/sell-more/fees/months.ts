import { instantForLocalTime, localDateAt } from '../../connections/connection.schedule';

/** Calendar months of a seller, "YYYY-MM", in its own time zone (R-SM-FEE-05). */
export const monthOf = (at: Date, timezone: string): string => localDateAt(timezone, at).toISOString().slice(0, 7);

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** 00:00 on the 1st. */
export const monthStart = (month: string, timezone: string): Date => instantForLocalTime(timezone, new Date(`${month}-01T00:00:00Z`), 0);

/** "December 2026" */
export const monthLabel = (month: string): string => new Intl.DateTimeFormat('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

export const isMonth = (v: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

/** R-SM-FEE-06: the first month with a monthly fee: the one after the approval, plus the free months. */
export const firstFeeMonth = (sellerApprovedAt: Date, timezone: string, freeMonths: number): string => addMonths(monthOf(sellerApprovedAt, timezone), 1 + freeMonths);

/** R-SM-FEE-05. */
export const topUp = (monthlyFeeMinor: number, commissionMinor: number): number => Math.max(0, monthlyFeeMinor - commissionMinor);

/** R-SM-FEE-08: 1, 3 and 7 days after the first failure, then none. "Pay now" in between doesn't use up a try. */
const RETRY_DAYS = [1, 3, 7];
export function nextTry(firstFailure: Date, now: Date): Date | null {
  const at = RETRY_DAYS.map((d) => firstFailure.getTime() + d * 86_400_000).find((ms) => ms > now.getTime());
  return at === undefined ? null : new Date(at);
}

export const taxOn = (amountMinor: number, rateBps: number): number => Math.round((amountMinor * rateBps) / 10_000);
