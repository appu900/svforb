import { Injectable, Logger } from '@nestjs/common';
import {
  ConsolidatedCollectionStatus, ConsolidatedCollectorMode, ConsolidatedInvitationClosedReason,
  ConsolidatedInvitationStatus, ConsolidatedOpenToAllReason, ConsolidatedPreferredStatus, Prisma,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { MAX_PREFERRED_CHARITIES, PREFERRED_REMINDER_HOURS } from '../consolidated.constants';
import { preferredError } from '../consolidated.errors';
import {
  AuditActor, CONSOLIDATED_ACTION, ConsolidatedAuditService, SYSTEM_ACTOR,
} from './consolidated-audit.service';
import { CharityRef } from './consolidated-charity-ref';
import {
  CharityCandidate, CollectionPointLocation, ConsolidatedEligibilityService, toCharityRef,
} from './consolidated-eligibility';
import { ConsolidatedNotifierService } from './consolidated-notifier.service';
import {
  DECLINER_STATUSES, OPEN_INVITATION_STATUSES, deriveOfferStage, hostToldOfFallback, listByAt,
  preferredEditPolicy,
} from './consolidated-preferred';
import { PreferredOutbox } from './preferred-outbox';

type Tx = Prisma.TransactionClient;
type Db = PrismaService | Tx;

const HOUR_MS = 3_600_000;
const BATCH = 500;

/** Before publish: the only time invitations can change (X6). */
export const PRE_PUBLISH_STATUSES: ConsolidatedCollectionStatus[] = [
  ConsolidatedCollectionStatus.SCHEDULED,
  ConsolidatedCollectionStatus.OPEN,
  ConsolidatedCollectionStatus.SUBMISSIONS_CLOSED,
];

const FALLBACK_SUMMARY: Record<ConsolidatedOpenToAllReason, string> = {
  LIST_BY_TIME: 'No preferred charity accepted by the list-by time, so it is open to all nearby charities.',
  ALL_DECLINED: 'Every preferred charity said no, so it is open to all nearby charities.',
  HOST_OFFERED: 'Offered to all nearby charities.',
  CHARITY_WITHDREW: 'The accepted charity can no longer collect, so it is open to all nearby charities.',
  NONE_ELIGIBLE: 'None of the preferred charities can collect any more, so it is open to all nearby charities.',
};

/** What the host asked to change on one collection (SPEC §6.4). */
export interface PreferredEdit {
  /** Omitted: unchanged. */
  mode?: ConsolidatedCollectorMode;
  /** Omitted: unchanged. In the host's order. */
  siteIds?: number[];
  /** BR10: the date, pickup window or collection point changed. */
  detailsChanged: boolean;
  /** Charity-safe words for the "changed" push, e.g. "pickup is now 2–3 pm". */
  whatChanged?: string;
  /** Where the collection will be after this edit. */
  point: CollectionPointLocation;
}

type InvitationRow = Prisma.ConsolidatedCharityInvitationGetPayload<{
  include: { charityOrg: { select: { name: true } } };
}>;

/**
 * Everything that writes Preferred-charity state
 * (docs/preferred-charities/SPEC.md BR3–BR12, §6, §8, §10).
 *
 * Methods that take a transaction never push. They queue pushes on the
 * outbox the caller flushes after commit.
 */
@Injectable()
export class ConsolidatedPreferredService {
  private readonly logger = new Logger(ConsolidatedPreferredService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eligibility: ConsolidatedEligibilityService,
    private readonly audit: ConsolidatedAuditService,
    private readonly notifier: ConsolidatedNotifierService,
  ) {}

  // ─── Choosing charities (BR1–BR3) ──────────────────────────────────────────

  /** The checks that need no database. */
  assertSelectionShape(mode: ConsolidatedCollectorMode | undefined, siteIds: number[] | undefined): void {
    if (mode !== ConsolidatedCollectorMode.PREFERRED_FIRST) return;
    if (!siteIds || siteIds.length === 0) {
      throw preferredError('PC_CHARITIES_REQUIRED', 'Choose at least one charity.');
    }
    if (siteIds.length > MAX_PREFERRED_CHARITIES) {
      throw preferredError('PC_TOO_MANY_CHARITIES', `Choose up to ${MAX_PREFERRED_CHARITIES} charities.`);
    }
    if (new Set(siteIds).size !== siteIds.length) {
      throw preferredError('PC_DUPLICATE_CHARITY_ORG', 'Each charity can only be chosen once.');
    }
  }

  /**
   * BR1–BR3 for a choice the host made. Returns the charities in the host's
   * order. Nothing is checked for ANY_NEARBY.
   */
  async validateSelection(
    point: CollectionPointLocation,
    mode: ConsolidatedCollectorMode | undefined,
    siteIds: number[] | undefined,
    db: Db = this.prisma,
  ): Promise<CharityCandidate[]> {
    if (mode !== ConsolidatedCollectorMode.PREFERRED_FIRST) return [];
    this.assertSelectionShape(mode, siteIds);
    const checked = await this.eligibility.eligibleCharitySites(point, { siteIds }, db);

    const ineligible = checked.filter((c) => c.reason !== null);
    if (ineligible.length) {
      throw preferredError(
        'PC_CHARITY_NOT_ELIGIBLE',
        'Some charities can no longer collect from this collection point.',
        { siteIds: ineligible.map((c) => c.siteId) },
      );
    }
    // BR3 note: one site per charity organisation (X3 hides per organisation).
    const orgs = checked.map((c) => c.orgId);
    if (new Set(orgs).size !== orgs.length) {
      throw preferredError('PC_DUPLICATE_CHARITY_ORG', 'Choose only one site from each charity.');
    }
    return checked;
  }

  /**
   * BR12 / SPEC §9.2, §13.11: `true` remembers the list on the group; `false`
   * while saving with Preferred forgets it. Ignored for ANY_NEARBY.
   */
  rememberUpdate(
    mode: ConsolidatedCollectorMode | undefined,
    siteIds: number[] | undefined,
    remember: boolean | undefined,
  ): { preferredCharitySiteIds: number[] } | null {
    if (mode !== ConsolidatedCollectorMode.PREFERRED_FIRST || remember === undefined) return null;
    return { preferredCharitySiteIds: remember ? [...(siteIds ?? [])] : [] };
  }

  /** The sites of `siteIds` still eligible for `point`, in the same order (BR12 re-check). */
  async eligibleSubset(point: CollectionPointLocation, siteIds: number[], db: Db = this.prisma): Promise<number[]> {
    if (!siteIds.length) return [];
    const checked = await this.eligibility.eligibleCharitySites(point, { siteIds }, db);
    return onePerOrg(checked.filter((c) => c.reason === null)).map((c) => c.siteId);
  }

  /** CharityRef rows for a list of sites, distance from `point`, in the given order. */
  async charityRefs(point: CollectionPointLocation | null, siteIds: number[], db: Db = this.prisma): Promise<CharityRef[]> {
    if (!siteIds.length) return [];
    const rows = await this.eligibility.eligibleCharitySites(point ?? { lat: 0, lng: 0 }, { siteIds }, db);
    return rows
      .filter((c) => c.reason !== 'NOT_FOUND')
      .map((c) => {
        const ref = toCharityRef(c);
        return point ? ref : { ...ref, distanceKm: null };
      });
  }

  // ─── Invitations when a collection is created (BR4, AC4, AC12) ────────────

  /**
   * Creates round-1 invitations for newly generated PREFERRED_FIRST
   * collections, in the caller's transaction. Eligibility is checked again,
   * because a recurring schedule can generate a date long after the host chose
   * (ineligible charities are skipped and the host is told). No general
   * alert goes out (AC4).
   */
  async inviteForNewCollections(
    tx: Tx,
    collectionIds: number[],
    outbox: PreferredOutbox,
    actor: AuditActor = SYSTEM_ACTOR,
    now: Date = new Date(),
  ): Promise<number> {
    if (!collectionIds.length) return 0;
    const collections = await tx.consolidatedCollection.findMany({
      where: {
        id: { in: collectionIds },
        collectorMode: ConsolidatedCollectorMode.PREFERRED_FIRST,
        // Not yet invited: a second run finds nothing to do.
        preferredStatus: null,
      },
      select: {
        id: true, organisationId: true, invitationRound: true, preferredCharitySiteIds: true,
        pointLat: true, pointLng: true, reopenedUntil: true, submissionsCloseAt: true,
        group: { select: { name: true } },
      },
    });

    const checks = new Map<string, Promise<CharityCandidate[]>>();
    let invited = 0;

    for (const c of collections) {
      const key = `${c.pointLat},${c.pointLng}|${c.preferredCharitySiteIds.join(',')}`;
      if (!checks.has(key)) {
        checks.set(key, this.eligibility.eligibleCharitySites(
          { lat: c.pointLat, lng: c.pointLng }, { siteIds: c.preferredCharitySiteIds }, tx,
        ));
      }
      const checked = await checks.get(key)!;
      const ineligible = checked.filter((x) => x.reason !== null);
      const eligible = onePerOrg(checked.filter((x) => x.reason === null));

      await tx.consolidatedCollection.update({
        where: { id: c.id },
        data: {
          preferredStatus: ConsolidatedPreferredStatus.WAITING,
          preferredCharitySiteIds: eligible.map((x) => x.siteId),
        },
      });

      if (ineligible.length) {
        const names = ineligible.filter((x) => x.reason !== 'NOT_FOUND').map((x) => x.name);
        await this.audit.log(tx, actor, {
          organisationId: c.organisationId,
          action: CONSOLIDATED_ACTION.CHARITY_REMOVED,
          entityType: 'ConsolidatedCollection',
          entityId: c.id,
          entityLabel: c.group.name,
          newValue: { siteIds: ineligible.map((x) => x.siteId) },
          summary: `Did not ask ${names.join(', ') || 'a charity'}: they no longer collect from this point.`,
        });
        if (names.length) outbox.add('charitiesRemoved', () => this.notifier.charitiesRemoved(c.id, names));
      }

      if (listByAt(c) <= now) {
        // Created after its own list-by time: nobody would have time to answer.
        await this.openToAll(tx, c.id, ConsolidatedOpenToAllReason.LIST_BY_TIME, outbox, actor, now);
        continue;
      }
      if (!eligible.length) {
        await this.openToAll(tx, c.id, ConsolidatedOpenToAllReason.NONE_ELIGIBLE, outbox, actor, now);
        continue;
      }

      const created = await tx.consolidatedCharityInvitation.createManyAndReturn({
        data: eligible.map((x, i) => ({
          collectionId: c.id,
          round: c.invitationRound,
          charityOrgId: x.orgId,
          charitySiteId: x.siteId,
          rank: i + 1,
          sentAt: now,
        })),
        skipDuplicates: true,
        select: { id: true },
      });
      invited += created.length;

      await this.audit.log(tx, actor, {
        organisationId: c.organisationId,
        action: CONSOLIDATED_ACTION.INVITATION_SENT,
        entityType: 'ConsolidatedCollection',
        entityId: c.id,
        entityLabel: c.group.name,
        newValue: { round: c.invitationRound, siteIds: eligible.map((x) => x.siteId) },
        summary: `Asked ${eligible.map((x) => x.name).join(', ')} to collect.`,
      });

      const ids = created.map((x) => x.id);
      // AC4: every invited charity at once, and no nearby alert.
      if (ids.length) outbox.add('pickupInvitation', () => this.notifier.pickupInvitation(ids, 'NEW'));
    }
    return invited;
  }

  // ─── Opening to everyone (BR7, BR8, §8) ────────────────────────────────────

  /**
   * The fallback. Idempotent: the conditional update only moves a collection
   * still waiting (or accepted, before publish), so a second call does nothing
   * and sends nothing. Returns whether this call opened it.
   */
  async openToAll(
    tx: Tx,
    collectionId: number,
    reason: ConsolidatedOpenToAllReason,
    outbox: PreferredOutbox,
    actor: AuditActor = SYSTEM_ACTOR,
    now: Date = new Date(),
  ): Promise<boolean> {
    const moved = await tx.consolidatedCollection.updateMany({
      where: {
        id: collectionId,
        preferredStatus: { in: [ConsolidatedPreferredStatus.WAITING, ConsolidatedPreferredStatus.ACCEPTED] },
        // An exclusive publish is released, never opened (X2: releaseExclusive).
        masterListingId: null,
      },
      data: {
        preferredStatus: ConsolidatedPreferredStatus.OPENED_TO_ALL,
        openedToAllAt: now,
        openedToAllReason: reason,
        acceptedInvitationId: null,
      },
    });
    if (moved.count === 0) return false;

    const c = await tx.consolidatedCollection.findUniqueOrThrow({
      where: { id: collectionId },
      select: { organisationId: true, invitationRound: true, group: { select: { name: true } } },
    });
    const open = await tx.consolidatedCharityInvitation.findMany({
      where: { collectionId, round: c.invitationRound, status: { in: OPEN_INVITATION_STATUSES } },
      select: { id: true },
    });
    if (open.length) {
      await tx.consolidatedCharityInvitation.updateMany({
        where: { id: { in: open.map((i) => i.id) } },
        data: {
          status: ConsolidatedInvitationStatus.CLOSED,
          closedReason: ConsolidatedInvitationClosedReason.OPENED_TO_ALL,
          closedAt: now,
        },
      });
    }

    await this.audit.log(tx, actor, {
      organisationId: c.organisationId,
      action: CONSOLIDATED_ACTION.OPENED_TO_ALL,
      entityType: 'ConsolidatedCollection',
      entityId: collectionId,
      entityLabel: c.group.name,
      newValue: { preferredStatus: 'OPENED_TO_ALL', reason },
      summary: FALLBACK_SUMMARY[reason],
    });

    // SPEC §11: the host hears about a fallback it did not cause. Never on
    // CHARITY_WITHDREW (the withdrawal push says it) or HOST_OFFERED.
    if (hostToldOfFallback(reason)) {
      outbox.add('openedToAll', () => this.notifier.openedToAll(collectionId));
    }
    if (reason === ConsolidatedOpenToAllReason.HOST_OFFERED && open.length) {
      const ids = open.map((i) => i.id);
      outbox.add('invitationClosed', () => this.notifier.invitationClosed(ids, 'HOST_OFFERED'));
    }
    return true;
  }

  // ─── Cancellation (§8) ─────────────────────────────────────────────────────

  /** Every invited or accepted charity's invitation closes as CANCELLED, and they are told. */
  async closeForCancellation(
    tx: Tx,
    collectionIds: number[],
    outbox: PreferredOutbox,
    actor: AuditActor = SYSTEM_ACTOR,
    now: Date = new Date(),
  ): Promise<number> {
    if (!collectionIds.length) return 0;
    const open = await tx.consolidatedCharityInvitation.findMany({
      where: { collectionId: { in: collectionIds }, status: { in: OPEN_INVITATION_STATUSES } },
      select: { id: true, collectionId: true, collection: { select: { organisationId: true, group: { select: { name: true } } } } },
    });
    if (!open.length) return 0;

    await tx.consolidatedCharityInvitation.updateMany({
      where: { id: { in: open.map((i) => i.id) } },
      data: {
        status: ConsolidatedInvitationStatus.CLOSED,
        closedReason: ConsolidatedInvitationClosedReason.CANCELLED,
        closedAt: now,
      },
    });

    const perCollection = new Map<number, typeof open>();
    for (const inv of open) perCollection.set(inv.collectionId, [...(perCollection.get(inv.collectionId) ?? []), inv]);
    for (const [collectionId, rows] of perCollection) {
      await this.audit.log(tx, actor, {
        organisationId: rows[0].collection.organisationId,
        action: CONSOLIDATED_ACTION.INVITATION_CLOSED,
        entityType: 'ConsolidatedCollection',
        entityId: collectionId,
        entityLabel: rows[0].collection.group.name,
        newValue: { closedReason: 'CANCELLED', invitationIds: rows.map((r) => r.id) },
        summary: `Closed ${rows.length === 1 ? '1 charity invitation' : `${rows.length} charity invitations`}: the collection was cancelled.`,
      });
    }

    const ids = open.map((i) => i.id);
    outbox.add('invitationCancelled', () => this.notifier.invitationCancelled(ids, 'CANCELLED'));
    return ids.length;
  }

  // ─── Host edits (SPEC §6.4, BR10, BR11, X6) ────────────────────────────────

  /** Locks the collection row for the rest of the transaction (BR5, the claims pattern). */
  async lockCollection(tx: Tx, collectionId: number): Promise<void> {
    await tx.$executeRaw`SELECT id FROM consolidated_collections WHERE id = ${collectionId} FOR UPDATE`;
  }

  /**
   * Applies a host's change to one collection, inside the caller's
   * transaction. Returns the charities dropped as ineligible by a BR10 change.
   */
  async applyEdit(
    tx: Tx,
    collectionId: number,
    edit: PreferredEdit,
    outbox: PreferredOutbox,
    actor: AuditActor,
    now: Date = new Date(),
  ): Promise<{ removedCharities: CharityRef[] }> {
    await this.lockCollection(tx, collectionId);
    const c = await tx.consolidatedCollection.findUniqueOrThrow({
      where: { id: collectionId },
      include: {
        group: { select: { name: true } },
        charityInvitations: { include: { charityOrg: { select: { name: true } } } },
      },
    });

    const stage = deriveOfferStage(c);
    const ctx = { published: c.masterListingId !== null, listByPassed: listByAt(c) <= now };
    const targetMode = edit.mode ?? c.collectorMode;
    const modeChanged = edit.mode !== undefined && edit.mode !== c.collectorMode;
    const listChanged =
      targetMode === ConsolidatedCollectorMode.PREFERRED_FIRST &&
      edit.siteIds !== undefined &&
      !sameList(edit.siteIds, c.preferredCharitySiteIds);

    if (modeChanged || listChanged) {
      if (preferredEditPolicy(stage, 'CHARITIES', ctx) === 'LOCKED') {
        throw preferredError(
          'PC_LOCKED',
          ctx.published || stage !== 'ANY_NEARBY'
            ? 'Preferred charities can’t be changed after the collection is published.'
            : 'It’s too late to ask preferred charities: the list-by time has passed.',
        );
      }
    }

    const reissue =
      edit.detailsChanged &&
      c.collectorMode === ConsolidatedCollectorMode.PREFERRED_FIRST &&
      preferredEditPolicy(stage, 'DETAILS', ctx) === 'REISSUE';

    // BR11: back to any nearby charity.
    if (targetMode === ConsolidatedCollectorMode.ANY_NEARBY) {
      if (c.collectorMode === ConsolidatedCollectorMode.PREFERRED_FIRST) {
        await this.switchToAny(tx, c, outbox, actor, now);
      }
      return { removedCharities: [] };
    }

    // A new choice is validated (400 on an ineligible charity). A list the host
    // did not change — even if the client sent it again — is re-checked
    // instead, and ineligible charities come back in removedCharities (BR10).
    const explicit = modeChanged || listChanged;
    const targetList = edit.siteIds ?? c.preferredCharitySiteIds;
    if (explicit) await this.validateSelection(edit.point, targetMode, targetList, tx);

    if (c.collectorMode === ConsolidatedCollectorMode.ANY_NEARBY) {
      // ANY_NEARBY → PREFERRED_FIRST: a fresh round.
      await this.startRound(tx, c, targetList, edit.point, outbox, actor, now, 'NEW');
      await this.logChange(tx, actor, c, `Switched to preferred charities first.`);
      return { removedCharities: [] };
    }

    if (reissue) {
      const removed = await this.startRound(tx, c, targetList, edit.point, outbox, actor, now, 'CHANGED', edit.whatChanged);
      return { removedCharities: removed };
    }

    if (listChanged) await this.adjustList(tx, c, targetList, outbox, actor, now);
    return { removedCharities: [] };
  }

  /** BR11: close every open invitation and tell those charities. */
  private async switchToAny(
    tx: Tx,
    c: { id: number; organisationId: number; invitationRound: number; group: { name: string }; charityInvitations: InvitationRow[] },
    outbox: PreferredOutbox,
    actor: AuditActor,
    now: Date,
  ) {
    const open = c.charityInvitations.filter(
      (i) => i.round === c.invitationRound && OPEN_INVITATION_STATUSES.includes(i.status),
    );
    if (open.length) {
      await tx.consolidatedCharityInvitation.updateMany({
        where: { id: { in: open.map((i) => i.id) } },
        data: {
          status: ConsolidatedInvitationStatus.CLOSED,
          closedReason: ConsolidatedInvitationClosedReason.SWITCHED_TO_ANY,
          closedAt: now,
        },
      });
    }
    await tx.consolidatedCollection.update({
      where: { id: c.id },
      data: {
        collectorMode: ConsolidatedCollectorMode.ANY_NEARBY,
        preferredStatus: null,
        acceptedInvitationId: null,
        preferredCharitySiteIds: [],
      },
    });
    await this.logChange(tx, actor, c, 'Switched to any nearby charity. Preferred charities’ invitations closed.');
    if (open.length) {
      const ids = open.map((i) => i.id);
      outbox.add('invitationCancelled', () => this.notifier.invitationCancelled(ids, 'NOT_NEEDED'));
    }
  }

  /**
   * A new round (BR10 reissue, or the first round after switching from any
   * nearby). Closes the open invitations of the old round as REISSUED, then asks
   * every non-declined charity still eligible for the new point. Returns the
   * ones dropped as ineligible.
   */
  private async startRound(
    tx: Tx,
    c: {
      id: number; organisationId: number; invitationRound: number; group: { name: string };
      charityInvitations: InvitationRow[];
    },
    siteIds: number[],
    point: CollectionPointLocation,
    outbox: PreferredOutbox,
    actor: AuditActor,
    now: Date,
    kind: 'NEW' | 'CHANGED',
    whatChanged?: string,
  ): Promise<CharityRef[]> {
    const hadInvitations = c.charityInvitations.length > 0;
    const round = hadInvitations ? c.invitationRound + 1 : c.invitationRound;
    const oldRound = c.charityInvitations.filter((i) => i.round === c.invitationRound);
    const oldOpen = oldRound.filter((i) => OPEN_INVITATION_STATUSES.includes(i.status));

    const declinedOrgs = new Set(
      c.charityInvitations.filter((i) => DECLINER_STATUSES.includes(i.status)).map((i) => i.charityOrgId),
    );
    const checked = await this.eligibility.eligibleCharitySites(point, { siteIds }, tx);
    const ineligible = checked.filter((x) => x.reason !== null);
    const eligible = onePerOrg(checked.filter((x) => x.reason === null));
    const toInvite = eligible.filter((x) => !declinedOrgs.has(x.orgId));
    const reinvitedOrgs = new Set(toInvite.map((x) => x.orgId));
    const ineligibleSites = new Set(ineligible.map((x) => x.siteId));
    const listed = new Set(siteIds);

    // BR10: rows replaced by a new-round invitation close as REISSUED (also the
    // ANOTHER_ACCEPTED ones, so they point at the new round); open rows that are
    // not asked again close as INELIGIBLE or REMOVED.
    const closeAs = new Map<ConsolidatedInvitationClosedReason, number[]>();
    const mark = (reason: ConsolidatedInvitationClosedReason, id: number) =>
      closeAs.set(reason, [...(closeAs.get(reason) ?? []), id]);
    for (const inv of oldRound) {
      const open = OPEN_INVITATION_STATUSES.includes(inv.status);
      const anotherAccepted = inv.closedReason === ConsolidatedInvitationClosedReason.ANOTHER_ACCEPTED;
      if (!open && !anotherAccepted) continue;
      if (reinvitedOrgs.has(inv.charityOrgId)) mark(ConsolidatedInvitationClosedReason.REISSUED, inv.id);
      else if (!open) continue;
      else if (!listed.has(inv.charitySiteId)) mark(ConsolidatedInvitationClosedReason.REMOVED, inv.id);
      else if (ineligibleSites.has(inv.charitySiteId)) mark(ConsolidatedInvitationClosedReason.INELIGIBLE, inv.id);
      else mark(ConsolidatedInvitationClosedReason.REISSUED, inv.id);
    }
    for (const [closedReason, ids] of closeAs) {
      await tx.consolidatedCharityInvitation.updateMany({
        where: { id: { in: ids } },
        data: { status: ConsolidatedInvitationStatus.CLOSED, closedReason, closedAt: now },
      });
    }

    await tx.consolidatedCollection.update({
      where: { id: c.id },
      data: {
        collectorMode: ConsolidatedCollectorMode.PREFERRED_FIRST,
        preferredStatus: ConsolidatedPreferredStatus.WAITING,
        acceptedInvitationId: null,
        invitationRound: round,
        preferredCharitySiteIds: eligible.map((x) => x.siteId),
        // A fallback of an earlier preferred spell is history now.
        openedToAllAt: null,
        openedToAllReason: null,
      },
    });

    const created = toInvite.length
      ? await tx.consolidatedCharityInvitation.createManyAndReturn({
          data: toInvite.map((x, i) => ({
            collectionId: c.id, round, charityOrgId: x.orgId, charitySiteId: x.siteId, rank: i + 1, sentAt: now,
          })),
          skipDuplicates: true,
          select: { id: true },
        })
      : [];

    const removed = ineligible.filter((x) => x.reason !== 'NOT_FOUND');
    await this.audit.log(tx, actor, {
      organisationId: c.organisationId,
      action: kind === 'CHANGED' ? CONSOLIDATED_ACTION.INVITATION_REISSUED : CONSOLIDATED_ACTION.INVITATION_SENT,
      entityType: 'ConsolidatedCollection',
      entityId: c.id,
      entityLabel: c.group.name,
      newValue: { round, siteIds: toInvite.map((x) => x.siteId), removedSiteIds: removed.map((x) => x.siteId) },
      summary:
        (kind === 'CHANGED' ? `Details changed, so charities were asked again (round ${round}): ` : 'Asked ') +
        (toInvite.length ? toInvite.map((x) => x.name).join(', ') : 'nobody') +
        '.' +
        (removed.length ? ` Removed ${removed.map((x) => x.name).join(', ')}: no longer in range.` : ''),
    });

    if (removed.length) {
      const names = removed.map((x) => x.name);
      outbox.add('charitiesRemoved', () => this.notifier.charitiesRemoved(c.id, names));
    }
    // Open invitations that were not asked again are told they are not needed.
    const dropped = oldOpen.filter((i) => !reinvitedOrgs.has(i.charityOrgId)).map((i) => i.id);
    if (dropped.length) outbox.add('invitationCancelled', () => this.notifier.invitationCancelled(dropped, 'NOT_NEEDED'));

    if (!created.length) {
      const reason = eligible.length > 0
        ? ConsolidatedOpenToAllReason.ALL_DECLINED
        : ConsolidatedOpenToAllReason.NONE_ELIGIBLE;
      await this.openToAll(tx, c.id, reason, outbox, actor, now);
    } else {
      const ids = created.map((x) => x.id);
      outbox.add('pickupInvitation', () => this.notifier.pickupInvitation(ids, kind, whatChanged));
    }
    return removed.map(toCharityRef);
  }

  /**
   * Add or remove charities without changing the details: the current round
   * stays. Removing the accepted charity goes back to WAITING and re-invites the
   * others (SPEC §6.4, ACCEPTED row).
   */
  private async adjustList(
    tx: Tx,
    c: {
      id: number; organisationId: number; invitationRound: number; acceptedInvitationId: number | null;
      pointLat: number; pointLng: number; group: { name: string }; charityInvitations: InvitationRow[];
    },
    targetList: number[],
    outbox: PreferredOutbox,
    actor: AuditActor,
    now: Date,
  ) {
    const current = c.charityInvitations.filter((i) => i.round === c.invitationRound);
    const declinedOrgs = new Set(
      c.charityInvitations.filter((i) => DECLINER_STATUSES.includes(i.status)).map((i) => i.charityOrgId),
    );
    const target = new Set(targetList);
    const removedIds: number[] = [];
    let lostAccepted = false;

    const quietlyRemoved: number[] = [];
    for (const inv of current) {
      if (target.has(inv.charitySiteId)) continue;
      if (OPEN_INVITATION_STATUSES.includes(inv.status)) {
        removedIds.push(inv.id);
        if (inv.status === ConsolidatedInvitationStatus.ACCEPTED) lostAccepted = true;
      } else if (inv.closedReason === ConsolidatedInvitationClosedReason.ANOTHER_ACCEPTED) {
        // Already told someone else is collecting; now off the list, so never re-invited (BR9).
        quietlyRemoved.push(inv.id);
      }
    }
    if (quietlyRemoved.length) {
      await tx.consolidatedCharityInvitation.updateMany({
        where: { id: { in: quietlyRemoved } },
        data: { closedReason: ConsolidatedInvitationClosedReason.REMOVED },
      });
    }
    if (removedIds.length) {
      await tx.consolidatedCharityInvitation.updateMany({
        where: { id: { in: removedIds } },
        data: {
          status: ConsolidatedInvitationStatus.CLOSED,
          closedReason: ConsolidatedInvitationClosedReason.REMOVED,
          closedAt: now,
        },
      });
    }

    const stillAccepted = c.acceptedInvitationId !== null && !lostAccepted;
    const candidates = await this.eligibility.eligibleCharitySites(
      { lat: c.pointLat, lng: c.pointLng }, { siteIds: targetList }, tx,
    );
    const askIds: number[] = [];

    for (let i = 0; i < targetList.length; i += 1) {
      const siteId = targetList[i];
      const rank = i + 1;
      const candidate = candidates.find((x) => x.siteId === siteId);
      if (!candidate || candidate.reason) continue; // validated already; defensive
      if (declinedOrgs.has(candidate.orgId)) continue; // X3: they said no to this collection

      // While someone has accepted, a newly added charity waits behind them (BR6).
      const asWaiting = stillAccepted
        ? { status: ConsolidatedInvitationStatus.CLOSED, closedReason: ConsolidatedInvitationClosedReason.ANOTHER_ACCEPTED, closedAt: now }
        : { status: ConsolidatedInvitationStatus.PENDING, closedReason: null, closedAt: null };

      const existing =
        current.find((x) => x.charitySiteId === siteId) ?? current.find((x) => x.charityOrgId === candidate.orgId);
      if (!existing) {
        const created = await tx.consolidatedCharityInvitation.create({
          data: {
            collectionId: c.id, round: c.invitationRound, charityOrgId: candidate.orgId,
            charitySiteId: siteId, rank, sentAt: now, ...asWaiting,
          },
          select: { id: true },
        });
        if (!stillAccepted) askIds.push(created.id);
        continue;
      }

      const reopen =
        existing.charitySiteId !== siteId ||
        removedIds.includes(existing.id) ||
        (existing.status === ConsolidatedInvitationStatus.CLOSED &&
          existing.closedReason !== ConsolidatedInvitationClosedReason.ANOTHER_ACCEPTED);
      await tx.consolidatedCharityInvitation.update({
        where: { id: existing.id },
        data: reopen
          ? { charitySiteId: siteId, rank, sentAt: now, respondedAt: null, reminderSentAt: null, ...asWaiting }
          : { rank },
      });
      if (reopen && !stillAccepted) askIds.push(existing.id);
    }

    await tx.consolidatedCollection.update({
      where: { id: c.id },
      data: { preferredCharitySiteIds: targetList },
    });

    let reinvited: number[] = [];
    if (lostAccepted) {
      reinvited = await this.reopenAnotherAccepted(tx, c.id, c.invitationRound, declinedOrgs, now);
      await tx.consolidatedCollection.update({
        where: { id: c.id },
        data: { preferredStatus: ConsolidatedPreferredStatus.WAITING, acceptedInvitationId: null },
      });
    }

    const removedNames = current.filter((i) => removedIds.includes(i.id)).map((i) => i.charityOrg.name);
    await this.logChange(
      tx, actor, c,
      'Changed the preferred charities.' +
        (removedNames.length ? ` Removed ${removedNames.join(', ')}.` : '') +
        (lostAccepted ? ' The accepted charity was removed, so the others were asked again.' : ''),
    );

    const stillRemovedIds = removedIds.filter((id) => !askIds.includes(id));
    if (stillRemovedIds.length) {
      outbox.add('invitationCancelled', () => this.notifier.invitationCancelled(stillRemovedIds, 'NOT_NEEDED'));
    }
    const ask = [...new Set([...askIds, ...reinvited])];
    if (ask.length) outbox.add('pickupInvitation', () => this.notifier.pickupInvitation(ask, 'NEW'));

    await this.fallbackIfNobodyLeft(tx, c.id, outbox, actor, now, ConsolidatedOpenToAllReason.ALL_DECLINED);
  }

  /** Reopens invitations closed because someone else accepted (BR9). Returns their ids. */
  async reopenAnotherAccepted(
    tx: Tx,
    collectionId: number,
    round: number,
    declinedOrgs: Set<number>,
    now: Date,
  ): Promise<number[]> {
    const rows = await tx.consolidatedCharityInvitation.findMany({
      where: {
        collectionId,
        round,
        status: ConsolidatedInvitationStatus.CLOSED,
        closedReason: ConsolidatedInvitationClosedReason.ANOTHER_ACCEPTED,
      },
      select: { id: true, charityOrgId: true },
    });
    const ids = rows.filter((r) => !declinedOrgs.has(r.charityOrgId)).map((r) => r.id);
    if (ids.length) {
      await tx.consolidatedCharityInvitation.updateMany({
        where: { id: { in: ids } },
        data: {
          status: ConsolidatedInvitationStatus.PENDING,
          closedReason: null,
          closedAt: null,
          respondedAt: null,
          reminderSentAt: null,
          sentAt: now,
        },
      });
    }
    return ids;
  }

  /** Falls back when no invitation of the current round is still open. */
  async fallbackIfNobodyLeft(
    tx: Tx,
    collectionId: number,
    outbox: PreferredOutbox,
    actor: AuditActor,
    now: Date,
    reason: ConsolidatedOpenToAllReason,
  ): Promise<boolean> {
    const c = await tx.consolidatedCollection.findUniqueOrThrow({
      where: { id: collectionId },
      select: { invitationRound: true, preferredStatus: true },
    });
    if (c.preferredStatus !== ConsolidatedPreferredStatus.WAITING) return false;
    const open = await tx.consolidatedCharityInvitation.count({
      where: { collectionId, round: c.invitationRound, status: { in: OPEN_INVITATION_STATUSES } },
    });
    if (open > 0) return false;
    return this.openToAll(tx, collectionId, reason, outbox, actor, now);
  }

  private logChange(
    tx: Tx,
    actor: AuditActor,
    c: { id: number; organisationId: number; group: { name: string } },
    summary: string,
  ) {
    return this.audit.log(tx, actor, {
      organisationId: c.organisationId,
      action: CONSOLIDATED_ACTION.PREFERRED_CHANGED,
      entityType: 'ConsolidatedCollection',
      entityId: c.id,
      entityLabel: c.group.name,
      summary,
    });
  }

  // ─── Sweep (SPEC §10) ──────────────────────────────────────────────────────

  /**
   * §8 first row: a chosen charity is suspended, deactivated or its distance
   * changes. Closes it as INELIGIBLE and tells the host and the charity. If it
   * was the accepted one, the others are asked again; if nobody is left, the
   * fallback NONE_ELIGIBLE applies. A second run finds nothing to do.
   */
  async sweepEligibility(now: Date = new Date()): Promise<number> {
    const collections = await this.prisma.consolidatedCollection.findMany({
      where: {
        preferredStatus: { in: [ConsolidatedPreferredStatus.WAITING, ConsolidatedPreferredStatus.ACCEPTED] },
        masterListingId: null,
        status: { in: PRE_PUBLISH_STATUSES },
      },
      select: {
        id: true, pointLat: true, pointLng: true, invitationRound: true,
        charityInvitations: {
          where: {
            OR: [
              { status: { in: OPEN_INVITATION_STATUSES } },
              { status: ConsolidatedInvitationStatus.CLOSED, closedReason: ConsolidatedInvitationClosedReason.ANOTHER_ACCEPTED },
            ],
          },
          select: { id: true, round: true, charitySiteId: true },
        },
      },
      take: BATCH,
      orderBy: { pickupStartAt: 'asc' },
    });

    // One query per collection point, not per collection.
    const byPoint = new Map<string, typeof collections>();
    for (const c of collections) {
      const key = `${c.pointLat},${c.pointLng}`;
      byPoint.set(key, [...(byPoint.get(key) ?? []), c]);
    }

    let changed = 0;
    for (const group of byPoint.values()) {
      const siteIds = [...new Set(group.flatMap((c) => c.charityInvitations.map((i) => i.charitySiteId)))];
      if (!siteIds.length) continue;
      const checked = await this.eligibility.eligibleCharitySites(
        { lat: group[0].pointLat, lng: group[0].pointLng }, { siteIds },
      );
      const bad = new Set(checked.filter((x) => x.reason !== null).map((x) => x.siteId));
      if (!bad.size) continue;

      for (const c of group) {
        const lost = c.charityInvitations.filter((i) => i.round === c.invitationRound && bad.has(i.charitySiteId));
        if (!lost.length) continue;
        const outbox = new PreferredOutbox();
        try {
          const did = await this.prisma.$transaction((tx) => this.dropIneligible(tx, c.id, [...bad], outbox, now));
          if (did) changed += 1;
          await outbox.flush(this.logger);
        } catch (err) {
          this.logger.error(`Eligibility re-check failed for collection ${c.id}: ${(err as Error).message}`);
        }
      }
    }
    return changed;
  }

  /** Closes the current round's invitations for `badSiteIds` as INELIGIBLE. */
  async dropIneligible(
    tx: Tx,
    collectionId: number,
    badSiteIds: number[],
    outbox: PreferredOutbox,
    now: Date,
  ): Promise<boolean> {
    await this.lockCollection(tx, collectionId);
    const c = await tx.consolidatedCollection.findUniqueOrThrow({
      where: { id: collectionId },
      include: {
        group: { select: { name: true } },
        charityInvitations: { include: { charityOrg: { select: { name: true } } } },
      },
    });
    // Re-read under the lock: publish or a reply may have won the race.
    if (c.masterListingId !== null || !PRE_PUBLISH_STATUSES.includes(c.status)) return false;
    if (c.preferredStatus !== ConsolidatedPreferredStatus.WAITING && c.preferredStatus !== ConsolidatedPreferredStatus.ACCEPTED) {
      return false;
    }

    const bad = new Set(badSiteIds);
    const lost = c.charityInvitations.filter(
      (i) =>
        i.round === c.invitationRound &&
        bad.has(i.charitySiteId) &&
        (OPEN_INVITATION_STATUSES.includes(i.status) ||
          i.closedReason === ConsolidatedInvitationClosedReason.ANOTHER_ACCEPTED),
    );
    if (!lost.length) return false;

    await tx.consolidatedCharityInvitation.updateMany({
      where: { id: { in: lost.map((i) => i.id) } },
      data: {
        status: ConsolidatedInvitationStatus.CLOSED,
        closedReason: ConsolidatedInvitationClosedReason.INELIGIBLE,
        closedAt: now,
      },
    });
    await tx.consolidatedCollection.update({
      where: { id: c.id },
      data: { preferredCharitySiteIds: c.preferredCharitySiteIds.filter((id) => !bad.has(id)) },
    });

    const names = lost.map((i) => i.charityOrg.name);
    await this.audit.log(tx, SYSTEM_ACTOR, {
      organisationId: c.organisationId,
      action: CONSOLIDATED_ACTION.CHARITY_REMOVED,
      entityType: 'ConsolidatedCollection',
      entityId: c.id,
      entityLabel: c.group.name,
      newValue: { siteIds: lost.map((i) => i.charitySiteId) },
      summary: `Removed ${names.join(', ')}: they can no longer collect from this point.`,
    });
    outbox.add('charitiesRemoved', () => this.notifier.charitiesRemoved(c.id, names));
    const told = lost.filter((i) => OPEN_INVITATION_STATUSES.includes(i.status)).map((i) => i.id);
    if (told.length) outbox.add('invitationCancelled', () => this.notifier.invitationCancelled(told, 'NOT_NEEDED'));

    const acceptedLost = lost.some((i) => i.id === c.acceptedInvitationId);
    if (acceptedLost) {
      const declinedOrgs = new Set(
        c.charityInvitations.filter((i) => DECLINER_STATUSES.includes(i.status)).map((i) => i.charityOrgId),
      );
      await tx.consolidatedCollection.update({
        where: { id: c.id },
        data: { preferredStatus: ConsolidatedPreferredStatus.WAITING, acceptedInvitationId: null },
      });
      const reinvited = await this.reopenAnotherAccepted(tx, c.id, c.invitationRound, declinedOrgs, now);
      if (reinvited.length) outbox.add('pickupInvitation', () => this.notifier.pickupInvitation(reinvited, 'NEW'));
    }

    await this.fallbackIfNobodyLeft(tx, c.id, outbox, SYSTEM_ACTOR, now, ConsolidatedOpenToAllReason.NONE_ELIGIBLE);
    return true;
  }

  /**
   * X7: one reminder to charities that have not replied 24 h after being
   * asked, only while the list-by time is still ahead and was more than 24 h
   * after the invitation went out.
   */
  async sweepReminders(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - PREFERRED_REMINDER_HOURS * HOUR_MS);
    const due = await this.prisma.consolidatedCharityInvitation.findMany({
      where: {
        status: ConsolidatedInvitationStatus.PENDING,
        reminderSentAt: null,
        sentAt: { lte: cutoff },
        collection: {
          preferredStatus: ConsolidatedPreferredStatus.WAITING,
          status: { in: PRE_PUBLISH_STATUSES },
        },
      },
      select: {
        id: true, round: true, sentAt: true,
        collection: { select: { invitationRound: true, reopenedUntil: true, submissionsCloseAt: true } },
      },
      take: BATCH,
    });

    let sent = 0;
    for (const inv of due) {
      if (!shouldRemind(inv.sentAt, listByAt(inv.collection), now)) continue;
      if (inv.round !== inv.collection.invitationRound) continue;
      // Stamp first, conditionally: a second sweep (or a concurrent one) sends nothing.
      const stamped = await this.prisma.consolidatedCharityInvitation.updateMany({
        where: { id: inv.id, reminderSentAt: null, status: ConsolidatedInvitationStatus.PENDING },
        data: { reminderSentAt: now },
      });
      if (stamped.count === 0) continue;
      await this.notifier.pickupInvitation([inv.id], 'REMINDER').catch((e) => this.logger.warn(e));
      sent += 1;
    }
    return sent;
  }

  /** BR7, AC6: still WAITING at the list-by time → open to all. */
  async sweepFallback(now: Date = new Date()): Promise<number> {
    const due = await this.prisma.consolidatedCollection.findMany({
      where: {
        preferredStatus: ConsolidatedPreferredStatus.WAITING,
        masterListingId: null,
        status: { in: PRE_PUBLISH_STATUSES },
        OR: [
          { reopenedUntil: null, submissionsCloseAt: { lte: now } },
          { reopenedUntil: { lte: now } },
        ],
      },
      select: { id: true },
      take: BATCH,
    });

    let opened = 0;
    for (const c of due) {
      const outbox = new PreferredOutbox();
      const did = await this.prisma.$transaction(async (tx) => {
        await this.lockCollection(tx, c.id);
        return this.openToAll(tx, c.id, ConsolidatedOpenToAllReason.LIST_BY_TIME, outbox, SYSTEM_ACTOR, now);
      });
      await outbox.flush(this.logger);
      if (did) opened += 1;
    }
    return opened;
  }
}

/** X7 boundaries: 24 h after sending, and only if the list-by time was more than 24 h after sending. */
export function shouldRemind(sentAt: Date, listBy: Date, now: Date): boolean {
  const windowMs = PREFERRED_REMINDER_HOURS * HOUR_MS;
  return (
    now.getTime() - sentAt.getTime() >= windowMs &&
    listBy.getTime() > now.getTime() &&
    listBy.getTime() - sentAt.getTime() > windowMs
  );
}

/** Same list in the same order. */
export function sameList(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** BR3 note: one site per organisation, keeping the host's first choice. */
function onePerOrg(list: CharityCandidate[]): CharityCandidate[] {
  const seen = new Set<number>();
  return list.filter((c) => (seen.has(c.orgId) ? false : (seen.add(c.orgId), true)));
}
