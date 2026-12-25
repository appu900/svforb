import { HttpException, HttpStatus } from '@nestjs/common';

/** Machine-readable Savers error codes (CONTRACT §I). Clients branch on `code`, never on `message`. */
export const SAVERS_ERROR = {
  MARKET_NOT_LIVE: 'SAVERS_MARKET_NOT_LIVE',
  MODULE_OFF: 'SAVERS_MODULE_OFF',
  VIEW_ONLY: 'SAVERS_VIEW_ONLY',
  FORBIDDEN_SITE: 'SAVERS_FORBIDDEN_SITE',
  REASON_REQUIRED: 'SAVERS_REASON_REQUIRED',
  INVALID_PRICE: 'SAVERS_INVALID_PRICE',
  INVALID_QUANTITY: 'SAVERS_INVALID_QUANTITY',
  INSUFFICIENT_STOCK: 'SAVERS_INSUFFICIENT_STOCK',
  TERMS_REQUIRED: 'SAVERS_TERMS_REQUIRED',
  PAYOUT_NOT_READY: 'SAVERS_PAYOUT_NOT_READY',
  NOT_ACTIVATED: 'SAVERS_NOT_ACTIVATED',
  DISCOUNT_TOO_LOW: 'SAVERS_DISCOUNT_TOO_LOW',
  INVALID_WINDOW: 'SAVERS_INVALID_WINDOW',
  WINDOW_AFTER_USE_BY: 'SAVERS_WINDOW_AFTER_USE_BY',
  DECLARATION_REQUIRED: 'SAVERS_DECLARATION_REQUIRED',
  QTY_BELOW_COMMITTED: 'SAVERS_QTY_BELOW_COMMITTED',
  VERSION_CONFLICT: 'SAVERS_VERSION_CONFLICT',
  LISTING_NOT_AVAILABLE: 'SAVERS_LISTING_NOT_AVAILABLE',
  INTERNAL_AUTH_INVALID: 'INTERNAL_AUTH_INVALID',
  PURCHASE_LIMIT: 'SAVERS_PURCHASE_LIMIT',
  PRICE_CHANGED: 'SAVERS_PRICE_CHANGED',
  INCOMPATIBLE_LINES: 'SAVERS_INCOMPATIBLE_LINES',
  DELIVERY_NOT_SUPPORTED: 'SAVERS_DELIVERY_NOT_SUPPORTED',
  PAYMENT_FAILED: 'SAVERS_PAYMENT_FAILED',
  IDEMPOTENCY_CONFLICT: 'SAVERS_IDEMPOTENCY_CONFLICT',
  RESERVATION_EXPIRED: 'SAVERS_RESERVATION_EXPIRED',
  NOT_IN_WINDOW: 'SAVERS_NOT_IN_WINDOW',
  ALREADY_COLLECTED: 'SAVERS_ALREADY_COLLECTED',
  ORDER_CANCELLED: 'SAVERS_ORDER_CANCELLED',
  ORDER_REFUNDED: 'SAVERS_ORDER_REFUNDED',
  NO_SHOW_FINAL: 'SAVERS_NO_SHOW_FINAL',
  NOT_AUTHORISED_COLLECTOR: 'SAVERS_NOT_AUTHORISED_COLLECTOR',
  CODE_INVALID: 'SAVERS_CODE_INVALID',
  CODE_WRONG_SITE: 'SAVERS_CODE_WRONG_SITE',
  CODE_LOCKED: 'SAVERS_CODE_LOCKED',
  RECEIPT_ACK_NOT_REQUIRED: 'SAVERS_RECEIPT_ACK_NOT_REQUIRED',
  CANCEL_TOO_LATE: 'SAVERS_CANCEL_TOO_LATE',
  REFUND_EXCEEDS_REMAINING: 'SAVERS_REFUND_EXCEEDS_REMAINING',
  INVITE_INVALID: 'SAVERS_INVITE_INVALID',
  INVITE_EXPIRED: 'SAVERS_INVITE_EXPIRED',
  INVITE_ALREADY_CLAIMED: 'SAVERS_INVITE_ALREADY_CLAIMED',
  RATING_NOT_ALLOWED: 'SAVERS_RATING_NOT_ALLOWED',
  REMAINING_NOT_ELIGIBLE: 'SAVERS_REMAINING_NOT_ELIGIBLE',
  /** SG1: donating food whose weight isn't known; ask for it (B16) */
  WEIGHT_REQUIRED: 'SAVERS_WEIGHT_REQUIRED',
  ISSUE_WINDOW_CLOSED: 'SAVERS_ISSUE_WINDOW_CLOSED',
  ISSUE_NOT_ACTIONABLE: 'SAVERS_ISSUE_NOT_ACTIONABLE',
  ENTERPRISE_ONLY: 'SAVERS_ENTERPRISE_ONLY',
  MULTI_SITE_ONLY: 'SAVERS_MULTI_SITE_ONLY',
  /** S16: the organisation cannot move to module billing yet (details.reason says why). */
  MODULE_BILLING_UNAVAILABLE: 'SAVERS_MODULE_BILLING_UNAVAILABLE',
  /** S16: already on module billing. */
  ALREADY_MODULE_BILLING: 'SAVERS_ALREADY_MODULE_BILLING',
} as const;

