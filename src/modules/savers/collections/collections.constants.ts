/** OrderEvent.type values written by collection (S8). */
export const COLLECTION_EVENT = {
  REDEEMED: 'REDEEMED',
  RECEIPT_ACKNOWLEDGED: 'RECEIPT_ACKNOWLEDGED',
  LATE_ALLOWED: 'LATE_ALLOWED',
} as const;

/** FoodOutcome.sourceType for a collected order line. */
export const ORDER_LINE_SOURCE = 'SAVERS_ORDER_LINE';

/** R-ORD-11: staff see `#` + the last 4 characters of the reference. */
export function shortRef(reference: string): string {
  return `#${reference.slice(-4)}`;
}

/** B11 "Just collected": orders collected in the last 30 minutes. */
export const JUST_COLLECTED_MS = 30 * 60 * 1000;

/** R-COL-03: 5 failed code attempts per site per 10 minutes → 15-minute lock. */
export const CODE_ATTEMPTS_MAX = 5;
export const CODE_ATTEMPTS_WINDOW_S = 10 * 60;
export const CODE_LOCK_S = 15 * 60;

/** R-ORD-31 */
export const ALLOW_LATE_MINUTES = [15, 30, 60] as const;
