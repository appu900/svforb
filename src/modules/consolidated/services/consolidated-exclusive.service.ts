import { Injectable, Logger } from '@nestjs/common';
import {
  ConsolidatedCollectionStatus, ConsolidatedInvitationClosedReason, ConsolidatedInvitationStatus,
  ConsolidatedOpenToAllReason, ConsolidatedPreferredStatus, ListingReleaseReason, Prisma,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { FoodListingCacheManager } from '../../foodlisting/cache/food.listing.cache';
import { ListingQueueService } from '../../foodlisting/queues/listing.queue.service';
import { PREFERRED_CLAIM_REMINDER_MINUTES } from '../consolidated.constants';
import {
  AuditActor, CONSOLIDATED_ACTION, ConsolidatedAuditService, SYSTEM_ACTOR,
} from './consolidated-audit.service';
import { ConsolidatedNotifierService } from './consolidated-notifier.service';
import { PreferredOutbox } from './preferred-outbox';

type Tx = Prisma.TransactionClient;

const MINUTE_MS = 60_000;
const BATCH = 500;

export type ExclusiveReleaseReason = 'HOST_OFFERED' | 'CHARITY_WITHDREW';

/** Exclusive and not yet claimed: the rows the X2 reminders look at. */
const UNCLAIMED_EXCLUSIVE: Prisma.ConsolidatedCollectionWhereInput = {
  preferredStatus: ConsolidatedPreferredStatus.ACCEPTED,
  masterListingId: { not: null },
  exclusiveReleasedAt: null,
  acceptedInvitationId: { not: null },
  status: ConsolidatedCollectionStatus.PUBLISHED,
};

/**
 * X1/X2 (docs/preferred-charities/SPEC.md §4): a master listing published
 * exclusive to the accepted charity, the host-only release, and the two claim
 * reminders. Release uses the Connections mechanics (`releasedAt` is the
 * switch). Nothing here ever releases on a timer.
 */
@Injectable()
export class ConsolidatedExclusiveService {
  private readonly logger = new Logger(ConsolidatedExclusiveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: ConsolidatedAuditService,
    private readonly notifier: ConsolidatedNotifierService,
    private readonly listingQueue: ListingQueueService,
    private readonly cache: FoodListingCacheManager,
  ) {}

  /**
   * X1, inside the publish transaction: reserves the new master listing for
   * the accepted charity. `exclusiveUntil` stays null: `isExclusive` ignores
   * it and only `releasedAt` ends exclusivity, so it never lapses by time.
   * Returns the accepted invitation id, or null when this is not exclusive.
   */
  async reserveForAccepted(
    tx: Tx,
    collectionId: number,
    listingId: number,
    actor: AuditActor,
  ): Promise<number | null> {
    const c = await tx.consolidatedCollection.findUniqueOrThrow({
      where: { id: collectionId },
      select: {
        organisationId: true, preferredStatus: true, acceptedInvitationId: true,
        group: { select: { name: true } },
      },
    });
    if (c.preferredStatus !== ConsolidatedPreferredStatus.ACCEPTED || c.acceptedInvitationId === null) return null;
    const inv = await tx.consolidatedCharityInvitation.findUniqueOrThrow({
      where: { id: c.acceptedInvitationId },
      select: { id: true, charityOrgId: true, charitySiteId: true, charityOrg: { select: { name: true } } },
    });

    await tx.foodListing.update({
      where: { id: listingId },
      data: {
        exclusiveToOrgId: inv.charityOrgId,
        exclusiveToSiteId: inv.charitySiteId,
        exclusiveUntil: null,
        releasedAt: null,
        releasedReason: null,
      },
    });
    await this.audit.log(tx, actor, {
      organisationId: c.organisationId,
      action: CONSOLIDATED_ACTION.EXCLUSIVE_PUBLISHED,
      entityType: 'ConsolidatedCollection',
      entityId: collectionId,
      entityLabel: c.group.name,
      newValue: { listingId, charityOrgId: inv.charityOrgId, charitySiteId: inv.charitySiteId },
      summary: `Published for ${inv.charityOrg.name} only.`,
    });
    return inv.id;
  }

  /**
   * X2 / BR9: opens an exclusive master listing to every eligible nearby
   * charity. Idempotent through `exclusiveReleasedAt`: a second call (or a
   * race) changes and sends nothing. Returns whether this call released it.
   */
  async releaseInTx(
    tx: Tx,
    collectionId: number,
    reason: ExclusiveReleaseReason,
    outbox: PreferredOutbox,
    actor: AuditActor = SYSTEM_ACTOR,
    now: Date = new Date(),
  ): Promise<boolean> {
    const c = await tx.consolidatedCollection.findUniqueOrThrow({
      where: { id: collectionId },
      select: {
        id: true, organisationId: true, masterListingId: true, acceptedInvitationId: true,
        pointName: true, group: { select: { name: true, hostSiteId: true } },
      },
    });
    if (c.masterListingId === null) return false;

    const moved = await tx.consolidatedCollection.updateMany({
      where: {
        id: collectionId,
        exclusiveReleasedAt: null,
        masterListingId: { not: null },
        preferredStatus: ConsolidatedPreferredStatus.ACCEPTED,
        status: ConsolidatedCollectionStatus.PUBLISHED,
      },
      data: {
        exclusiveReleasedAt: now,
        preferredStatus: ConsolidatedPreferredStatus.OPENED_TO_ALL,
        openedToAllAt: now,
        openedToAllReason: ConsolidatedOpenToAllReason[reason],
        acceptedInvitationId: null,
      },
    });
    if (moved.count === 0) return false;

    // The Connections switch. CHARITY_DECLINED also hides it from the
    // charity that withdrew (declinedByViewer); X3 does the same for decliners.
    await tx.foodListing.updateMany({
      where: { id: c.masterListingId, releasedAt: null },
      data: {
        releasedAt: now,
        releasedReason:
          reason === 'HOST_OFFERED' ? ListingReleaseReason.BUSINESS_RELEASED : ListingReleaseReason.CHARITY_DECLINED,
      },
    });

    // The host's release closes the accepted charity's invitation; it can still claim.
    const acceptedId = c.acceptedInvitationId;
    if (reason === 'HOST_OFFERED' && acceptedId !== null) {
      await tx.consolidatedCharityInvitation.updateMany({
        where: { id: acceptedId, status: ConsolidatedInvitationStatus.ACCEPTED },
        data: {
          status: ConsolidatedInvitationStatus.CLOSED,
          closedReason: ConsolidatedInvitationClosedReason.OPENED_TO_ALL,
          closedAt: now,
        },
      });
    }

    await this.audit.log(tx, actor, {
      organisationId: c.organisationId,
      action: CONSOLIDATED_ACTION.EXCLUSIVE_RELEASED,
      entityType: 'ConsolidatedCollection',
      entityId: collectionId,
      entityLabel: c.group.name,
      newValue: { listingId: c.masterListingId, reason },
      summary:
        reason === 'HOST_OFFERED'
          ? 'Released to every nearby charity.'
          : 'The accepted charity can no longer collect, so it was released to every nearby charity.',
    });

    const listingId = c.masterListingId;
    const hostSiteId = c.group.hostSiteId;
    const organisationId = c.organisationId;
    outbox.add('releaseDiscovery', () => this.announce(listingId, hostSiteId, organisationId, c.pointName));
    if (acceptedId !== null) {
      if (reason === 'HOST_OFFERED') {
        outbox.add('invitationClosed', () => this.notifier.invitationClosed([acceptedId], 'HOST_OFFERED'));
      } else {
        outbox.add('releasedAfterWithdrawal', () => this.notifier.releasedAfterWithdrawal(collectionId, acceptedId));
      }
    }
    return true;
  }

  /** The nearby alert a standard publish sends, now that it is open (minus decliners, X3). */
  private async announce(listingId: number, hostSiteId: number, organisationId: number, pointName: string) {
    await Promise.all([
      this.cache.invalidateAllNearby(),
      this.cache.invalidateRecentPage1(),
      this.cache.invalidateOrgPage1(organisationId),
      // The cached detail carries releasedAt: drop it so exclusivity is read fresh.
      this.cache.delListing(listingId),
    ]).catch((e) => this.logger.warn(`Cache invalidation failed: ${e}`));

    const listing = await this.prisma.foodListing.findUnique({
      where: { id: listingId },
      select: { pickupAddress: true, totalQtyKg: true, bestBefore: true, listingType: true },
    });
    if (!listing) return;
    await this.listingQueue.enqueueNewListing({
      listingId,
      siteId: hostSiteId,
      listingType: listing.listingType,
      pickupAddress: listing.pickupAddress,
      // The collection point, never an outlet name.
      businessName: pointName,
      totalQtyKg: listing.totalQtyKg,
      bestBefore: listing.bestBefore.toISOString(),
    });
  }

  // ─── X2 claim reminders (SPEC §10 steps 5–6) ───────────────────────────────

  /** Claim reminder 2: unclaimed 30 min before pickup start → the accepted charity. Once. */
  async sweepClaimReminders(now: Date = new Date()): Promise<number> {
    const soon = new Date(now.getTime() + PREFERRED_CLAIM_REMINDER_MINUTES * MINUTE_MS);
    const due = await this.prisma.consolidatedCollection.findMany({
      where: { ...UNCLAIMED_EXCLUSIVE, claimReminderAt: null, pickupStartAt: { lte: soon } },
      select: { id: true, acceptedInvitationId: true, masterListingId: true },
      take: BATCH,
    });
    let sent = 0;
    for (const c of due) {
      const stamped = await this.prisma.consolidatedCollection.updateMany({
        where: { id: c.id, ...UNCLAIMED_EXCLUSIVE, claimReminderAt: null },
        data: { claimReminderAt: now },
      });
      if (stamped.count === 0) continue;
      await this.notifier.claimReminder(c.acceptedInvitationId!, c.masterListingId!).catch((e) => this.logger.warn(e));
      sent += 1;
    }
    return sent;
  }

  /** Unclaimed at pickup start → the host, with Release to everyone. Once. Never releases. */
  async sweepUnclaimedAlerts(now: Date = new Date()): Promise<number> {
    const due = await this.prisma.consolidatedCollection.findMany({
      where: { ...UNCLAIMED_EXCLUSIVE, unclaimedHostAlertAt: null, pickupStartAt: { lte: now } },
      select: { id: true, acceptedInvitationId: true },
      take: BATCH,
    });
    let sent = 0;
    for (const c of due) {
      const stamped = await this.prisma.consolidatedCollection.updateMany({
        where: { id: c.id, ...UNCLAIMED_EXCLUSIVE, unclaimedHostAlertAt: null },
        data: { unclaimedHostAlertAt: now },
      });
      if (stamped.count === 0) continue;
      await this.notifier.charityNotClaimed(c.id, c.acceptedInvitationId!).catch((e) => this.logger.warn(e));
      sent += 1;
    }
    return sent;
  }
}
