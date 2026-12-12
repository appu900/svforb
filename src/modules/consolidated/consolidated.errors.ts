import {
  BadRequestException, ConflictException, ForbiddenException, HttpException,
} from '@nestjs/common';

/** Machine-readable codes so the client can route to the right screen. */
export const CONSOLIDATED_ERROR = {
  NOT_A_MANAGER: 'NOT_A_MANAGER',
  NOT_A_RECEIVER: 'NOT_A_RECEIVER',
  SITE_OUT_OF_SCOPE: 'SITE_OUT_OF_SCOPE',
  SITE_NOT_PARTICIPATING: 'SITE_NOT_PARTICIPATING',
  GROUP_HAS_ACTIVE_COLLECTIONS: 'GROUP_HAS_ACTIVE_COLLECTIONS',
  SUBMISSIONS_CLOSED: 'SUBMISSIONS_CLOSED',
  ALREADY_CONTRIBUTED: 'ALREADY_CONTRIBUTED',
  NOT_PUBLISHABLE: 'NOT_PUBLISHABLE',
  RECEIPT_PENDING: 'RECEIPT_PENDING',
  CHANGE_NEEDS_ACKNOWLEDGEMENT: 'CHANGE_NEEDS_ACKNOWLEDGEMENT',
  ITEM_CHECK_REQUIRED: 'ITEM_CHECK_REQUIRED',
  MANAGED_BY_COLLECTION: 'MANAGED_BY_COLLECTION',

  // ─── Preferred charities (docs/preferred-charities/SPEC.md §9) ───────────
  PC_TOO_MANY_CHARITIES: 'PC_TOO_MANY_CHARITIES',
  PC_DUPLICATE_CHARITY_ORG: 'PC_DUPLICATE_CHARITY_ORG',
  PC_CHARITY_NOT_ELIGIBLE: 'PC_CHARITY_NOT_ELIGIBLE',
  PC_CHARITIES_REQUIRED: 'PC_CHARITIES_REQUIRED',
  PC_LOCKED: 'PC_LOCKED',
  PC_INVITATION_CLOSED: 'PC_INVITATION_CLOSED',
  PC_NOT_YOUR_INVITATION: 'PC_NOT_YOUR_INVITATION',
  PC_NOT_YOUR_SITE: 'PC_NOT_YOUR_SITE',
} as const;

export type ConsolidatedErrorCode =
  (typeof CONSOLIDATED_ERROR)[keyof typeof CONSOLIDATED_ERROR];

/** The HTTP status each Preferred-charities code is sent with (SPEC §9). */
const PC_STATUS = {
  PC_TOO_MANY_CHARITIES: 400,
  PC_DUPLICATE_CHARITY_ORG: 400,
  PC_CHARITY_NOT_ELIGIBLE: 400,
  PC_CHARITIES_REQUIRED: 400,
  PC_LOCKED: 409,
  PC_INVITATION_CLOSED: 409,
  PC_NOT_YOUR_INVITATION: 403,
  PC_NOT_YOUR_SITE: 403,
} as const;

export type PreferredErrorCode = keyof typeof PC_STATUS;

/**
 * A Preferred-charities error, in the same `{ statusCode, error, message, ... }`
 * shape as the rest of the feature. `extra` carries the fields SPEC §9 names for
 * a code (`siteIds` for PC_CHARITY_NOT_ELIGIBLE, `reason` and `listingId` for
 * PC_INVITATION_CLOSED).
 */
export function preferredError(
  code: PreferredErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
): HttpException {
  const status = PC_STATUS[code];
  const body = { statusCode: status, error: code, message, ...extra };
  if (status === 403) return new ForbiddenException(body);
  if (status === 409) return new ConflictException(body);
  return new BadRequestException(body);
}
