import {
  ConsolidatedCollectionStatus, ConsolidatedCollectorMode, ConsolidatedInvitationClosedReason,
  ConsolidatedInvitationStatus, ConsolidatedOpenToAllReason, ConsolidatedPreferredStatus,
} from '@prisma/client';

/**
 * Pure decisions for Preferred charities (docs/preferred-charities/SPEC.md §6).
 * No database here: these are the rules the services, the sweep and the views
 * share, so each has one answer and a table-driven test.
 */

/** SPEC §6.2: the stage the web and app render. */
export type OfferStage =
  | 'ANY_NEARBY'
  | 'WAITING'
  | 'ACCEPTED'
  | 'EXCLUSIVE'
  | 'OPENED_TO_ALL'
  | 'CLAIMED'
  | 'CLOSED';

export interface OfferStageInput {
  status: ConsolidatedCollectionStatus;
  collectorMode: ConsolidatedCollectorMode;
  preferredStatus: ConsolidatedPreferredStatus | null;
  masterListingId: number | null;
  exclusiveReleasedAt: Date | null;
}

const CLAIMED_STATUSES: ConsolidatedCollectionStatus[] = [
  ConsolidatedCollectionStatus.CLAIMED,
  ConsolidatedCollectionStatus.AWAITING_ITEM_CHECK,
  ConsolidatedCollectionStatus.COMPLETED,
];

const CLOSED_STATUSES: ConsolidatedCollectionStatus[] = [
  ConsolidatedCollectionStatus.CANCELLED,
  ConsolidatedCollectionStatus.EXPIRED,
];

export function deriveOfferStage(c: OfferStageInput): OfferStage {
  if (CLOSED_STATUSES.includes(c.status)) return 'CLOSED';
  if (CLAIMED_STATUSES.includes(c.status)) return 'CLAIMED';
  if (c.collectorMode === ConsolidatedCollectorMode.ANY_NEARBY || c.preferredStatus === null) {
    return 'ANY_NEARBY';
  }
  switch (c.preferredStatus) {
    case ConsolidatedPreferredStatus.WAITING:
      return 'WAITING';
    case ConsolidatedPreferredStatus.ACCEPTED:
      // X1: published while accepted = exclusive to that charity until released.
      return c.masterListingId !== null && c.exclusiveReleasedAt === null ? 'EXCLUSIVE' : 'ACCEPTED';
    default:
      return 'OPENED_TO_ALL';
  }
}

/** BR7: the list-by time is the "Sites must list food by" time, moved by a reopen. */
export function listByAt(c: { reopenedUntil: Date | null; submissionsCloseAt: Date }): Date {
  return c.reopenedUntil ?? c.submissionsCloseAt;
}

/** SPEC §6.4 columns. */
export type PreferredChange = 'CHARITIES' | 'DETAILS' | 'OFFER_NOW' | 'RELEASE';

/**
 * - ALLOW: apply it.
 * - REISSUE: BR10, a new round of invitations.
 * - EXISTING_FLOW: the change goes through as it did before this feature, and
 *   invitations are not touched.
 * - LOCKED: 409 PC_LOCKED.
 */
export type EditDecision = 'ALLOW' | 'REISSUE' | 'EXISTING_FLOW' | 'LOCKED';

export interface EditContext {
  /** The master listing exists (X6). */
  published: boolean;
  /** The list-by time has passed. */
  listByPassed: boolean;
}

/** SPEC §6.4 "What the host can change, and when". */
export function preferredEditPolicy(
  stage: OfferStage,
  change: PreferredChange,
  ctx: EditContext,
): EditDecision {
  switch (stage) {
    case 'ANY_NEARBY':
      if (change === 'CHARITIES') {
        // X6: locked once published. To preferred only while charities still have time.
        return ctx.published || ctx.listByPassed ? 'LOCKED' : 'ALLOW';
      }
      return change === 'DETAILS' ? 'EXISTING_FLOW' : 'LOCKED';
    case 'WAITING':
      if (change === 'CHARITIES' || change === 'OFFER_NOW') return 'ALLOW';
      return change === 'DETAILS' ? 'REISSUE' : 'LOCKED';
    case 'ACCEPTED':
      if (change === 'CHARITIES') return 'ALLOW';
      // BR10 with a host warning; offering to everyone is not allowed once a charity said yes.
      return change === 'DETAILS' ? 'REISSUE' : 'LOCKED';
    case 'EXCLUSIVE':
      if (change === 'RELEASE') return 'ALLOW';
      return change === 'DETAILS' ? 'EXISTING_FLOW' : 'LOCKED';
    default:
      // OPENED_TO_ALL, CLAIMED, CLOSED
      return change === 'DETAILS' ? 'EXISTING_FLOW' : 'LOCKED';
  }
}

/** BR9: what happens when the accepted charity withdraws. */
export type WithdrawOutcome = 'REINVITE' | 'FALLBACK' | 'RELEASE';

export function withdrawOutcome(input: {
  published: boolean;
  pastListBy: boolean;
  reinvitable: boolean;
}): WithdrawOutcome {
  // X2: after an exclusive publish, a withdrawal releases the listing.
  if (input.published) return 'RELEASE';
  // BR9: after the list-by time, fall back straight away.
  if (input.pastListBy) return 'FALLBACK';
  return input.reinvitable ? 'REINVITE' : 'FALLBACK';
}

