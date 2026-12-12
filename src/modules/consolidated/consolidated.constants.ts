/** Thresholds and windows for Consolidated Collections. See SPEC §11. */

/** How far ahead the sweep materialises collections from a schedule (A4). */
export const CONSOLIDATED_HORIZON_DAYS = 14;
export const CONSOLIDATED_SWEEP_EVERY_MS = 5 * 60_000;

export const CLOSING_REMINDER_MINUTES = 60;
export const PICKUP_REMINDER_MINUTES = 30;
export const ITEM_CHECK_REMINDER_HOURS = 24;

// ─── Preferred charities (docs/preferred-charities/SPEC.md X2, X7) ──────────

/** BR3: a host may ask at most this many charities per collection. */
export const MAX_PREFERRED_CHARITIES = 3;
/** X7: remind a charity that has not replied this long after the invitation. */
export const PREFERRED_REMINDER_HOURS = 24;
/** X7: the form warns when saving this close to the list-by time (the client shows it). */
export const PREFERRED_LATE_SAVE_MINUTES = 60;
/** X2: the accepted charity's second claim reminder, before pickup starts. */
export const PREFERRED_CLAIM_REMINDER_MINUTES = 30;

/** A drop beyond this needs charity acknowledgement (R11). Per-org in Phase 2. */
export const MATERIAL_QTY_DROP_PCT = 20;
export const MATERIAL_CATEGORY_DROP_PCT = 20;

export const MAX_MASTER_PHOTOS = 5;

/**
 * Declaration text is stored with every signature, so wording can change later
 * without rewriting what someone actually agreed to (R13, SPEC §6).
 */
export const DECLARATIONS = {
  SITE: {
    version: 'v1',
    text:
      'I confirm that the food and quantities recorded are accurate to the best of my knowledge, ' +
      'that the food is suitable for its intended redistribution, and that it has been handled and ' +
      'stored in accordance with applicable food safety requirements.',
  },
  MANAGER: {
    version: 'v1',
    text:
      'I confirm that the consolidated listing accurately reflects the food recorded and verified ' +
      'for this collection, and that the participating organisation remains responsible for ' +
      'applicable food safety and handling requirements.',
  },
  CHARITY: {
    // v2: the charity now confirms the whole collection (no per-item amounts to record).
    version: 'v2',
    text:
      'I confirm we have collected this food, and accept responsibility for its safe handling, ' +
      'transport and use from now on, in accordance with applicable requirements.',
  },
} as const;

/** Where a charity's collection problem reports are emailed. */
export const COLLECTION_PROBLEM_EMAIL = 'info@saveful.com';

/** Most photos a charity can attach to a problem report. */
export const MAX_PROBLEM_PHOTOS = 3;

/**
 * A site has put food into the collection (whatever happened to it after).
 * Withdrawn, late-rejected, cancelled and "nothing this time" rows are not food given.
 */
export const CONTRIBUTED_STATUSES = [
  'SUBMITTED',
  'LATE_PENDING_APPROVAL',
  'HANDED_OVER',
  'RECEIVED',
  'NOT_RECEIVED',
  'EXCLUDED',
  'COMPLETED',
] as const;

/** `1 site`, `3 sites`: audit lines read as plain English, never `site(s)`. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** A calendar date (stored at UTC midnight) as `4 Dec`. */
export function shortDate(date: Date): string {
  return new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(date);
}

/** Controllers and the sweep are inert when this is off. */
export function consolidatedEnabled(): boolean {
  // On by default. Set CONSOLIDATED_ENABLED=false (and restart) as an
  // emergency off switch: endpoints return 404 and the sweep stops; no data is lost.
  return process.env.CONSOLIDATED_ENABLED !== 'false';
}

/**
 * Once food has left the collection point (or the collection is over), a site's
 * food can no longer change: the charity has it, or impact is already counted.
 */
export const CLOSED_FOR_CHANGES = [
  'AWAITING_ITEM_CHECK',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED',
] as const;

export function isClosedForChanges(status: string): boolean {
  return (CLOSED_FOR_CHANGES as readonly string[]).includes(status);
}
