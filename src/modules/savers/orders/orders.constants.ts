export const SAVERS_ORDERS_QUEUE = 'savers-orders';

export const SAVERS_ORDER_JOBS = {
  /** One delayed job per order at `reservationExpiresAt` (R-INV-05). */
  EXPIRE: 'order.expire_reservation',
  /** Repeatable safety net for missed expiry jobs. */
  SWEEP: 'order.expiry_sweep',
  /** S8b: one delayed job per order at its deadline + no-show grace (R-ORD-30); re-added when late is allowed. */
  NO_SHOW: 'order.no_show',
  /** S8b: repeatable safety net for missed no-show jobs. */
  NO_SHOW_SWEEP: 'order.no_show_sweep',
  /** S8c: one delayed job per site and window start, 15 min before (SPEC §9 SAVERS_WINDOW_STARTING). */
  WINDOW_STARTING: 'order.window_starting',
  /** S10a: repeatable gift sweep: invite expiry + unclaimed-gift reminders (R-GFT-04/06). */
  GIFT_SWEEP: 'order.gift_sweep',
} as const;

/** SAVERS_WINDOW_STARTING lead time (SPEC §9 "15 min before"). */
export const WINDOW_STARTING_LEAD_MS = 15 * 60 * 1000;

export const ORDER_EXPIRY_SWEEP_EVERY_MS = 60 * 1000;
export const ORDER_EXPIRY_SWEEP_BATCH = 100;
export const NO_SHOW_SWEEP_EVERY_MS = 5 * 60 * 1000;
export const NO_SHOW_SWEEP_BATCH = 100;
/** S10a gift sweep: every minute, so reminders are at most a minute late. */
export const GIFT_SWEEP_EVERY_MS = 60 * 1000;
export const GIFT_SWEEP_BATCH = 100;
/** R-GFT-06: unclaimed-gift reminder this long before the window opens. */
export const GIFT_REMINDER_BEFORE_MS = 60 * 60 * 1000;

export const SAVERS_ORDER_JOB_OPTIONS = {
  attempts: 8,
  backoff: { type: 'exponential' as const, delay: 5_000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

/** OrderEvent.type values (free text in the table; kept here so every writer uses the same words). */
export const ORDER_EVENT = {
  CREATED: 'CREATED',
  PAID: 'PAID',
  CONFIRMED: 'CONFIRMED',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  RESERVATION_EXPIRED: 'RESERVATION_EXPIRED',
  LATE_PAYMENT_CONFIRMED: 'LATE_PAYMENT_CONFIRMED',
  REFUNDED_STOCK_GONE: 'REFUNDED_STOCK_GONE',
  NO_SHOW: 'NO_SHOW',
  CANCELLED: 'CANCELLED',
  REFUND_REQUESTED: 'REFUND_REQUESTED',
  REFUNDED: 'REFUNDED',
  REFUND_FAILED: 'REFUND_FAILED',
  /** S10a invites (R-GFT-01..08) */
  INVITE_CREATED: 'INVITE_CREATED',
  INVITE_REVOKED: 'INVITE_REVOKED',
  INVITE_ACCEPTED: 'INVITE_ACCEPTED',
  INVITE_DECLINED: 'INVITE_DECLINED',
  INVITE_EXPIRED: 'INVITE_EXPIRED',
  /** Marks the one R-GFT-06 reminder per order */
  GIFT_REMINDER_SENT: 'GIFT_REMINDER_SENT',
} as const;

/** Collection code attempts per order before giving up (a clash among a site's ACTIVE codes is ~1 in 10⁶ per code). */
export const COLLECTION_CODE_ATTEMPTS = 10;