/** Invitations a charity can still act on. */
export const OPEN_INVITATION_STATUSES: ConsolidatedInvitationStatus[] = [
  ConsolidatedInvitationStatus.PENDING,
  ConsolidatedInvitationStatus.ACCEPTED,
];

/** X3: an organisation that said no to a collection never sees it again. */
export const DECLINER_STATUSES: ConsolidatedInvitationStatus[] = [
  ConsolidatedInvitationStatus.DECLINED,
  ConsolidatedInvitationStatus.WITHDRAWN,
];

/** Closed because the host or Saveful took them off the list, not because of the charity. */
const NOT_ASKED_REASONS: ConsolidatedInvitationClosedReason[] = [
  ConsolidatedInvitationClosedReason.REMOVED,
  ConsolidatedInvitationClosedReason.INELIGIBLE,
  ConsolidatedInvitationClosedReason.SWITCHED_TO_ANY,
];

export interface InvitationLike {
  status: ConsolidatedInvitationStatus;
  closedReason: ConsolidatedInvitationClosedReason | null;
}

/** The host no longer counts these as "asked" (dropped or removed from the list). */
export function countsAsAsked(inv: InvitationLike): boolean {
  return !(inv.status === ConsolidatedInvitationStatus.CLOSED && inv.closedReason !== null &&
    NOT_ASKED_REASONS.includes(inv.closedReason));
}

/** S8 sub-line numbers for the current round (SPEC §7.5, §9.4). */
export function invitationCounts(current: InvitationLike[]): { asked: number; declined: number; pending: number } {
  const asked = current.filter(countsAsAsked);
  return {
    asked: asked.length,
    declined: asked.filter((i) => DECLINER_STATUSES.includes(i.status)).length,
    pending: asked.filter((i) => i.status === ConsolidatedInvitationStatus.PENDING).length,
  };
}

/** SPEC §11: the host is told about a fallback it did not cause. */
export function hostToldOfFallback(reason: ConsolidatedOpenToAllReason): boolean {
  return (
    reason === ConsolidatedOpenToAllReason.LIST_BY_TIME ||
    reason === ConsolidatedOpenToAllReason.ALL_DECLINED ||
    reason === ConsolidatedOpenToAllReason.NONE_ELIGIBLE
  );
}

/**
 * SPEC §9.5: the 409 `reason` for an invitation that can no longer be accepted.
 * Null means it can still be accepted.
 */
export type ClosedForAcceptReason = 'ANOTHER_ACCEPTED' | 'OPENED_TO_ALL' | 'REISSUED' | 'CANCELLED';

export function acceptBlockedReason(input: {
  invitation: InvitationLike & { round: number };
  collection: {
    status: ConsolidatedCollectionStatus;
    collectorMode: ConsolidatedCollectorMode;
    preferredStatus: ConsolidatedPreferredStatus | null;
    invitationRound: number;
    acceptedInvitationId: number | null;
  };
}): ClosedForAcceptReason | null {
  const { invitation: inv, collection: c } = input;
  if (CLOSED_STATUSES.includes(c.status)) return 'CANCELLED';
  if (inv.round !== c.invitationRound || inv.closedReason === ConsolidatedInvitationClosedReason.REISSUED) {
    return 'REISSUED';
  }
  if (inv.closedReason === ConsolidatedInvitationClosedReason.ANOTHER_ACCEPTED) return 'ANOTHER_ACCEPTED';
  if (
    c.preferredStatus === ConsolidatedPreferredStatus.OPENED_TO_ALL ||
    inv.closedReason === ConsolidatedInvitationClosedReason.OPENED_TO_ALL ||
    CLAIMED_STATUSES.includes(c.status)
  ) {
    return 'OPENED_TO_ALL';
  }
  if (c.acceptedInvitationId !== null || c.preferredStatus === ConsolidatedPreferredStatus.ACCEPTED) {
    return 'ANOTHER_ACCEPTED';
  }
  if (inv.status !== ConsolidatedInvitationStatus.PENDING || c.collectorMode !== ConsolidatedCollectorMode.PREFERRED_FIRST) {
    // Declined, withdrawn, removed, ineligible or switched to any nearby: the
    // host no longer needs this charity for this collection.
    return 'CANCELLED';
  }
  return null;
}

/**
 * SPEC §6.4 "Series edits": which future occurrences a series edit may change
 * the preferred charities of. Unlike a single occurrence, a series edit skips
 * the rest silently instead of answering PC_LOCKED.
 */
export function seriesEditApplies(stage: OfferStage, listByPassed: boolean): boolean {
  if (stage === 'WAITING' || stage === 'ACCEPTED') return true;
  return stage === 'ANY_NEARBY' && !listByPassed;
}

/**
 * The "{what changed}" part of the BR10 push, in words a charity can read:
 * "pickup is now 2–3 pm and the collection point is now Loading dock A".
 */
export function describeChange(change: { pickupWindow?: string | null; pointName?: string | null }): string {
  const parts: string[] = [];
  if (change.pickupWindow) parts.push(`pickup is now ${change.pickupWindow}`);
  if (change.pointName) parts.push(`the collection point is now ${change.pointName}`);
  return parts.join(' and ') || 'the details changed';
}

/** Local minutes past midnight of an instant, in a timezone. */
export function localMinutesOf(instant: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, hour12: false, hour: '2-digit', minute: '2-digit',
  }).formatToParts(instant);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return (h === 24 ? 0 : h) * 60 + m;
}