export type SaversErrorCode = (typeof SAVERS_ERROR)[keyof typeof SAVERS_ERROR];

/** CONTRACT §A error body: `{ statusCode, code, message, details? }`. */
export class SaversException extends HttpException {
  constructor(status: HttpStatus, code: SaversErrorCode, message: string, details?: Record<string, unknown>) {
    super({ statusCode: status, code, message, ...(details ? { details } : {}) }, status);
  }
}

export function marketNotLive(details?: Record<string, unknown>): SaversException {
  return new SaversException(
    HttpStatus.CONFLICT,
    SAVERS_ERROR.MARKET_NOT_LIVE,
    'Saveful Savers is not available in this market yet.',
    details,
  );
}

export function moduleOff(details?: Record<string, unknown>): SaversException {
  return new SaversException(
    HttpStatus.FORBIDDEN,
    SAVERS_ERROR.MODULE_OFF,
    'Saveful Savers is switched off for this site.',
    details,
  );
}

/** R-PERM-02: view-only enterprise roles (ENTERPRISE_ADMIN) on a write. */
export function viewOnly(): SaversException {
  return new SaversException(
    HttpStatus.FORBIDDEN,
    SAVERS_ERROR.VIEW_ONLY,
    'Your role is view only. Ask an Enterprise Super Admin to make this change.',
  );
}

/** R-PERM-01: a site outside the caller's organisation or reach looks like it does not exist. */
export function forbiddenSite(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.NOT_FOUND, SAVERS_ERROR.FORBIDDEN_SITE, 'Site not found.', details);
}

export function reasonRequired(): SaversException {
  return new SaversException(HttpStatus.BAD_REQUEST, SAVERS_ERROR.REASON_REQUIRED, 'A reason is required for this change.');
}

export function invalidPrice(message: string, details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.BAD_REQUEST, SAVERS_ERROR.INVALID_PRICE, message, details);
}

export function invalidQuantity(message: string, details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.BAD_REQUEST, SAVERS_ERROR.INVALID_QUANTITY, message, details);
}

/** Not enough uncommitted stock for an allocation (StockService, R-PRD-03). */
export function insufficientStock(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.INSUFFICIENT_STOCK, 'Not enough stock available.', details);
}

/** R-ACT-01/02: the terms box was not ticked, or not for the current terms version. */
export function termsRequired(details?: Record<string, unknown>): SaversException {
  return new SaversException(
    HttpStatus.BAD_REQUEST,
    SAVERS_ERROR.TERMS_REQUIRED,
    'Please accept the current Saveful Savers terms for businesses.',
    details,
  );
}

