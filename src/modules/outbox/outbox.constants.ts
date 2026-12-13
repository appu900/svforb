/** BullMQ queue for the outbox dispatcher (prefix from BullModule.forRoot). */
export const OUTBOX_QUEUE = 'savers-outbox';
export const OUTBOX_JOBS = { DISPATCH: 'outbox.dispatch' } as const;
export const OUTBOX_JOB_OPTIONS = { removeOnComplete: true, removeOnFail: 100 } as const;

/** ARCHITECTURE §4: tick every 5 s, plus a nudge shortly after each insert. */
export const OUTBOX_TICK_EVERY_MS = 5_000;
/** Long enough for the inserting transaction to have committed; the 5 s tick covers a slower one. */
export const OUTBOX_NUDGE_DELAY_MS = 300;
/** CONTRACT §F batch size. */
export const OUTBOX_BATCH_SIZE = 50;
/** A run stops after this many batches; the next tick carries on. */
export const OUTBOX_MAX_BATCHES_PER_RUN = 20;
/** 12 attempts, then DEAD + alert. */
export const OUTBOX_MAX_ATTEMPTS = 12;
export const OUTBOX_BACKOFF_FIRST_MS = 60_000;
export const OUTBOX_BACKOFF_MAX_MS = 6 * 60 * 60_000;
export const OUTBOX_HTTP_TIMEOUT_MS = 15_000;
/**
 * A claimed batch is hidden from other workers for this long. If the process dies mid-batch the rows are still
 * PENDING/FAILED and are claimed again once the lease runs out, so nothing is lost (sv1 dedupes by eventId).
 * Longer than the HTTP timeout, so a slow but live delivery is never sent twice.
 */
export const OUTBOX_CLAIM_LEASE_MS = 120_000;
export const OUTBOX_LAST_ERROR_MAX = 500;

/**
 * Wait before retry number `attempts + 1`, after `attempts` failures: 1 m, 2 m, 4 m … capped at 6 h
 * (ARCHITECTURE §4 "1 m → 6 h").
 */
export function outboxRetryDelayMs(attempts: number): number {
  const n = Math.max(1, attempts);
  return Math.min(OUTBOX_BACKOFF_FIRST_MS * 2 ** (n - 1), OUTBOX_BACKOFF_MAX_MS);
}
