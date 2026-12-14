/** BullMQ queue for provider webhooks (ack fast, process here). */
export const PAYMENTS_QUEUE = 'payments';

export const PAYMENTS_JOBS = {
  STRIPE_EVENT: 'payments.stripe_event',
} as const;

/** SetupIntent metadata.purpose for the saved business payment method (matched by the platform webhook). */
export const SAVERS_BUSINESS_PM_PURPOSE = 'savers_business_payment_method';

/** Job retries with backoff; a job id per (source, event) so a re-enqueue never runs twice. */
export const PAYMENTS_JOB_OPTIONS = {
  attempts: 8,
  backoff: { type: 'exponential' as const, delay: 5_000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};