/** The payout account is not verified (charges and payouts enabled, nothing due). */
export function payoutNotReady(details?: Record<string, unknown>): SaversException {
  return new SaversException(
    HttpStatus.CONFLICT,
    SAVERS_ERROR.PAYOUT_NOT_READY,
    'Your payout account is not verified yet.',
    details,
  );
}

/** R-LST-10: the organisation has not activated Savers, or the site was not selected in B00. */
export function notActivated(details?: Record<string, unknown>): SaversException {
  return new SaversException(
    HttpStatus.FORBIDDEN,
    SAVERS_ERROR.NOT_ACTIVATED,
    'Saveful Savers is not activated for this site yet.',
    details,
  );
}

/** R-LST-06: the market's minimum discount for bags or items is not met. */
export function discountTooLow(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.BAD_REQUEST, SAVERS_ERROR.DISCOUNT_TOO_LOW, 'The discount is too small.', details);
}

/** R-LST-03: the availability or collection window is not valid. */
export function invalidWindow(message: string, details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.BAD_REQUEST, SAVERS_ERROR.INVALID_WINDOW, message, details);
}

/** R-LST-04: the collection window runs past the use-by. */
export function windowAfterUseBy(details?: Record<string, unknown>): SaversException {
  return new SaversException(
    HttpStatus.BAD_REQUEST,
    SAVERS_ERROR.WINDOW_AFTER_USE_BY,
    "The collection window can't run past the use-by.",
    details,
  );
}

/** R-LST-07: the food safety declaration was not ticked. */
export function declarationRequired(details?: Record<string, unknown>): SaversException {
  return new SaversException(
    HttpStatus.BAD_REQUEST,
    SAVERS_ERROR.DECLARATION_REQUIRED,
    'Please confirm the food safety declaration.',
    details,
  );
}

/** R-LST-30: the new quantity is below what is already sold, reserved or withdrawn. */
export function qtyBelowCommitted(details?: Record<string, unknown>): SaversException {
  return new SaversException(
    HttpStatus.BAD_REQUEST,
    SAVERS_ERROR.QTY_BELOW_COMMITTED,
    'The quantity cannot be lower than what is already sold or reserved.',
    details,
  );
}

/** Optimistic lock (B10 Save Changes): someone else changed the listing first. */
export function versionConflict(details?: Record<string, unknown>): SaversException {
  return new SaversException(
    HttpStatus.CONFLICT,
    SAVERS_ERROR.VERSION_CONFLICT,
    'This listing was changed by someone else. Reload and try again.',
    details,
  );
}

/** R-DSC-04: the offer is unknown, not live, sold out, or its market is not live ("This offer is no longer available"). */
export function listingNotAvailable(): SaversException {
  return new SaversException(HttpStatus.NOT_FOUND, SAVERS_ERROR.LISTING_NOT_AVAILABLE, 'This offer is no longer available.');
}

/** E17: any internal (HMAC) request that fails authentication. One answer for every cause, so nothing leaks. */
export function internalAuthInvalid(): SaversException {
  return new SaversException(HttpStatus.UNAUTHORIZED, SAVERS_ERROR.INTERNAL_AUTH_INVALID, 'Invalid internal request.');
}

// ─── Checkout (S7, R-ORD-01..07) ────────────────────────────────────────────

/** Checkout of a listing that cannot be bought now (not live, ended, paused, market not live). */
export function listingNotAvailableForCheckout(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.LISTING_NOT_AVAILABLE, 'This offer is no longer available.', details);
}

/** R-ORD-04: more than the per-customer limit for one listing. */
export function purchaseLimit(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.PURCHASE_LIMIT, 'You have reached the limit for this offer.', details);
}

/** R-ORD-06: the total the app showed is not the total now (`details.totalMinor`). */
export function priceChanged(details: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.PRICE_CHANGED, 'The price has changed.', details);
}

