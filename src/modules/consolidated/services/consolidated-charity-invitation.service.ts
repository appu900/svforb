import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  ClaimStatus, ConsolidatedCollectionStatus, ConsolidatedInvitationClosedReason,
  ConsolidatedInvitationStatus, ConsolidatedOpenToAllReason, ConsolidatedPreferredStatus, OrgRole, Prisma,
  SiteRole,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { preferredError } from '../consolidated.errors';
import {
  AuditActor, CONSOLIDATED_ACTION, ConsolidatedAction, ConsolidatedAuditService, RequestContext,
} from './consolidated-audit.service';
import { loadChilledFoodAnswerContext } from './consolidated-charity-ref';
import { ConsolidatedExclusiveService } from './consolidated-exclusive.service';
import { ConsolidatedNotifierService } from './consolidated-notifier.service';
import {
  ClosedForAcceptReason, DECLINER_STATUSES, OPEN_INVITATION_STATUSES, OfferStage, acceptBlockedReason,
  countsAsAsked, deriveOfferStage, listByAt, withdrawOutcome,
} from './consolidated-preferred';
import { ConsolidatedPreferredService, PRE_PUBLISH_STATUSES } from './consolidated-preferred.service';
import { PreferredOutbox } from './preferred-outbox';

type Tx = Prisma.TransactionClient;

/** "Open" in the charity's list: the collection isn't claimed or closed yet (§9.5). */
const SETTLED_STATUSES: ConsolidatedCollectionStatus[] = [
  ConsolidatedCollectionStatus.CLAIMED,
  ConsolidatedCollectionStatus.AWAITING_ITEM_CHECK,
  ConsolidatedCollectionStatus.COMPLETED,
  ConsolidatedCollectionStatus.CANCELLED,
  ConsolidatedCollectionStatus.EXPIRED,
];

const invitationInclude = {
  collection: {
    select: {
      id: true, status: true, collectorMode: true, preferredStatus: true, masterListingId: true,
      exclusiveReleasedAt: true, invitationRound: true, acceptedInvitationId: true,
      pickupStartAt: true, pickupEndAt: true, timezone: true, pointName: true, pointAddress: true,
      participatingSiteIds: true, reopenedUntil: true, submissionsCloseAt: true,
      group: { select: { organisation: { select: { name: true } } } },
    },
  },
} satisfies Prisma.ConsolidatedCharityInvitationInclude;

type InvitationWithCollection = Prisma.ConsolidatedCharityInvitationGetPayload<{ include: typeof invitationInclude }>;

/** Everything else on the collection the detail needs, loaded once per page. */
interface Siblings {
  id: number;
  collectionId: number;
  round: number;
  charityOrgId: number;
  status: ConsolidatedInvitationStatus;
  closedReason: ConsolidatedInvitationClosedReason | null;
}

/** SPEC §9.5 invitation payload. Never outlet names: the host org and a site count only. */
export interface InvitationView {
  id: number;
  status: ConsolidatedInvitationStatus;
  closedReason: ConsolidatedInvitationClosedReason | null;
  hostName: string;
  pickupStartAt: Date;
  pickupEndAt: Date;
  timezone: string;
  point: { name: string; address: string };
  siteCount: number;
  listByAt: Date;
  otherCharitiesAsked: number;
  stage: OfferStage;
  listingId: number | null;
  claimId: number | null;
  /** The charity's claim on this collection: PENDING / CONFIRMED until picked up, then COLLECTED. */
  claimStatus: ClaimStatus | null;
  replacedByInvitationId: number | null;
  canAccept: boolean;
  canDecline: boolean;
  canWithdraw: boolean;
}

/** Who may act for which invitations: their charity org's admins, and the site's admins and staff. */
interface CharityScope {
  orgIds: number[];
  siteIds: number[];
}

/**
 * The charity's side of Preferred charities (SPEC §7.3, §9.5): the invitation
 * list and detail, and accept / decline / withdraw (BR5, BR8, BR9).
 */
