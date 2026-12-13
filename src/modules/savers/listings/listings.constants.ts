export const SAVERS_LISTINGS_QUEUE = 'savers-listings';

export const SAVERS_LISTING_JOBS = {
  GO_LIVE: 'listing.go_live',
  END: 'listing.end',
  EXPIRING_NOTICE: 'listing.expiring_notice',
  SWEEP: 'listing.sweep',
  /** S11 (R-CON-02): DONATED outcomes for collected claims the claims hook did not see (driver pickups, heal) */
  DONATION_OUTCOME_SWEEP: 'listing.donation_outcome_sweep',
  /** S14a: generate recurring listings 24 h ahead, settle them, skip the unconfirmed */
  RECURRING_SWEEP: 'listing.recurring_sweep',
  /** PB1: one product CSV import (ProductImportJob id); restarted by the listing sweep if lost */
  PRODUCT_IMPORT: 'savers-product-import',
} as const;

/** S14a: how often the recurring generator runs */
export const RECURRING_SWEEP_EVERY_MS = 5 * 60 * 1000;

/** R-LST-21 */
export const EXPIRING_NOTICE_BEFORE_MS = 30 * 60 * 1000;
/** R-LST-20 */
export const LISTING_SWEEP_EVERY_MS = 5 * 60 * 1000;
/** S11: the donation outcome repair sweep */
export const DONATION_OUTCOME_SWEEP_EVERY_MS = 60 * 60 * 1000;
/** Rows handled per sweep run and transition; the next run picks up the rest. */
export const LISTING_SWEEP_BATCH = 200;

export const SAVERS_LISTING_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential' as const, delay: 5_000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

/** StockAllocation / StockMovement source for a listing. */
export const LISTING_STOCK_SOURCE = 'SAVERS_LISTING';