/** R-ORD-01: lines from different sites, or collection windows that do not overlap. */
export function incompatibleLines(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.BAD_REQUEST, SAVERS_ERROR.INCOMPATIBLE_LINES, 'These items cannot be bought together.', details);
}

/** R-ORD-03: DELIVERY is reserved for later phases. */
export function deliveryNotSupported(): SaversException {
  return new SaversException(HttpStatus.BAD_REQUEST, SAVERS_ERROR.DELIVERY_NOT_SUPPORTED, 'Delivery is not available.');
}

/** The payment provider could not create the payment. Retrying with the same Idempotency-Key resumes the order. */
export function paymentUnavailable(): SaversException {
  return new SaversException(HttpStatus.SERVICE_UNAVAILABLE, SAVERS_ERROR.PAYMENT_FAILED, 'Payment could not be started. Please try again.');
}

/** R-ORD-05: the same Idempotency-Key was used with a different body. */
export function idempotencyConflict(): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.IDEMPOTENCY_CONFLICT, 'This request key was already used for a different request.');
}

/** The order behind this Idempotency-Key is no longer payable (expired or failed): start again with a new key. */
export function reservationExpired(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.RESERVATION_EXPIRED, 'Your reservation has expired. Please try again.', details);
}

// ─── S8 collection and redemption (R-COL-03, R-COL-05) ──────────────────────────

export function notInWindow(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.NOT_IN_WINDOW, 'This order is outside its collection time.', details);
}

export function alreadyCollected(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.ALREADY_COLLECTED, 'This order has already been collected.', details);
}

export function orderCancelled(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.ORDER_CANCELLED, 'This order was cancelled.', details);
}

export function orderRefunded(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.ORDER_REFUNDED, 'This order was refunded.', details);
}

export function noShowFinal(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.NO_SHOW_FINAL, 'This order was marked as a no-show.', details);
}

export function notAuthorisedCollector(): SaversException {
  return new SaversException(HttpStatus.FORBIDDEN, SAVERS_ERROR.NOT_AUTHORISED_COLLECTOR, 'You are not able to collect this order.');
}

export function codeInvalid(): SaversException {
  return new SaversException(HttpStatus.BAD_REQUEST, SAVERS_ERROR.CODE_INVALID, 'This code is not valid.');
}

export function codeWrongSite(): SaversException {
  return new SaversException(HttpStatus.BAD_REQUEST, SAVERS_ERROR.CODE_WRONG_SITE, 'This code is for another of your sites.');
}

export function codeLocked(details: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.TOO_MANY_REQUESTS, SAVERS_ERROR.CODE_LOCKED, 'Too many wrong codes. Try again later.', details);
}

/** R-ORD-20/21 (409): past `collectionStart − cancellationCutoffMinutes`. */
export function cancelTooLate(details: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.CANCEL_TOO_LATE, 'This order can no longer be cancelled.', details);
}

/** R-PAY-03 (400): more than is left to refund. */
export function refundExceedsRemaining(details: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.BAD_REQUEST, SAVERS_ERROR.REFUND_EXCEEDS_REMAINING, 'The refund is more than what is left to refund.', details);
}

export function receiptAckNotRequired(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.RECEIPT_ACK_NOT_REQUIRED, 'There is nothing to acknowledge for this order.', details);
}

/** R-GFT-04 (404): unknown, revoked or declined link, the purchaser's own link, or an order that can no longer be collected. */
export function inviteInvalid(): SaversException {
  return new SaversException(HttpStatus.NOT_FOUND, SAVERS_ERROR.INVITE_INVALID, 'This invitation is no longer available.');
}

/** R-GFT-04 (410): past the invite's `expiresAt`. */
export function inviteExpired(): SaversException {
  return new SaversException(HttpStatus.GONE, SAVERS_ERROR.INVITE_EXPIRED, 'This invitation has expired.');
}

/** R-GFT-03 (409): someone else already accepted it (claim once). */
export function inviteAlreadyClaimed(): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.INVITE_ALREADY_CLAIMED, 'This invitation has already been claimed.');
}

