import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException,
} from '@nestjs/common';
import {
  ClaimKind, ClaimMode, ClaimStatus, ConsolidatedCollectionStatus,
  ConsolidatedContributionStatus, ConsolidatedDeclarationType, ConsolidatedItemOutcome,
  ConsolidatedProblemReason, ConsolidatedProblemStatus,
  ConsolidatedRejectionReason, ListingStatus, Prisma, RecoveryPathway,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { FoodListingCacheManager } from '../../foodlisting/cache/food.listing.cache';
import { EmailQueueService } from '../../notifications/queues/email.queue.service';
import { S3Service } from '../../../uploads/s3/s3.service';
import {
  COLLECTION_PROBLEM_EMAIL, DECLARATIONS, MAX_PROBLEM_PHOTOS,
} from '../consolidated.constants';
import { CONSOLIDATED_ERROR } from '../consolidated.errors';
import { ReportProblemDto, SubmitItemCheckDto } from '../dto/item-check.dto';
import { ConsolidatedAccessService } from './consolidated-access.service';
import { CONSOLIDATED_ACTION, ConsolidatedAuditService, RequestContext } from './consolidated-audit.service';
import {
  outcomeFor, totalsReconcile, validateItemCheck,
} from './consolidated-item-check';
import { ConsolidatedNotifierService } from './consolidated-notifier.service';

/** Floating-point kilograms never land exactly; this is the tolerance. */
const EPSILON = 0.001;

/** How each reason reads in the email to support. */
const PROBLEM_REASON_LABEL: Record<ConsolidatedProblemReason, string> = {
  FOOD_NOT_SUITABLE: "Food isn't safe or good enough",
  FOOD_NOT_THERE: "Food wasn't there",
  NO_ACCESS: "Couldn't get to the pickup point",
  OTHER: 'Something else',
};

/**
 * What the charity actually took, and turning that into each site's impact.
 *
 * This is the only place redistributed food is created. Publishing an offer
 * proves nothing was collected, and the master claim is a presentation layer —
 * the per-site allocation claims written here are what every report counts
 * (R19).
 */
@Injectable()
export class ConsolidatedCompletionService {
  private readonly logger = new Logger(ConsolidatedCompletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ConsolidatedAccessService,
    private readonly audit: ConsolidatedAuditService,
    private readonly notifier: ConsolidatedNotifierService,
    private readonly cache: FoodListingCacheManager,
    private readonly email: EmailQueueService,
    private readonly s3: S3Service,
  ) {}

  // ─── B10.1 What the charity is asked to confirm ────────────────────────────

  async itemCheck(caller: Jwtpayload, claimId: number) {
    const claim = await this.access.assertCharityOwnsClaim(caller, claimId);

    const collection = await this.prisma.consolidatedCollection.findFirst({
      where: { masterListingId: claim.listingId },
      include: { items: true },
    });
    if (!collection) throw new NotFoundException('Collection not found.');

    const masterItems = await this.prisma.foodItem.findMany({
      where: { listingId: claim.listingId },
      orderBy: { id: 'asc' },
    });
    const listing = await this.prisma.foodListing.findUniqueOrThrow({
      where: { id: claim.listingId },
      select: {
        needsRefrigeration: true, needsAmbient: true, needsFreezer: true,
        needsHot: true, needsReheating: true, allergens: true,
      },
    });

    const byMasterItem = new Map(
      collection.items.filter((i) => i.masterFoodItemId).map((i) => [i.masterFoodItemId!, i]),
    );

    const pendingChange = await this.prisma.consolidatedChange.findFirst({
      where: { collectionId: collection.id, isMaterial: true, acknowledgedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true, summary: true },
    });

    const problemReport = await this.openSupportReport(collection.id);

    return {
      claimId,
      pickup: {
        pointName: collection.pointName,
        address: collection.pointAddress,
        start: collection.pickupStartAt,
        end: collection.pickupEndAt,
      },
      // Deliberately no site information: the charity confirms food, not outlets.
      items: masterItems.map((item) => ({
        masterFoodItemId: item.id,
        name: item.name,
        category: item.category,
        quantityDescription: item.quantityDescription,
        qtyKg: byMasterItem.get(item.id)?.verifiedQtyKg ?? item.totalQtyKg,
      })),
      storage: listing,
      allergens: listing.allergens,
      declaration: DECLARATIONS.CHARITY,
      rejectionReasons: Object.values(ConsolidatedRejectionReason),
      pendingChange: pendingChange ?? null,
      // Support is settling this collection: the app shows "Problem reported" instead of Confirm.
      problemReport,
      alreadyCompleted: collection.status === ConsolidatedCollectionStatus.COMPLETED,
    };
  }

  // ─── B10.2 Recording it ────────────────────────────────────────────────────

  async submitItemCheck(
    caller: Jwtpayload, claimId: number, dto: SubmitItemCheckDto, req?: RequestContext,
  ) {
    const claim = await this.access.assertCharityOwnsClaim(caller, claimId);

    const collection = await this.prisma.consolidatedCollection.findFirst({
      where: { masterListingId: claim.listingId },
      include: {
        items: true,
        contributions: {
          include: { site: { select: { id: true, name: true, organisationName: true } } },
        },
        group: { select: { name: true } },
      },
    });
    if (!collection) throw new NotFoundException('Collection not found.');

    if (collection.status === ConsolidatedCollectionStatus.COMPLETED) {
      throw new ConflictException('This collection has already been confirmed.');
    }
    const open = [
      ConsolidatedCollectionStatus.CLAIMED,
      ConsolidatedCollectionStatus.AWAITING_ITEM_CHECK,
    ] as ConsolidatedCollectionStatus[];
    if (!open.includes(collection.status)) {
      throw new ConflictException(`This collection is ${collection.status.toLowerCase()}.`);
    }

    // A change the charity has not seen must not be quietly signed off by
    // confirming the food they expected rather than the food that is there.
    const unacknowledged = await this.prisma.consolidatedChange.findFirst({
      where: { collectionId: collection.id, isMaterial: true, acknowledgedAt: null },
      select: { id: true },
    });
    if (unacknowledged) {
      throw new ConflictException({
        error: CONSOLIDATED_ERROR.CHANGE_NEEDS_ACKNOWLEDGEMENT,
        message: 'Please review the pickup change first.',
        changeId: unacknowledged.id,
      });
    }

    if (await this.openSupportReport(collection.id)) {
      throw new ConflictException(
        'Saveful support is looking into the problem you reported. They will update this collection.',
      );
    }

    if (!dto.declaration?.accepted || dto.declaration.version !== DECLARATIONS.CHARITY.version) {
      throw new BadRequestException('You must accept the collection declaration to continue.');
    }

    const ledgerByMasterItem = new Map(
      collection.items.filter((i) => i.masterFoodItemId).map((i) => [i.masterFoodItemId!, i]),
    );
    validateItemCheck(
      dto.items,
      [...ledgerByMasterItem.entries()].map(([masterFoodItemId, l]) => ({
        masterFoodItemId,
        verifiedQtyKg: l.verifiedQtyKg ?? 0,
      })),
    );

    const actor = await this.audit.actorFrom(caller, req);
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      // Same lock the claim path takes, so two devices cannot both complete.
      await tx.$executeRaw`SELECT id FROM food_listings WHERE id = ${claim.listingId} FOR UPDATE`;

      const accepted = new Map<number, number>();

      for (const line of dto.items) {
        const ledger = ledgerByMasterItem.get(line.masterFoodItemId)!;
        await tx.consolidatedItem.update({
          where: { id: ledger.id },
          data: {
            acceptedQtyKg: line.acceptedQtyKg,
            rejectedQtyKg: line.rejectedQtyKg,
            unavailableQtyKg: line.unavailableQtyKg,
            rejectionReason: line.rejectionReason ?? null,
            rejectionNote: line.rejectionNote ?? null,
            outcome: outcomeFor(line, ledger.verifiedQtyKg ?? 0),
          },
        });
        accepted.set(
          ledger.contributionId,
          (accepted.get(ledger.contributionId) ?? 0) + line.acceptedQtyKg,
        );
        // The charity's own history should show what they took, not what was offered.
        await tx.claimItem.updateMany({
          where: { claimId, foodItemId: line.masterFoodItemId },
          data: { qtyKg: line.acceptedQtyKg },
        });
      }

      if (claim.status !== ClaimStatus.COLLECTED) {
        await tx.foodClaim.update({
          where: { id: claimId },
          data: { status: ClaimStatus.COLLECTED, collectedAt: now },
        });
      }
      if (dto.rating !== undefined) {
        await tx.foodClaim.update({
          where: { id: claimId },
          data: { rating: dto.rating, ratingNote: dto.ratingNote ?? null },
        });
      }

      await tx.consolidatedDeclaration.create({
        data: {
          collectionId: collection.id,
          claimId,
          type: ConsolidatedDeclarationType.CHARITY,
          version: DECLARATIONS.CHARITY.version,
          textSnapshot: DECLARATIONS.CHARITY.text,
          userId: caller.sub,
          organisationId: caller.orgId!,
          ipAddress: req?.ip ?? null,
          userAgent: (req?.headers?.['user-agent'] as string) ?? null,
        },
      });

      const allocations = await this.writeAllocations(
        tx, collection, claim, accepted, now,
      );

      // If these three ever disagree, impact is wrong somewhere. Throwing
      // rolls the whole thing back rather than persisting a bad total.
      await this.assertInvariant(tx, claimId, collection.id, allocations.totalAccepted);

      await tx.consolidatedCollection.update({
        where: { id: collection.id },
        data: { status: ConsolidatedCollectionStatus.COMPLETED, completedAt: now },
      });

      await this.audit.log(tx, actor, {
        organisationId: collection.organisationId,
        action: CONSOLIDATED_ACTION.ITEM_CHECK_SUBMITTED,
        entityType: 'ConsolidatedCollection',
        entityId: collection.id,
        entityLabel: collection.group.name,
        newValue: {
          acceptedKg: allocations.totalAccepted,
          rejectedKg: dto.items.reduce((s, i) => s + i.rejectedQtyKg, 0),
          unavailableKg: dto.items.reduce((s, i) => s + i.unavailableQtyKg, 0),
          allocations: allocations.created,
        },
        summary:
          `Charity confirmed ${allocations.totalAccepted} kg accepted across ` +
          `${allocations.created} site(s).`,
      });

      return allocations;
    });

    await Promise.all([
      this.cache.invalidateAllNearby(),
      this.cache.invalidateRecentPage1(),
      this.cache.invalidateOrgPage1(collection.organisationId),
    ]).catch((e) => this.logger.warn(`Cache invalidation failed: ${e}`));

    await this.notifier.completed(collection.id).catch((e) => this.logger.warn(e));

    return {
      completed: true,
      acceptedKg: result.totalAccepted,
      allocationsCreated: result.created,
    };
  }

  // ─── B10.4 Reporting a problem ─────────────────────────────────────────────

  /**
   * The charity tells Saveful something was wrong with the pickup. Saved, then
   * emailed to support. With `supportHandles` (the default) the collection waits
   * for support; without, it's a note and the charity confirms as usual.
   */
  async reportProblem(
    caller: Jwtpayload,
    claimId: number,
    dto: ReportProblemDto,
    photos: Express.Multer.File[] = [],
    req?: RequestContext,
  ) {
    const claim = await this.access.assertCharityOwnsClaim(caller, claimId);

    const collection = await this.prisma.consolidatedCollection.findFirst({
      where: { masterListingId: claim.listingId },
      include: {
        items: { select: { verifiedQtyKg: true, masterFoodItemId: true, contributionId: true } },
        contributions: {
          select: { id: true, site: { select: { name: true, organisationName: true } } },
        },
        group: { select: { name: true } },
      },
    });
    if (!collection) throw new NotFoundException('Collection not found.');

    const open = [
      ConsolidatedCollectionStatus.CLAIMED,
      ConsolidatedCollectionStatus.AWAITING_ITEM_CHECK,
    ] as ConsolidatedCollectionStatus[];
    if (!open.includes(collection.status)) {
      throw new ConflictException(
        collection.status === ConsolidatedCollectionStatus.COMPLETED
          ? 'This collection has already been confirmed.'
          : `This collection is ${collection.status.toLowerCase()}.`,
      );
    }
    if (dto.supportHandles && (await this.openSupportReport(collection.id))) {
      throw new ConflictException('A problem has already been reported for this collection.');
    }
    if (photos.length > MAX_PROBLEM_PHOTOS) {
      throw new BadRequestException(`Attach up to ${MAX_PROBLEM_PHOTOS} photos.`);
    }
    if (photos.some((photo) => !photo.mimetype?.startsWith('image/'))) {
      throw new BadRequestException('Photos must be images.');
    }

    const photoUrls = await Promise.all(
      photos.map((photo) => this.s3.uploadFile(photo, 'consolidated/problem-reports')),
    );

    const actor = await this.audit.actorFrom(caller, req);
    const details = dto.details?.trim() || null;

    const report = await this.prisma.$transaction(async (tx) => {
      const created = await tx.consolidatedProblemReport.create({
        data: {
          collectionId: collection.id,
          claimId,
          organisationId: caller.orgId!,
          reportedByUserId: caller.sub,
          reason: dto.reason,
          details,
          photoUrls,
          supportHandles: dto.supportHandles,
        },
      });
      await this.audit.log(tx, actor, {
        organisationId: collection.organisationId,
        action: CONSOLIDATED_ACTION.PROBLEM_REPORTED,
        entityType: 'ConsolidatedCollection',
        entityId: collection.id,
        entityLabel: collection.group.name,
        newValue: { reportId: created.id, reason: dto.reason, supportHandles: dto.supportHandles },
        summary:
          `Charity reported a problem: ${PROBLEM_REASON_LABEL[dto.reason]}` +
          (dto.supportHandles ? ' (Saveful to update).' : ' (charity will confirm).'),
      });
      return created;
    });

    // The report is saved either way; a failed email is logged, not shown as a failed report.
    await this.emailProblem(collection, claim.listingId, claimId, report, caller).catch((e) =>
      this.logger.warn(`Problem report ${report.id} email failed: ${String(e)}`),
    );

    return {
      reportId: report.id,
      supportHandles: report.supportHandles,
      createdAt: report.createdAt,
    };
  }

  /** Everything support needs to act on a report, in the layout the email shows. */
  private async emailProblem(
    collection: {
      id: number;
      pointName: string;
      pointAddress: string;
      pickupStartAt: Date;
      pickupEndAt: Date;
      timezone: string;
      contactName: string;
      contactPhone: string;
      items: { verifiedQtyKg: number | null; masterFoodItemId: number | null; contributionId: number }[];
      contributions: { id: number; site: { name: string | null; organisationName: string | null } | null }[];
    },
    masterListingId: number,
    claimId: number,
    report: {
      id: number;
      reason: ConsolidatedProblemReason;
      details: string | null;
      photoUrls: string[];
      supportHandles: boolean;
      createdAt: Date;
    },
    caller: Jwtpayload,
  ) {
    const [org, user, masterItems] = await Promise.all([
      this.prisma.organisation.findUnique({ where: { id: caller.orgId! }, select: { name: true } }),
      this.prisma.user.findUnique({
        where: { id: caller.sub },
        select: { firstName: true, lastName: true, email: true, phoneNumber: true },
      }),
      this.prisma.foodItem.findMany({
        where: { listingId: masterListingId },
        orderBy: { id: 'asc' },
        select: { id: true, name: true, totalQtyKg: true },
      }),
    ]);

    const tz = collection.timezone || 'Australia/Melbourne';
    const day = (d: Date) =>
      new Intl.DateTimeFormat('en-AU', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' })
        .format(d)
        .replace(',', ''); // "Mon 30 Nov"
    const time = (d: Date) =>
      new Intl.DateTimeFormat('en-AU', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true })
        .format(d)
        .replace(/\s?([ap])\.?m\.?/i, ' $1m')
        .toLowerCase();
    const shortDay = new Intl.DateTimeFormat('en-AU', { timeZone: tz, day: 'numeric', month: 'short' }).format(
      collection.pickupStartAt,
    );

    const verifiedByMaster = new Map<number, number>();
    const kgByContribution = new Map<number, number>();
    for (const item of collection.items) {
      const kg = item.verifiedQtyKg ?? 0;
      if (item.masterFoodItemId) {
        verifiedByMaster.set(item.masterFoodItemId, (verifiedByMaster.get(item.masterFoodItemId) ?? 0) + kg);
      }
      kgByContribution.set(item.contributionId, (kgByContribution.get(item.contributionId) ?? 0) + kg);
    }
    const food = masterItems.map((item) => ({
      name: item.name,
      kg: verifiedByMaster.get(item.id) ?? item.totalQtyKg,
    }));
    const suppliers = collection.contributions
      .map((c) => ({
        name: c.site?.name || c.site?.organisationName || 'A site',
        kg: kgByContribution.get(c.id) ?? 0,
      }))
      .filter((s) => s.kg > 0);

    const frontend = (process.env.FRONTEND_URL || 'https://enterprise.saveful.app').replace(/\/$/, '');

    await this.email.sendCollectionProblem({
      to: COLLECTION_PROBLEM_EMAIL,
      reportId: report.id,
      charityName: org?.name ?? 'A charity',
      reporterName: [user?.firstName, user?.lastName].filter(Boolean).join(' ') || 'A team member',
      reporterEmail: user?.email ?? caller.email ?? null,
      reporterPhone: user?.phoneNumber ?? null,
      reportedAt: `${day(report.createdAt)}, ${time(report.createdAt)}`,
      pointName: collection.pointName,
      pointAddress: collection.pointAddress,
      pickupWhen: `${day(collection.pickupStartAt)}, ${time(collection.pickupStartAt)} – ${time(collection.pickupEndAt)}`,
      pickupDay: shortDay,
      reasonLabel: PROBLEM_REASON_LABEL[report.reason],
      details: report.details,
      photoUrls: report.photoUrls,
      food,
      totalKg: food.reduce((sum, f) => sum + f.kg, 0),
      suppliers,
      businessContact: [collection.contactName, collection.contactPhone].filter(Boolean).join(', ') || '—',
      statusLabel: report.supportHandles
        ? 'Problem reported, not counted as collected'
        : 'Problem noted, the charity will confirm the collection',
      openUrl: `${frontend}/admin/collections/${claimId}`,
    });
  }

  /** The open report support is settling, if any. A note-only report doesn't block anything. */
  private async openSupportReport(collectionId: number) {
    return this.prisma.consolidatedProblemReport.findFirst({
      where: { collectionId, status: ConsolidatedProblemStatus.OPEN, supportHandles: true },
      orderBy: { createdAt: 'desc' },
      select: { id: true, reason: true, createdAt: true },
    });
  }

  // ─── B10.3 Acknowledging a change ──────────────────────────────────────────

  async acknowledgeChange(
    caller: Jwtpayload, changeId: number, req?: RequestContext,
  ) {
    const change = await this.prisma.consolidatedChange.findUnique({
      where: { id: changeId },
      include: { collection: { select: { id: true, masterListingId: true, organisationId: true, groupId: true } } },
    });
    if (!change) throw new NotFoundException('Change not found.');
    if (!change.collection.masterListingId) throw new NotFoundException('Change not found.');

    const claim = await this.prisma.foodClaim.findFirst({
      where: {
        listingId: change.collection.masterListingId,
        claimantOrgId: caller.orgId,
        claimKind: ClaimKind.CONSOLIDATED_MASTER,
        status: { not: ClaimStatus.CANCELLED },
      },
      select: { id: true },
    });
    if (!claim) throw new NotFoundException('Change not found.');

    if (change.acknowledgedAt) return { acknowledged: true, alreadyDone: true };

    const actor = await this.audit.actorFrom(caller, req);

    await this.prisma.$transaction(async (tx) => {
      await tx.consolidatedChange.update({
        where: { id: changeId },
        data: { acknowledgedAt: new Date(), acknowledgedByUserId: caller.sub },
      });
      await this.audit.log(tx, actor, {
        organisationId: change.collection.organisationId,
        action: CONSOLIDATED_ACTION.CHANGE_ACKNOWLEDGED,
        entityType: 'ConsolidatedChange',
        entityId: changeId,
        summary: 'The charity acknowledged the change.',
      });
    });

    return { acknowledged: true, alreadyDone: false };
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  /**
   * One claim per contributing site, for exactly what that site's food came to.
   *
   * These carry the contribution listing's own enterprise snapshot, so each
   * site's impact lands in the group and territory it belonged to at the time.
   */
  private async writeAllocations(
    tx: Prisma.TransactionClient,
    collection: {
      id: number;
      contributions: {
        id: number;
        siteId: number;
        listingId: number | null;
        status: ConsolidatedContributionStatus;
      }[];
    },
    claim: { id: number; claimantOrgId: number; claimantSiteId: number | null },
    accepted: Map<number, number>,
    now: Date,
  ) {
    let created = 0;
    let totalAccepted = 0;

    for (const contribution of collection.contributions) {
      const acceptedKg = accepted.get(contribution.id) ?? 0;

      if (acceptedKg <= 0 || !contribution.listingId) {
        if (contribution.status !== ConsolidatedContributionStatus.CANCELLED) {
          await tx.consolidatedContribution.update({
            where: { id: contribution.id },
            data: { status: ConsolidatedContributionStatus.COMPLETED },
          });
        }
        if (contribution.listingId) {
          await tx.foodListing.update({
            where: { id: contribution.listingId },
            data: { status: ListingStatus.EXPIRED },
          });
        }
        continue;
      }

      const source = await tx.foodListing.findUniqueOrThrow({
        where: { id: contribution.listingId },
        select: {
          snapshotGroupId: true, snapshotClusterId: true, snapshotTerritoryId: true,
        },
      });

      const lines = await tx.consolidatedItem.findMany({
        where: { contributionId: contribution.id, acceptedQtyKg: { gt: 0 } },
        select: { sourceFoodItemId: true, acceptedQtyKg: true },
      });

      const allocation = await tx.foodClaim.create({
        data: {
          listingId: contribution.listingId,
          claimantOrgId: claim.claimantOrgId,
          claimantSiteId: claim.claimantSiteId,
          claimMode: ClaimMode.PARTIAL,
          status: ClaimStatus.COLLECTED,
          claimKind: ClaimKind.CONSOLIDATED_ALLOCATION,
          parentClaimId: claim.id,
          recoveryPathway: RecoveryPathway.FOOD_FOR_PEOPLE,
          confirmedAt: now,
          collectedAt: now,
          ...source,
          claimItems: {
            create: lines.map((l) => ({
              foodItemId: l.sourceFoodItemId,
              qtyKg: l.acceptedQtyKg ?? 0,
            })),
          },
        },
      });

      for (const line of lines) {
        await tx.foodItem.update({
          where: { id: line.sourceFoodItemId },
          data: { remainingQtyKg: { decrement: line.acceptedQtyKg ?? 0 } },
        });
      }
      await tx.foodListing.update({
        where: { id: contribution.listingId },
        data: {
          remainingQtyKg: { decrement: acceptedKg },
          status: ListingStatus.CLAIMED,
        },
      });

      await tx.consolidatedContribution.update({
        where: { id: contribution.id },
        data: {
          allocationClaimId: allocation.id,
          status: ConsolidatedContributionStatus.COMPLETED,
        },
      });

      await tx.listingActivity.create({
        data: {
          actorOrgId: claim.claimantOrgId,
          listingId: contribution.listingId,
          eventType: 'collected',
          message: `Collected: ${acceptedKg} kg accepted`,
        },
      });

      created += 1;
      totalAccepted += acceptedKg;
    }

    return { created, totalAccepted };
  }

  /**
   * Three totals that must agree: what the allocations say each site gave,
   * what the charity's claim says it took, and what the ledger recorded.
   */
  private async assertInvariant(
    tx: Prisma.TransactionClient,
    masterClaimId: number,
    collectionId: number,
    totalAccepted: number,
  ) {
    const [allocations, masterItems, ledger] = await Promise.all([
      tx.claimItem.aggregate({
        where: { claim: { parentClaimId: masterClaimId, claimKind: ClaimKind.CONSOLIDATED_ALLOCATION } },
        _sum: { qtyKg: true },
      }),
      tx.claimItem.aggregate({ where: { claimId: masterClaimId }, _sum: { qtyKg: true } }),
      tx.consolidatedItem.aggregate({
        where: { collectionId },
        _sum: { acceptedQtyKg: true },
      }),
    ]);

    const a = allocations._sum.qtyKg ?? 0;
    const m = masterItems._sum.qtyKg ?? 0;
    const l = ledger._sum.acceptedQtyKg ?? 0;

    if (!totalsReconcile(a, m, l) || Math.abs(a - totalAccepted) > EPSILON) {
      throw new ConflictException(
        `Collection totals do not reconcile (allocations ${a}, claim ${m}, ledger ${l}). ` +
          'Nothing was saved.',
      );
    }
  }
}
