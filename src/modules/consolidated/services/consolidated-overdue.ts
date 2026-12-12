import { ConsolidatedCollectionStatus, Prisma } from '@prisma/client';

/**
 * X4 (docs/preferred-charities/SPEC.md §4): the Overdue tab.
 * (a) OPEN / SUBMISSIONS_CLOSED / PUBLISHED whose pickup has started (nobody claimed it), or
 * (b) CLAIMED / AWAITING_ITEM_CHECK whose pickup window has ended.
 * Overdue rows are left out of Active. The predicate and the `where` say the same thing.
 */

export const UNCLAIMED_AT_PICKUP: ConsolidatedCollectionStatus[] = [
  ConsolidatedCollectionStatus.OPEN,
  ConsolidatedCollectionStatus.SUBMISSIONS_CLOSED,
  ConsolidatedCollectionStatus.PUBLISHED,
];

export const CLAIMED_NOT_CONFIRMED: ConsolidatedCollectionStatus[] = [
  ConsolidatedCollectionStatus.CLAIMED,
  ConsolidatedCollectionStatus.AWAITING_ITEM_CHECK,
];

export function isOverdue(
  c: { status: ConsolidatedCollectionStatus; pickupStartAt: Date; pickupEndAt: Date },
  now: Date,
): boolean {
  if (UNCLAIMED_AT_PICKUP.includes(c.status)) return c.pickupStartAt.getTime() <= now.getTime();
  if (CLAIMED_NOT_CONFIRMED.includes(c.status)) return c.pickupEndAt.getTime() < now.getTime();
  return false;
}

export function overdueWhere(now: Date): Prisma.ConsolidatedCollectionWhereInput {
  return {
    OR: [
      { status: { in: UNCLAIMED_AT_PICKUP }, pickupStartAt: { lte: now } },
      { status: { in: CLAIMED_NOT_CONFIRMED }, pickupEndAt: { lt: now } },
    ],
  };
}
