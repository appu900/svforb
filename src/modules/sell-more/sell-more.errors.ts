import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Every Sell More error (CONTRACT §D): code without the `SELL_MORE_` prefix → status and default message.
 * Clients branch on `code`, never on `message`. A record out of the caller's reach is NOT_FOUND (R-SM-PER-02).
 */
const ERRORS = {
  INVALID_QUANTITY: [HttpStatus.BAD_REQUEST, 'Check the quantity.'],
  INVALID_PRICE: [HttpStatus.BAD_REQUEST, 'Check the price.'],
  INVALID_DATES: [HttpStatus.BAD_REQUEST, 'Check the dates.'],
  BELOW_MINIMUM: [HttpStatus.BAD_REQUEST, 'This is below the minimum order.'],
  PACKAGING_REQUIRED: [HttpStatus.BAD_REQUEST, 'Add how many products are in a carton, and cartons on a pallet.'],
  DECLARATION_REQUIRED: [HttpStatus.BAD_REQUEST, 'Please confirm the seller declaration.'],
  RESALE_LIMIT_REQUIRED: [HttpStatus.BAD_REQUEST, 'Please accept the resale limits for this stock.'],
  REASON_REQUIRED: [HttpStatus.BAD_REQUEST, 'Please give a reason.'],
  CONTACT_IN_TEXT: [HttpStatus.BAD_REQUEST, 'Please remove phone numbers, email addresses and web addresses. You can share them once the order is confirmed.'],
  FILE_NOT_ALLOWED: [HttpStatus.BAD_REQUEST, 'This file can’t be used. Upload a PDF, JPEG or PNG of up to 10 MB.'],
  IDEMPOTENCY_KEY_REQUIRED: [HttpStatus.BAD_REQUEST, 'An Idempotency-Key header is required.'],
  NOT_APPROVED: [HttpStatus.FORBIDDEN, 'Your business is waiting for Saveful’s approval.'],
  SUSPENDED: [HttpStatus.FORBIDDEN, 'Sell More is paused for your business. Please contact Saveful.'],
  MODULE_OFF: [HttpStatus.FORBIDDEN, 'Sell More is switched off for your business.'],
  VIEW_ONLY: [HttpStatus.FORBIDDEN, 'Your role is view only. Ask an Enterprise Super Admin to make this change.'],
  NO_PERMISSION: [HttpStatus.FORBIDDEN, 'You don’t have permission to do this. Ask your head office.'],
  TERMS_REQUIRED: [HttpStatus.FORBIDDEN, 'Please accept the current Sell More terms.'],
  CARD_REQUIRED: [HttpStatus.FORBIDDEN, 'Please save a payment card first.'],
  FEES_OVERDUE: [HttpStatus.FORBIDDEN, 'A Saveful fee is overdue. Pay it to keep selling.'],
  MARKET_NOT_LIVE: [HttpStatus.FORBIDDEN, 'Sell More is not available in this market yet.'],
  NOT_FOUND: [HttpStatus.NOT_FOUND, 'Not found.'],
  VERSION_CONFLICT: [HttpStatus.CONFLICT, 'This was changed by someone else. Check the latest details and try again.'],
  IDEMPOTENCY_CONFLICT: [HttpStatus.CONFLICT, 'This request was already used with different details.'],
  INSUFFICIENT_STOCK: [HttpStatus.CONFLICT, 'Not enough stock is available.'],
  PRICE_CHANGED: [HttpStatus.CONFLICT, 'The price has changed. Check the new total.'],
  NOT_AVAILABLE: [HttpStatus.CONFLICT, 'This listing is no longer available.'],
  OWN_LISTING: [HttpStatus.CONFLICT, 'You can’t buy your own stock.'],
  REGION_NOT_ALLOWED: [HttpStatus.CONFLICT, 'The seller doesn’t sell to your state.'],
  OFFER_EXISTS: [HttpStatus.CONFLICT, 'You already have an open offer on this listing.'],
  OPEN_LIMIT: [HttpStatus.CONFLICT, 'You have too many open requests and offers. Wait for an answer or withdraw one.'],
  NOT_YOUR_TURN: [HttpStatus.CONFLICT, 'It’s the other business’s turn to answer.'],
  NO_ROUNDS_LEFT: [HttpStatus.CONFLICT, 'There are no counter-offers left. You can accept or decline.'],
  EXPIRED: [HttpStatus.CONFLICT, 'The time to answer has passed.'],
  WRONG_STATUS: [HttpStatus.CONFLICT, 'This can’t be done at this stage.'],
  DUPLICATE_BATCH: [HttpStatus.CONFLICT, 'This batch is already in your inventory for this site.'],
  LOT_IN_USE: [HttpStatus.CONFLICT, 'This stock has been listed, so it can’t be removed or lowered below what is listed or sold.'],
  LEFTOVER_NOT_READY: [HttpStatus.CONFLICT, 'Leftover stock can be handled once the listing has ended.'],
  FEE_NOT_SET: [HttpStatus.CONFLICT, 'Sell More fees are not set for this market yet.'],
  RATE_LIMITED: [HttpStatus.TOO_MANY_REQUESTS, 'Too many requests. Please try again shortly.'],
} as const satisfies Record<string, readonly [HttpStatus, string]>;

export type SellMoreErrorKey = keyof typeof ERRORS;
export type SellMoreErrorCode = `SELL_MORE_${SellMoreErrorKey}`;

/** Same body as Savers (CONTRACT §A): `{ statusCode, code, message, details? }`. */
export class SellMoreException extends HttpException {
  readonly code: SellMoreErrorCode;

  constructor(key: SellMoreErrorKey, message?: string | null, details?: Record<string, unknown>) {
    const [status, fallback] = ERRORS[key];
    const code: SellMoreErrorCode = `SELL_MORE_${key}`;
    super({ statusCode: status, code, message: message ?? fallback, ...(details ? { details } : {}) }, status);
    this.code = code;
  }
}

/** `throw sellMoreError('EXPIRED')`, with an optional clearer message and details. */
export function sellMoreError(
  key: SellMoreErrorKey,
  message?: string | null,
  details?: Record<string, unknown>,
): SellMoreException {
  return new SellMoreException(key, message, details);
}

/** Code of any marketplace error (Savers or Sell More), for turning one into the other. */
export function errorCodeOf(err: unknown): string | null {
  const body = err instanceof HttpException ? (err.getResponse() as { code?: unknown }) : null;
  return typeof body?.code === 'string' ? body.code : null;
}

export const SELL_MORE_ERROR_KEYS = Object.keys(ERRORS) as SellMoreErrorKey[];
