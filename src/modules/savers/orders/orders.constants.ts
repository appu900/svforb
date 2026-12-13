export const SAVERS_ORDERS_QUEUE = 'savers-orders';

export const SAVERS_ORDER_JOBS = {
  /** One delayed job per order at `reservationExpiresAt` (R-INV-05). */
  EXPIRE: 'order.expire_reservation',
  /** Repeatable safety net for missed expiry jobs. */
  SWEEP: 'order.expiry_sweep',
} as const;

export const ORDER_EXPIRY_SWEEP_EVERY_MS = 60 * 1000;
export const ORDER_EXPIRY_SWEEP_BATCH = 100;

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
} as const;

/** Collection code attempts per order before giving up (a clash among a site's ACTIVE codes is ~1 in 10⁶ per code). */
export const COLLECTION_CODE_ATTEMPTS = 10;