/** R-PST-02 (403): only the food recipient of a collected order may rate (not a nominee, not a gift's purchaser). */
export function ratingNotAllowed(): SaversException {
  return new SaversException(HttpStatus.FORBIDDEN, SAVERS_ERROR.RATING_NOT_ALLOWED, 'You can rate this food once you have collected it.');
}

/** 400: `weightKg` is needed because the product has no net weight. */
export function weightRequired(): SaversException {
  return new SaversException(HttpStatus.BAD_REQUEST, SAVERS_ERROR.WEIGHT_REQUIRED, 'Enter the weight of the food: this product has no known weight.');
}

/** B16 (409): the listing's remaining food cannot take this action now, e.g. relist before the window has ended. */
export function remainingNotEligible(message: string, details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.REMAINING_NOT_ELIGIBLE, message, details);
}

/** R-CON-01 (403): Donate now needs Saveful Connect switched on for the listing's site. */
export function connectModuleOff(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.FORBIDDEN, SAVERS_ERROR.MODULE_OFF, 'Saveful Connect is switched off for this site.', details);
}

/** R-ORD-33 (S11c): the order is past `collectionEnd + issueReportWindowHours` (409, like SAVERS_CANCEL_TOO_LATE). */
export function issueWindowClosed(details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.ISSUE_WINDOW_CLOSED, 'Problems with this order can no longer be reported.', details);
}

/** S11c (B24): reply or accept-refund in a state that does not allow it (409). */
export function issueNotActionable(message: string, details?: Record<string, unknown>): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.ISSUE_NOT_ACTIONABLE, message, details);
}

/** R-RPT-14 (400): a group, cluster or territory filter on an organisation that is not on the Enterprise plan. */
export function enterpriseOnly(details?: Record<string, unknown>): SaversException {
  return new SaversException(
    HttpStatus.BAD_REQUEST,
    SAVERS_ERROR.ENTERPRISE_ONLY,
    'Group, cluster and territory filters are only for Enterprise organisations.',
    details,
  );
}

/** D03 sites tab: only for organisations with more than one site (CONTRACT §I, 403). */
export function multiSiteOnly(): SaversException {
  return new SaversException(HttpStatus.FORBIDDEN, SAVERS_ERROR.MULTI_SITE_ONLY, 'The sites view is for businesses with more than one site.');
}

/** S16: why module billing cannot start (details.reason). */
export type ModuleBillingBlock =
  | 'NO_SUBSCRIPTION'
  | 'NOT_CARD_BILLED'
  | 'TRIALING'
  | 'PAST_DUE'
  | 'NOT_ACTIVE'
  | 'CURRENCY_MISMATCH'
  | 'PRICES_INCOMPLETE';

const MODULE_BILLING_BLOCK_MESSAGE: Record<ModuleBillingBlock, string> = {
  NO_SUBSCRIPTION: 'Your organisation has no Saveful subscription to move to module billing.',
  NOT_CARD_BILLED: 'Your organisation is billed by invoice. Saveful will move you to module billing.',
  TRIALING: 'You can move to module billing once your free trial has ended.',
  PAST_DUE: 'Please settle your last payment before moving to module billing.',
  NOT_ACTIVE: 'Your subscription is not active.',
  CURRENCY_MISMATCH: 'Module prices for your organisation are in a different currency from your subscription.',
  PRICES_INCOMPLETE: 'Module prices for your organisation have not been set yet. Saveful will set them up.',
};

export function moduleBillingUnavailable(reason: ModuleBillingBlock): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.MODULE_BILLING_UNAVAILABLE, MODULE_BILLING_BLOCK_MESSAGE[reason], { reason });
}

export function alreadyModuleBilling(): SaversException {
  return new SaversException(HttpStatus.CONFLICT, SAVERS_ERROR.ALREADY_MODULE_BILLING, 'Your organisation is already billed per site and module.');
}
