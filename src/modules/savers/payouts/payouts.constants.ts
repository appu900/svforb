export const SAVERS_PAYOUTS_QUEUE = 'savers-payouts';

export const SAVERS_PAYOUT_JOBS = {
  /** One job per order that became due (collected or no-show, R-PAY-01). */
  PAYOUT: 'payout.transfer',
  /** Repeatable safety net: due payouts never enqueued, or held while the payout account was not ready. */
  SWEEP: 'payout.sweep',
} as const;

/** ≈ 1, 2, 4 … 64 min: a transient provider error retries with the same idempotency key (R-PAY-01). */
export const SAVERS_PAYOUT_JOB_OPTIONS = {
  attempts: 8,
  backoff: { type: 'exponential' as const, delay: 60_000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

export const PAYOUT_SWEEP_EVERY_MS = 5 * 60 * 1000;
export const PAYOUT_SWEEP_BATCH = 100;

/** Payout.failureCode while the business's payout account cannot receive transfers (held, retried later). */
export const ACCOUNT_NOT_READY = 'ACCOUNT_NOT_READY';

export const payoutIdempotencyKey = (orderId: number): string => `payout:${orderId}`;

/** LedgerEntry.type (R-PAY-08). Amounts are positive; the type gives the direction. S9 adds refunds and reversals. */
export const LEDGER_TYPE = {
  /** Consumer charge (gross), providerRef = charge id */
  CHARGE: 'CHARGE',
  /** Provider processing fee, providerRef = balance transaction id */
  FEE: 'FEE',
  /** Saveful's share of net (commission), before the donation */
  COMMISSION: 'COMMISSION',
  /** Donation from Saveful's share */
  DONATION: 'DONATION',
  /** Business share transferred to the connected account, providerRef = transfer id */
  TRANSFER: 'TRANSFER',
} as const;