@Injectable()
export class ConsolidatedCharityInvitationService {
  private readonly logger = new Logger(ConsolidatedCharityInvitationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: ConsolidatedAuditService,
    private readonly notifier: ConsolidatedNotifierService,
    private readonly preferred: ConsolidatedPreferredService,
    private readonly exclusive: ConsolidatedExclusiveService,
  ) {}

  // ─── Access ────────────────────────────────────────────────────────────────

  private async scope(caller: Jwtpayload): Promise<CharityScope> {
    const ctx = await loadChilledFoodAnswerContext(this.prisma, caller.sub);
    const orgIds = [...ctx.orgRoles]
      .filter(([, role]) => role === OrgRole.SUPER_ADMIN || role === OrgRole.ORG_ADMIN)
      .map(([id]) => id);
    const siteIds = [...ctx.siteRoles]
      .filter(([, role]) => role === SiteRole.SITE_ADMIN || role === SiteRole.STAFF)
      .map(([id]) => id);
    return { orgIds, siteIds };
  }

  private scopeWhere(scope: CharityScope): Prisma.ConsolidatedCharityInvitationWhereInput {
    return { OR: [{ charityOrgId: { in: scope.orgIds } }, { charitySiteId: { in: scope.siteIds } }] };
  }

  /** 404 when it doesn't exist, 403 PC_NOT_YOUR_INVITATION when it isn't the caller's. */
  private async assertMine(caller: Jwtpayload, invitationId: number): Promise<void> {
    const inv = await this.prisma.consolidatedCharityInvitation.findUnique({
      where: { id: invitationId },
      select: { charityOrgId: true, charitySiteId: true },
    });
    if (!inv) throw new NotFoundException('Invitation not found.');
    const scope = await this.scope(caller);
    if (!scope.orgIds.includes(inv.charityOrgId) && !scope.siteIds.includes(inv.charitySiteId)) {
      throw preferredError('PC_NOT_YOUR_INVITATION', 'This invitation is for another charity.');
    }
  }

  // ─── Read ──────────────────────────────────────────────────────────────────

  /** `open` (default): PENDING/ACCEPTED whose collection isn't claimed or closed. Newest pickup first. */
  async list(caller: Jwtpayload, status: 'open' | 'all' = 'open') {
    const scope = await this.scope(caller);
    if (!scope.orgIds.length && !scope.siteIds.length) return { items: [], pendingCount: 0 };

    const openWhere: Prisma.ConsolidatedCharityInvitationWhereInput = {
      status: { in: OPEN_INVITATION_STATUSES },
      collection: { status: { notIn: SETTLED_STATUSES } },
    };
    const [rows, pendingCount] = await Promise.all([
      this.prisma.consolidatedCharityInvitation.findMany({
        where: { AND: [this.scopeWhere(scope), status === 'all' ? {} : openWhere] },
        include: invitationInclude,
        orderBy: [{ collection: { pickupStartAt: 'desc' } }, { id: 'desc' }],
        take: 200,
      }),
      this.prisma.consolidatedCharityInvitation.count({
        where: {
          AND: [
            this.scopeWhere(scope),
            { status: ConsolidatedInvitationStatus.PENDING, collection: { status: { notIn: SETTLED_STATUSES } } },
          ],
        },
      }),
    ]);
    return { items: await this.views(rows), pendingCount };
  }

  async detail(caller: Jwtpayload, invitationId: number): Promise<InvitationView> {
    await this.assertMine(caller, invitationId);
    return this.viewOf(invitationId);
  }

  private async viewOf(invitationId: number, db: Tx | PrismaService = this.prisma): Promise<InvitationView> {
    const row = await db.consolidatedCharityInvitation.findUniqueOrThrow({
      where: { id: invitationId },
      include: invitationInclude,
    });
    const [view] = await this.views([row], db);
    return view;
  }

