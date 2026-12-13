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
