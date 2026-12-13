/**
 * Consumer purchase terms the app shows at C07 ("I agree to the purchase, collection and cancellation terms",
 * R-ORD-02). Snapshotted on every order; bump it when the consumer terms change.
 */
export const SAVERS_CONSUMER_TERMS_VERSION = 'savers-consumer-2026-12';

/** Most lines in one checkout (R-ORD-01; the Phase 1 app sends one). */
export const CHECKOUT_MAX_LINES = 10;
/** Most units of one listing in one checkout line. */
export const CHECKOUT_MAX_QUANTITY = 99;
/** A colliding order reference (R-ORD-11) is retried this many times. */
export const ORDER_REFERENCE_ATTEMPTS = 5;