  /** One query each for siblings and claims, however many invitations (no N+1). */
  private async views(rows: InvitationWithCollection[], db: Tx | PrismaService = this.prisma): Promise<InvitationView[]> {
    if (!rows.length) return [];
    const collectionIds = [...new Set(rows.map((r) => r.collectionId))];
    const listingIds = [...new Set(rows.map((r) => r.collection.masterListingId).filter((id): id is number => id !== null))];
    const orgIds = [...new Set(rows.map((r) => r.charityOrgId))];

    const [siblings, claims] = await Promise.all([
      db.consolidatedCharityInvitation.findMany({
        where: { collectionId: { in: collectionIds } },
        select: { id: true, collectionId: true, round: true, charityOrgId: true, status: true, closedReason: true },
      }),
      listingIds.length
        ? db.foodClaim.findMany({
            where: { listingId: { in: listingIds }, claimantOrgId: { in: orgIds }, status: { not: ClaimStatus.CANCELLED } },
            select: { id: true, listingId: true, claimantOrgId: true, status: true },
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([] as { id: number; listingId: number; claimantOrgId: number | null; status: ClaimStatus }[]),
    ]);

    const byCollection = new Map<number, Siblings[]>();
    for (const s of siblings) byCollection.set(s.collectionId, [...(byCollection.get(s.collectionId) ?? []), s]);

    return rows.map((inv) => buildInvitationView(inv, byCollection.get(inv.collectionId) ?? [], claims, new Date()));
  }

  // ─── Accept (BR5, AC5) ─────────────────────────────────────────────────────

  async accept(caller: Jwtpayload, invitationId: number, req?: RequestContext): Promise<InvitationView> {
    await this.assertMine(caller, invitationId);
    const actor = await this.audit.actorFrom(caller, req);
    const outbox = new PreferredOutbox();
    const now = new Date();

    let closed: { reason: ClosedForAcceptReason; listingId: number | null } | null = null;
    try {
      closed = await this.prisma.$transaction(async (tx) => {
        const inv = await this.lockedInvitation(tx, invitationId);
        const c = inv.collection;

        const blocked = acceptBlockedReason({ invitation: inv, collection: c });
        if (blocked) return { reason: blocked, listingId: await this.visibleListing(tx, blocked, inv) };

        // BR7: the list-by time passed before the sweep ran → the fallback, then 409.
        if (listByAt(c) <= now) {
          await this.preferred.openToAll(tx, c.id, ConsolidatedOpenToAllReason.LIST_BY_TIME, outbox, actor, now);
          return { reason: 'OPENED_TO_ALL' as const, listingId: await this.visibleListing(tx, 'OPENED_TO_ALL', inv) };
        }

        const won = await tx.consolidatedCharityInvitation.updateMany({
          where: { id: inv.id, status: ConsolidatedInvitationStatus.PENDING },
          data: { status: ConsolidatedInvitationStatus.ACCEPTED, respondedAt: now },
        });
        if (won.count === 0) return { reason: 'ANOTHER_ACCEPTED' as const, listingId: null };

        // acceptedInvitationId is @unique: the backstop if two transactions get here (P2002).
        await tx.consolidatedCollection.update({
          where: { id: c.id },
          data: { preferredStatus: ConsolidatedPreferredStatus.ACCEPTED, acceptedInvitationId: inv.id },
        });

        // BR6: the rest of this round close, and are told.
        const others = await tx.consolidatedCharityInvitation.findMany({
          where: { collectionId: c.id, round: c.invitationRound, status: ConsolidatedInvitationStatus.PENDING, id: { not: inv.id } },
          select: { id: true },
        });
        if (others.length) {
          await tx.consolidatedCharityInvitation.updateMany({
            where: { id: { in: others.map((o) => o.id) } },
            data: {
              status: ConsolidatedInvitationStatus.CLOSED,
              closedReason: ConsolidatedInvitationClosedReason.ANOTHER_ACCEPTED,
              closedAt: now,
            },
          });
        }

        await this.logReply(tx, actor, inv, CONSOLIDATED_ACTION.INVITATION_ACCEPTED, `${inv.charityOrg.name} will collect.`);
        outbox.add('charityAccepted', () => this.notifier.charityAccepted(inv.id));
        if (others.length) {
          const ids = others.map((o) => o.id);
          outbox.add('invitationClosed', () => this.notifier.invitationClosed(ids, 'ANOTHER_ACCEPTED'));
        }
        return null;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        closed = { reason: 'ANOTHER_ACCEPTED', listingId: null };
      } else {
        throw err;
      }
    }

    await outbox.flush(this.logger);
    if (closed) throw closedError(closed.reason, closed.listingId);
    return this.viewOf(invitationId);
  }

  // ─── Decline (BR8, AC7) ────────────────────────────────────────────────────

  async decline(caller: Jwtpayload, invitationId: number, req?: RequestContext): Promise<InvitationView> {
    await this.assertMine(caller, invitationId);
    const actor = await this.audit.actorFrom(caller, req);
    const outbox = new PreferredOutbox();
    const now = new Date();

    const closed = await this.prisma.$transaction(async (tx) => {
      const inv = await this.lockedInvitation(tx, invitationId);
      if (inv.status === ConsolidatedInvitationStatus.DECLINED) return null; // a repeat tap
      const blocked = acceptBlockedReason({ invitation: inv, collection: inv.collection });
      if (blocked) return { reason: blocked, listingId: await this.visibleListing(tx, blocked, inv) };

      await tx.consolidatedCharityInvitation.update({
        where: { id: inv.id },
        data: { status: ConsolidatedInvitationStatus.DECLINED, respondedAt: now },
      });
      await this.logReply(tx, actor, inv, CONSOLIDATED_ACTION.INVITATION_DECLINED, `${inv.charityOrg.name} can't collect.`);

      // The last one to say no: fall back now (AC7). Otherwise the host hears about this one.
      const fellBack = await this.preferred.fallbackIfNobodyLeft(
        tx, inv.collectionId, outbox, actor, now, ConsolidatedOpenToAllReason.ALL_DECLINED,
      );
      if (!fellBack) outbox.add('charityDeclined', () => this.notifier.charityDeclined(inv.id));
      return null;
    });

    await outbox.flush(this.logger);
    if (closed) throw closedError(closed.reason, closed.listingId);
    return this.viewOf(invitationId);
  }

  // ─── Withdraw (BR9, X2) ────────────────────────────────────────────────────

  async withdraw(caller: Jwtpayload, invitationId: number, req?: RequestContext): Promise<InvitationView> {
    await this.assertMine(caller, invitationId);
    const actor = await this.audit.actorFrom(caller, req);
    const outbox = new PreferredOutbox();
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const inv = await this.lockedInvitation(tx, invitationId);
      const c = inv.collection;
      if (inv.status === ConsolidatedInvitationStatus.WITHDRAWN) return; // a repeat tap
      if (inv.status !== ConsolidatedInvitationStatus.ACCEPTED || c.acceptedInvitationId !== inv.id) {
        throw preferredError('PC_LOCKED', 'You can only withdraw from a collection you said you’d do.');
      }
      if (SETTLED_STATUSES.includes(c.status)) {
        throw preferredError('PC_LOCKED', 'You’ve already claimed this collection. Cancel the claim instead.');
      }

      await tx.consolidatedCharityInvitation.update({
        where: { id: inv.id },
        data: { status: ConsolidatedInvitationStatus.WITHDRAWN, respondedAt: now },
      });
      await this.logReply(tx, actor, inv, CONSOLIDATED_ACTION.INVITATION_WITHDRAWN, `${inv.charityOrg.name} can no longer collect.`);

      const round = await tx.consolidatedCharityInvitation.findMany({
        where: { collectionId: c.id },
        select: { round: true, charityOrgId: true, status: true, closedReason: true },
      });
      const declinedOrgs = new Set(
        round.filter((r) => DECLINER_STATUSES.includes(r.status)).map((r) => r.charityOrgId),
      );
      declinedOrgs.add(inv.charityOrgId);
      const reinvitable = round.some(
        (r) =>
          r.round === c.invitationRound &&
          r.status === ConsolidatedInvitationStatus.CLOSED &&
          r.closedReason === ConsolidatedInvitationClosedReason.ANOTHER_ACCEPTED &&
          !declinedOrgs.has(r.charityOrgId),
      );

      const outcome = withdrawOutcome({
        published: c.masterListingId !== null,
        pastListBy: listByAt(c) <= now,
        reinvitable,
      });

      if (outcome === 'RELEASE') {
        // X2: it was published for them; they said they aren't coming, so it opens now.
        await this.exclusive.releaseInTx(tx, c.id, 'CHARITY_WITHDREW', outbox, actor, now);
        return;
      }
      if (outcome === 'REINVITE') {
        await tx.consolidatedCollection.update({
          where: { id: c.id },
          data: { preferredStatus: ConsolidatedPreferredStatus.WAITING, acceptedInvitationId: null },
        });
        const reopened = await this.preferred.reopenAnotherAccepted(tx, c.id, c.invitationRound, declinedOrgs, now);
        await this.audit.log(tx, actor, {
          organisationId: c.organisationId,
          action: CONSOLIDATED_ACTION.INVITATION_REINVITED,
          entityType: 'ConsolidatedCollection',
          entityId: c.id,
          entityLabel: c.group.name,
          newValue: { invitationIds: reopened },
          summary: 'Asked the other preferred charities again.',
        });
        outbox.add('pickupInvitation', () => this.notifier.pickupInvitation(reopened, 'NEW'));
        outbox.add('charityWithdrawn', () => this.notifier.charityWithdrawn(inv.id, true));
        return;
      }
      // FALLBACK: past the list-by time, or nobody left to ask.
      await this.preferred.openToAll(tx, c.id, ConsolidatedOpenToAllReason.CHARITY_WITHDREW, outbox, actor, now);
      outbox.add('charityWithdrawn', () => this.notifier.charityWithdrawn(inv.id, false));
    });

    await outbox.flush(this.logger);
    return this.viewOf(invitationId);
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────

  /** Locks the collection row (BR5), then reads the invitation and collection under it. */
  private async lockedInvitation(tx: Tx, invitationId: number) {
    const head = await tx.consolidatedCharityInvitation.findUniqueOrThrow({
      where: { id: invitationId },
      select: { collectionId: true },
    });
    await this.preferred.lockCollection(tx, head.collectionId);
    return tx.consolidatedCharityInvitation.findUniqueOrThrow({
      where: { id: invitationId },
      include: {
        charityOrg: { select: { name: true } },
        collection: {
          select: {
            id: true, organisationId: true, status: true, collectorMode: true, preferredStatus: true,
            masterListingId: true, invitationRound: true, acceptedInvitationId: true,
            reopenedUntil: true, submissionsCloseAt: true, group: { select: { name: true } },
          },
        },
      },
    });
  }

  /** The 409 carries the listing only when it is open to them (X3: never to a decliner). */
  /** §9.5: the listing is shown once open to all, never to a decliner organisation (X3). */
  private async visibleListing(
    tx: Tx,
    reason: ClosedForAcceptReason,
    inv: { collectionId: number; charityOrgId: number; collection: { masterListingId: number | null } },
  ): Promise<number | null> {
    const listingId = inv.collection.masterListingId;
    if (reason !== 'OPENED_TO_ALL' || listingId === null) return null;
    const declined = await tx.consolidatedCharityInvitation.findFirst({
      where: { collectionId: inv.collectionId, charityOrgId: inv.charityOrgId, status: { in: DECLINER_STATUSES } },
      select: { id: true },
    });
    return declined ? null : listingId;
  }

  private logReply(
    tx: Tx,
    actor: AuditActor,
    inv: { id: number; charityOrgId: number; charitySiteId: number; collection: { id: number; organisationId: number; group: { name: string } } },
    action: ConsolidatedAction,
    summary: string,
  ) {
    return this.audit.log(tx, actor, {
      organisationId: inv.collection.organisationId,
      action,
      entityType: 'ConsolidatedCollection',
      entityId: inv.collection.id,
      entityLabel: inv.collection.group.name,
      newValue: { invitationId: inv.id, charityOrgId: inv.charityOrgId, charitySiteId: inv.charitySiteId },
      summary,
    });
  }
}

/** SPEC §9.5 409 body. */
export function closedError(reason: ClosedForAcceptReason, listingId: number | null): ConflictException {
  const message: Record<ClosedForAcceptReason, string> = {
    ANOTHER_ACCEPTED: 'Another charity is collecting this time',
    OPENED_TO_ALL: 'This collection is now open to all nearby charities',
    REISSUED: 'The details changed. See the new invitation.',
    CANCELLED: 'This invitation is no longer open.',
  };
  return preferredError('PC_INVITATION_CLOSED', message[reason], {
    reason,
    ...(listingId !== null ? { listingId } : {}),
  }) as ConflictException;
}

/** Pure: one invitation's §9.5 payload from its collection's invitations and claims. */
export function buildInvitationView(
  inv: InvitationWithCollection,
  siblings: Siblings[],
  claims: { id: number; listingId: number; claimantOrgId: number | null; status?: ClaimStatus }[],
  now: Date,
): InvitationView {
  const c = inv.collection;
  const stage = deriveOfferStage(c);
  const sameRound = siblings.filter((s) => s.round === inv.round && s.id !== inv.id);
  const declined = siblings.some((s) => s.charityOrgId === inv.charityOrgId && DECLINER_STATUSES.includes(s.status));
  const claim = c.masterListingId !== null
    ? claims.find((cl) => cl.listingId === c.masterListingId && cl.claimantOrgId === inv.charityOrgId)
    : undefined;

  let listingId: number | null = null;
  if (c.masterListingId !== null && !declined) {
    if (stage === 'EXCLUSIVE' && c.acceptedInvitationId === inv.id) listingId = c.masterListingId;
    if (stage === 'OPENED_TO_ALL') listingId = c.masterListingId;
    if (claim) listingId = c.masterListingId;
  }

  const replacement =
    inv.closedReason === ConsolidatedInvitationClosedReason.REISSUED
      ? siblings
          .filter((s) => s.charityOrgId === inv.charityOrgId && s.round > inv.round)
          .sort((a, b) => b.round - a.round)[0]
      : undefined;

  const listBy = listByAt(c);
  const answerable =
    inv.status === ConsolidatedInvitationStatus.PENDING &&
    acceptBlockedReason({ invitation: inv, collection: c }) === null &&
    listBy > now;

  return {
    id: inv.id,
    status: inv.status,
    closedReason: inv.closedReason,
    hostName: c.group.organisation.name,
    pickupStartAt: c.pickupStartAt,
    pickupEndAt: c.pickupEndAt,
    timezone: c.timezone,
    point: { name: c.pointName, address: c.pointAddress },
    siteCount: c.participatingSiteIds.length,
    listByAt: listBy,
    otherCharitiesAsked: sameRound.filter(countsAsAsked).length,
    stage,
    listingId,
    claimId: claim?.id ?? null,
    claimStatus: claim?.status ?? null,
    replacedByInvitationId: replacement?.id ?? null,
    canAccept: answerable,
    canDecline: answerable,
    canWithdraw:
      inv.status === ConsolidatedInvitationStatus.ACCEPTED &&
      c.acceptedInvitationId === inv.id &&
      !claim &&
      (PRE_PUBLISH_STATUSES.includes(c.status) || c.status === ConsolidatedCollectionStatus.PUBLISHED),
  };
}
