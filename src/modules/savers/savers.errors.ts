import { HttpException, HttpStatus } from '@nestjs/common';

/** Machine-readable Savers error codes (CONTRACT §I). Clients branch on `code`, never on `message`. */
export const SAVERS_ERROR = {
  MARKET_NOT_LIVE: 'SAVERS_MARKET_NOT_LIVE',
  MODULE_OFF: 'SAVERS_MODULE_OFF',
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
