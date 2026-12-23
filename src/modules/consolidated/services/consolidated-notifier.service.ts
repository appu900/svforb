import { Injectable, Logger } from '@nestjs/common';
import { ConsolidatedMemberRole, SiteRole } from '@prisma/client';
import { RedisGeoSearchService } from '../../redis-geo-search/redis.geosearch.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { NotificationService } from '../../notifications/services/notification.service';
import { formatWindowRange } from '../../connections/connection.schedule';
import { DECLINER_INVITATION_STATUSES } from '../../connections/decliner.rules';

/** `data.type` values the apps switch on to pick a screen. */
/** When the host site has no radius of its own. Same default as a new listing. */
const HEADS_UP_RADIUS_KM = 50;

export const CONSOLIDATED_PUSH = {
  SCHEDULED: 'CONSOLIDATED_SCHEDULED',
  CLOSING_SOON: 'CONSOLIDATED_CLOSING_SOON',
  CLOSED: 'CONSOLIDATED_CLOSED',
  REMINDER: 'CONSOLIDATED_REMINDER',
  OVERDUE: 'CONSOLIDATED_OVERDUE',
  LATE_REQUEST: 'CONSOLIDATED_LATE_REQUEST',
  LATE_DECIDED: 'CONSOLIDATED_LATE_DECIDED',
  HANDOVER: 'CONSOLIDATED_HANDOVER',
  RECEIPT: 'CONSOLIDATED_RECEIPT',
  PUBLISHED: 'CONSOLIDATED_PUBLISHED',
  CLAIMED: 'CONSOLIDATED_CLAIMED',
  PICKUP_SOON: 'CONSOLIDATED_PICKUP_SOON',
  CHANGE_REQUEST: 'CONSOLIDATED_CHANGE_REQUEST',
  MATERIAL_CHANGE: 'CONSOLIDATED_MATERIAL_CHANGE',
  ITEM_CHECK_DUE: 'CONSOLIDATED_ITEM_CHECK_DUE',
  COMPLETED: 'CONSOLIDATED_COMPLETED',
  CANCELLED: 'CONSOLIDATED_CANCELLED',
  HEADS_UP: 'CONSOLIDATED_HEADS_UP',
} as const;

export type ConsolidatedPushType =
  (typeof CONSOLIDATED_PUSH)[keyof typeof CONSOLIDATED_PUSH];

/**
 * Preferred charities (docs/preferred-charities/SPEC.md §11).
 *
 * Charity-facing types start with PICKUP_INVITATION, never CONSOLIDATED_: the
 * app routes consolidated_* pushes to the host dashboard.
 */
export const PREFERRED_PUSH = {
  INVITATION: 'PICKUP_INVITATION',
  INVITATION_REMINDER: 'PICKUP_INVITATION_REMINDER',
  INVITATION_CLOSED: 'PICKUP_INVITATION_CLOSED',
  INVITATION_CANCELLED: 'PICKUP_INVITATION_CANCELLED',
  INVITATION_READY: 'PICKUP_INVITATION_READY',
  INVITATION_CLAIM_REMINDER: 'PICKUP_INVITATION_CLAIM_REMINDER',
  CHARITY_ACCEPTED: 'CONSOLIDATED_CHARITY_ACCEPTED',
  CHARITY_DECLINED: 'CONSOLIDATED_CHARITY_DECLINED',
  OPENED_TO_ALL: 'CONSOLIDATED_OPENED_TO_ALL',
  CHARITY_WITHDRAWN: 'CONSOLIDATED_CHARITY_WITHDRAWN',
  CHARITY_REMOVED: 'CONSOLIDATED_CHARITY_REMOVED',
  CHARITY_NOT_CLAIMED: 'CONSOLIDATED_CHARITY_NOT_CLAIMED',
  RELEASED: 'CONSOLIDATED_RELEASED',
} as const;

export type PreferredPushType = (typeof PREFERRED_PUSH)[keyof typeof PREFERRED_PUSH];

/** Why a charity's invitation push is being sent. */
export type InvitationPushKind = 'NEW' | 'CHANGED' | 'REMINDER';

/**
 * Every push this feature sends.
 *
 * Failures are logged and swallowed: a collection that is closed, published or
 * cancelled must not roll back because a device token was stale. The database
 * is the record, the push is a nudge.
 *
 * Charity-facing copy never names a contributing site (SPEC §2.4).
 */
@Injectable()
export class ConsolidatedNotifierService {
  private readonly logger = new Logger(ConsolidatedNotifierService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
    private readonly geoSearch: RedisGeoSearchService,
  ) {}

  /**
   * Charity-facing heads-up before the food is published: nearby charities learn a
   * shared collection is coming (collection point, day and pickup time only, never
   * the outlets). Nothing to claim yet; they are told again when it is listed.
   * Returns how many charity users were told.
   */
  async charityHeadsUp(collectionId: number): Promise<number> {
    const c = await this.prisma.consolidatedCollection.findUnique({
      where: { id: collectionId },
      select: {
        pointName: true, pointLat: true, pointLng: true, scheduledDate: true, timezone: true,
        pickupStartAt: true, pickupEndAt: true, organisationId: true, groupId: true,
      },
    });
    if (!c || c.pointLat == null || c.pointLng == null) return 0;
    const [org, group] = await Promise.all([
      this.prisma.organisation.findUnique({ where: { id: c.organisationId }, select: { region: true } }),
      this.prisma.consolidatedGroup.findUnique({
        where: { id: c.groupId },
        select: { hostSite: { select: { pickupRadiusKm: true } } },
      }),
    ]);
    if (!org?.region) return 0;

    // Same reach as a published listing, measured from the collection point.
    const radiusKm = group?.hostSite?.pickupRadiusKm ?? HEADS_UP_RADIUS_KM;
    const nearby = await this.geoSearch.searchNearbyCharities(c.pointLat, c.pointLng, radiusKm, org.region);
    let siteIds = [...new Set(nearby.charities.map((row) => row.siteId).filter((id): id is number => Boolean(id)))];
    // X3: organisations that declined or withdrew are never alerted.
    const declined = await this.prisma.consolidatedCharityInvitation.findMany({
      where: { collectionId, status: { in: DECLINER_INVITATION_STATUSES } },
      select: { charityOrgId: true },
    });
    if (declined.length && siteIds.length) {
      const hidden = await this.prisma.site.findMany({
        where: { id: { in: siteIds }, organisationId: { in: declined.map((d) => d.charityOrgId) } },
        select: { id: true },
      });
      const hiddenIds = new Set(hidden.map((h) => h.id));
      siteIds = siteIds.filter((id) => !hiddenIds.has(id));
    }
    if (!siteIds.length) return 0;

    const users = await this.prisma.user.findMany({
      where: { isActive: true, siteAccesses: { some: { siteId: { in: siteIds } } } },
      select: { id: true },
    });
    if (!users.length) return 0;

    await this.push(
      users.map((u) => u.id),
      'Food collection coming up',
      `Shared food collection at ${c.pointName}, ${this.dayLabel(c.scheduledDate, c.timezone)}, ` +
        `pickup ${this.window(c.pickupStartAt, c.pickupEndAt, c.timezone)}. It will be listed for claiming soon.`,
      { type: CONSOLIDATED_PUSH.HEADS_UP, collectionId: String(collectionId) },
    );
    return users.length;
  }

  // ─── Recipients ────────────────────────────────────────────────────────────

  /** Staff who can actually act on a listing for this site. */
  private async siteStaffIds(siteIds: number[]): Promise<number[]> {
    if (!siteIds.length) return [];
    const access = await this.prisma.siteAccess.findMany({
      where: { siteId: { in: siteIds }, siteRole: { in: [SiteRole.SITE_ADMIN, SiteRole.STAFF] } },
      select: { userId: true },
    });
    return [...new Set(access.map((a) => a.userId))];
  }

  /**
   * The host site's people for "food has arrived at the point" news: group
   * managers and collection point staff who work at the host site. The other
   * participating sites have nothing to do when someone drops off, so they
   * are left out. With no such member, the host site's own staff.
   */
  private async hostSiteRecipients(groupId: number): Promise<number[]> {
    const group = await this.prisma.consolidatedGroup.findUnique({
      where: { id: groupId },
      select: { hostSiteId: true },
    });
    if (!group?.hostSiteId) return this.groupMemberIds(groupId);

    const hostStaff = await this.siteStaffIds([group.hostSiteId]);
    const atHost = new Set(hostStaff);
    const members = (await this.groupMemberIds(groupId)).filter((id) => atHost.has(id));
    return members.length ? members : hostStaff;
  }

  private async groupMemberIds(
    groupId: number,
    roles: ConsolidatedMemberRole[] = [ConsolidatedMemberRole.MANAGER, ConsolidatedMemberRole.RECEIVER],
  ): Promise<number[]> {
    const members = await this.prisma.consolidatedGroupMember.findMany({
      where: { groupId, role: { in: roles } },
      select: { userId: true },
    });
    return [...new Set(members.map((m) => m.userId))];
  }

  private async charityUserIds(claimId: number): Promise<number[]> {
    const claim = await this.prisma.foodClaim.findUnique({
      where: { id: claimId },
      select: { claimantOrgId: true, claimantSiteId: true },
    });
    if (!claim) return [];

    const [members, siteAdmins] = await Promise.all([
      this.prisma.orgMemeberShip.findMany({
        where: { organisationId: claim.claimantOrgId, orgRole: 'SUPER_ADMIN' },
        select: { userId: true },
      }),
      claim.claimantSiteId
        ? this.prisma.siteAccess.findMany({
            where: { siteId: claim.claimantSiteId },
            select: { userId: true },
          })
        : Promise.resolve([]),
    ]);
    return [...new Set([...members, ...siteAdmins].map((m) => m.userId))];
  }

  private async push(
    userIds: number[],
    title: string,
    body: string,
    data: Record<string, string>,
    priority: 'low' | 'normal' | 'high' = 'normal',
  ): Promise<void> {
    if (!userIds.length) {
      this.logger.warn(`No recipients for ${data.type} — nothing sent`);
      return;
    }
    try {
      await this.notifications.send({
        title,
        body,
        data,
        priority,
        targetUserIds: userIds.map(String),
        targetApp: 'business',
        allowEmptyTargets: true,
      });
    } catch (err) {
      this.logger.error(`Push failed (${data.type}): ${(err as Error).message}`);
    }
  }

  // ─── Shared loader ─────────────────────────────────────────────────────────

  private collectionWith(collectionId: number) {
    return this.prisma.consolidatedCollection.findUnique({
      where: { id: collectionId },
      include: { group: { select: { id: true, name: true } } },
    });
  }

  /** "Fri 13 Nov" in the collection's own timezone. */
  private dayLabel(date: Date, timezone: string): string {
    return new Intl.DateTimeFormat('en-AU', {
      timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short',
    }).format(date);
  }

  private minutesOf(instant: Date, timezone: string): number {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone, hour12: false, hour: '2-digit', minute: '2-digit',
    }).formatToParts(instant);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    return (h === 24 ? 0 : h) * 60 + m;
  }

  private window(start: Date, end: Date, timezone: string): string {
    return formatWindowRange(this.minutesOf(start, timezone), this.minutesOf(end, timezone));
  }

  // ─── Events ────────────────────────────────────────────────────────────────

  /**
   * Who answers a site's invitation: its Site Admins, or — for a site nobody
   * administers — the organisation's owner and admins.
   */
  async invitationResponderIds(siteId: number, organisationId: number): Promise<number[]> {
    const admins = await this.prisma.siteAccess.findMany({
      where: { siteId, siteRole: SiteRole.SITE_ADMIN },
      select: { userId: true },
    });
    if (admins.length) return [...new Set(admins.map((a) => a.userId))];
    const orgAdmins = await this.prisma.orgMemeberShip.findMany({
      where: { organisationId, orgRole: { in: ['SUPER_ADMIN', 'ORG_ADMIN'] } },
      select: { userId: true },
    });
    return [...new Set(orgAdmins.map((m) => m.userId))];
  }

  /** "Join a shared collection?" — to whoever can accept for each invited site. */
  async sitesInvited(groupSiteIds: number[]): Promise<void> {
    if (!groupSiteIds.length) return;
    const rows = await this.prisma.consolidatedGroupSite.findMany({
      where: { id: { in: groupSiteIds } },
      include: {
        site: { select: { id: true, name: true, organisationName: true } },
        group: { select: { id: true, name: true, organisationId: true } },
      },
    });
    for (const row of rows) {
      const recipients = await this.invitationResponderIds(row.siteId, row.group.organisationId);
      const siteName = row.site.name ?? row.site.organisationName;
      await this.push(
        recipients,
        'Shared collection invitation',
        `${siteName} has been invited to join ${row.group.name}. Review and accept to take part.`,
        {
          type: 'consolidated_invitation',
          invitationId: String(row.id),
          groupId: String(row.group.id),
          deepLink: 'consolidated/invitations',
        },
        'high',
      );
    }
  }

  /** Tells the group's managers a site answered. */
  async invitationAnswered(groupSiteId: number, accepted: boolean): Promise<void> {
    const row = await this.prisma.consolidatedGroupSite.findUnique({
      where: { id: groupSiteId },
      include: {
        site: { select: { name: true, organisationName: true } },
        group: { select: { id: true, name: true } },
      },
    });
    if (!row) return;
    const managers = await this.groupMemberIds(row.group.id, [ConsolidatedMemberRole.MANAGER]);
    const siteName = row.site.name ?? row.site.organisationName;
    await this.push(
      managers,
      accepted ? 'Site joined your collection group' : 'Site declined your invitation',
      accepted
        ? `${siteName} accepted and will take part in ${row.group.name} collections.`
        : `${siteName} declined to join ${row.group.name}.${row.declineReason ? ` Reason: ${row.declineReason}` : ''}`,
      {
        type: accepted ? 'consolidated_invitation_accepted' : 'consolidated_invitation_declined',
        groupId: String(row.group.id),
        deepLink: `consolidated/groups/${row.group.id}`,
      },
    );
  }

  async collectionsScheduled(collectionIds: number[]): Promise<void> {
    for (const id of collectionIds) {
      const c = await this.collectionWith(id);
      if (!c) continue;
      await this.push(
        await this.siteStaffIds(c.participatingSiteIds),
        'Food collection scheduled',
        `Collection at ${c.pointName}, ${this.dayLabel(c.scheduledDate, c.timezone)}. ` +
          `List by ${this.window(c.submissionsCloseAt, c.submissionsCloseAt, c.timezone).split('–')[0]}.`,
        { type: CONSOLIDATED_PUSH.SCHEDULED, collectionId: String(id), groupId: String(c.groupId) },
      );
    }
  }

  async closingSoon(collectionId: number, siteIds: number[]): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await this.push(
      await this.siteStaffIds(siteIds),
      'Submissions close soon',
      `Add your food for ${c.pointName} before submissions close.`,
      { type: CONSOLIDATED_PUSH.CLOSING_SOON, collectionId: String(collectionId) },
      'high',
    );
  }

  async collectionClosed(collectionId: number): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await this.push(
      await this.groupMemberIds(c.groupId),
      'Submissions closed',
      `Submissions closed for ${c.pointName} on ${this.dayLabel(c.scheduledDate, c.timezone)}. ` +
        'Confirm what arrived, then publish.',
      { type: CONSOLIDATED_PUSH.CLOSED, collectionId: String(collectionId) },
    );
  }

  async remindSites(collectionId: number, siteIds: number[]): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await this.push(
      await this.siteStaffIds(siteIds),
      'Food collection reminder',
      `${c.group.name} is collecting at ${c.pointName} on ${this.dayLabel(c.scheduledDate, c.timezone)}.`,
      { type: CONSOLIDATED_PUSH.REMINDER, collectionId: String(collectionId) },
    );
  }

  async handoverOverdue(collectionId: number, siteIds: number[]): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await Promise.all([
      this.push(
        await this.groupMemberIds(c.groupId),
        'Handover overdue',
        `${siteIds.length} site(s) have not handed over for ${c.pointName}.`,
        { type: CONSOLIDATED_PUSH.OVERDUE, collectionId: String(collectionId) },
        'high',
      ),
      this.push(
        await this.siteStaffIds(siteIds),
        'Handover overdue',
        `Confirm your handover for ${c.pointName}.`,
        { type: CONSOLIDATED_PUSH.OVERDUE, collectionId: String(collectionId) },
        'high',
      ),
    ]);
  }

  async lateContribution(collectionId: number, siteName: string): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await this.push(
      await this.groupMemberIds(c.groupId, [ConsolidatedMemberRole.MANAGER]),
      'Late contribution',
      `${siteName} submitted after the deadline — review it.`,
      { type: CONSOLIDATED_PUSH.LATE_REQUEST, collectionId: String(collectionId) },
      'high',
    );
  }

  async lateDecided(contributionId: number, approved: boolean): Promise<void> {
    const contribution = await this.prisma.consolidatedContribution.findUnique({
      where: { id: contributionId },
      select: { siteId: true, collectionId: true },
    });
    if (!contribution) return;
    await this.push(
      await this.siteStaffIds([contribution.siteId]),
      approved ? 'Late contribution accepted' : 'Late contribution declined',
      approved
        ? 'Your food has been added to the collection.'
        : 'Your food was not added to this collection.',
      {
        type: CONSOLIDATED_PUSH.LATE_DECIDED,
        collectionId: String(contribution.collectionId),
        approved: String(approved),
      },
    );
  }

  async handoverConfirmed(collectionId: number, siteName: string): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await this.push(
      await this.hostSiteRecipients(c.groupId),
      'Food handed over',
      `${siteName} confirmed handover for ${c.pointName}.`,
      { type: CONSOLIDATED_PUSH.HANDOVER, collectionId: String(collectionId) },
    );
  }

  async receiptRecorded(contributionId: number, received: boolean): Promise<void> {
    const contribution = await this.prisma.consolidatedContribution.findUnique({
      where: { id: contributionId },
      select: { siteId: true, collectionId: true },
    });
    if (!contribution) return;
    await this.push(
      await this.siteStaffIds([contribution.siteId]),
      received ? 'Food received' : 'Food not received',
      received
        ? 'Your contribution was confirmed at the collection point.'
        : 'Your contribution was not received at the collection point.',
      { type: CONSOLIDATED_PUSH.RECEIPT, collectionId: String(contribution.collectionId) },
    );
  }

  async published(collectionId: number): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await this.push(
      await this.siteStaffIds(c.participatingSiteIds),
      'Collection published',
      `The food for ${c.pointName} is now available to charities.`,
      { type: CONSOLIDATED_PUSH.PUBLISHED, collectionId: String(collectionId) },
    );
  }

  async claimed(collectionId: number): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await Promise.all([
      this.push(
        await this.groupMemberIds(c.groupId),
        'Collection claimed',
        `A charity claimed the collection at ${c.pointName}.`,
        { type: CONSOLIDATED_PUSH.CLAIMED, collectionId: String(collectionId) },
      ),
      this.push(
        await this.siteStaffIds(c.participatingSiteIds),
        'Food claimed',
        `The food you contributed to ${c.pointName} has been claimed.`,
        { type: CONSOLIDATED_PUSH.CLAIMED, collectionId: String(collectionId) },
      ),
    ]);
  }

  /** Charity-facing: collection-point identity only, never outlet names. */
  async pickupSoon(collectionId: number, claimId: number): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    const window = this.window(c.pickupStartAt, c.pickupEndAt, c.timezone);
    // Collection point staff are business-side, so they may see who is coming.
    const charity = await this.prisma.foodClaim.findUnique({
      where: { id: claimId },
      select: { claimantOrg: { select: { name: true } } },
    });
    const who = charity?.claimantOrg?.name?.trim() || 'The charity';
    await Promise.all([
      this.push(
        await this.charityUserIds(claimId),
        'Pickup starting soon',
        `Pickup at ${c.pointName}, ${window}.`,
        { type: CONSOLIDATED_PUSH.PICKUP_SOON, collectionId: String(collectionId) },
        'high',
      ),
      this.push(
        await this.groupMemberIds(c.groupId, [ConsolidatedMemberRole.RECEIVER]),
        'Pickup starting soon',
        `${who} collects from ${c.pointName}, ${window}.`,
        { type: CONSOLIDATED_PUSH.PICKUP_SOON, collectionId: String(collectionId) },
      ),
    ]);
  }

  async changeRequested(collectionId: number, siteName: string): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await this.push(
      await this.groupMemberIds(c.groupId, [ConsolidatedMemberRole.MANAGER]),
      'Change requested',
      `${siteName} asked to change their contribution.`,
      { type: CONSOLIDATED_PUSH.CHANGE_REQUEST, collectionId: String(collectionId) },
      'high',
    );
  }

  /** The summary is written by diffMaterial and is already charity-safe. */
  async materialChange(collectionId: number, claimId: number, summary: string): Promise<void> {
    await this.push(
      await this.charityUserIds(claimId),
      'Collection details changed',
      summary,
      { type: CONSOLIDATED_PUSH.MATERIAL_CHANGE, collectionId: String(collectionId) },
      'high',
    );
  }

  async itemCheckDue(collectionId: number, claimId: number): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await Promise.all([
      this.push(
        await this.charityUserIds(claimId),
        'Confirm what you collected',
        'Record what you accepted so the food can be counted.',
        { type: CONSOLIDATED_PUSH.ITEM_CHECK_DUE, collectionId: String(collectionId) },
        'high',
      ),
      this.push(
        await this.groupMemberIds(c.groupId),
        'Collection not yet confirmed',
        `The charity has not confirmed what they collected from ${c.pointName}.`,
        { type: CONSOLIDATED_PUSH.ITEM_CHECK_DUE, collectionId: String(collectionId) },
      ),
    ]);
  }

  async completed(collectionId: number): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await this.push(
      await this.siteStaffIds(c.participatingSiteIds),
      'Collection complete',
      `Your impact from ${c.pointName} has been recorded.`,
      { type: CONSOLIDATED_PUSH.COMPLETED, collectionId: String(collectionId) },
    );
  }

  async collectionCancelled(collectionId: number, notifyCharity: boolean): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;

    const body = `The collection at ${c.pointName} on ${this.dayLabel(c.scheduledDate, c.timezone)} was cancelled.`;
    const data = { type: CONSOLIDATED_PUSH.CANCELLED, collectionId: String(collectionId) };

    const targets: Promise<void>[] = [
      this.push(await this.siteStaffIds(c.participatingSiteIds), 'Collection cancelled', body, data, 'high'),
      this.push(await this.groupMemberIds(c.groupId), 'Collection cancelled', body, data),
    ];

    if (notifyCharity && c.masterListingId) {
      const claim = await this.prisma.foodClaim.findFirst({
        where: { listingId: c.masterListingId },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (claim) {
        targets.push(
          this.push(await this.charityUserIds(claim.id), 'Collection cancelled', body, data, 'high'),
        );
      }
    }

    await Promise.all(targets);
  }

  // ─── Preferred charities (SPEC §11) ────────────────────────────────────────

  /**
   * People who act for a charity site: its org owner and admins, and the
   * site's admins and staff. Drivers only follow claims.
   */
  async charityRecipientIds(orgId: number, siteId: number): Promise<number[]> {
    const [admins, staff] = await Promise.all([
      this.prisma.orgMemeberShip.findMany({
        where: { organisationId: orgId, orgRole: { in: ['SUPER_ADMIN', 'ORG_ADMIN'] } },
        select: { userId: true },
      }),
      this.prisma.siteAccess.findMany({
        where: { siteId, siteRole: { in: [SiteRole.SITE_ADMIN, SiteRole.STAFF] } },
        select: { userId: true },
      }),
    ]);
    return [...new Set([...admins, ...staff].map((r) => r.userId))];
  }

  private invitationRows(invitationIds: number[]) {
    return this.prisma.consolidatedCharityInvitation.findMany({
      where: { id: { in: [...new Set(invitationIds)] } },
      select: {
        id: true,
        charityOrgId: true,
        charitySiteId: true,
        charityOrg: { select: { name: true } },
        collection: {
          select: {
            id: true, groupId: true, scheduledDate: true, timezone: true, pointName: true,
            pickupStartAt: true, pickupEndAt: true, masterListingId: true,
            group: { select: { organisation: { select: { name: true } } } },
          },
        },
      },
    });
  }

  /** "2:15 pm" in the collection's own timezone. */
  private clock(instant: Date, timezone: string): string {
    return new Intl.DateTimeFormat('en-AU', {
      timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true,
    }).format(instant).replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toLowerCase()}`);
  }

  private when(c: { scheduledDate: Date; timezone: string; pickupStartAt: Date; pickupEndAt: Date }) {
    return {
      date: this.dayLabel(c.pickupStartAt, c.timezone),
      time: this.window(c.pickupStartAt, c.pickupEndAt, c.timezone),
    };
  }

  /** "Can you collect?" — new, changed (BR10) or the 24 h reminder (X7). */
  async pickupInvitation(invitationIds: number[], kind: InvitationPushKind, whatChanged?: string): Promise<void> {
    for (const inv of await this.invitationRows(invitationIds)) {
      const host = inv.collection.group.organisation.name;
      const { date, time } = this.when(inv.collection);
      const body =
        kind === 'CHANGED'
          ? `${host} changed the collection on ${date}: ${whatChanged || 'the details changed'}. Can you still collect?`
          : kind === 'REMINDER'
            ? `Reminder: ${host} has asked you to collect on ${date}, ${time}. Can you collect?`
            : `${host} has asked you to collect on ${date}, ${time}. Can you collect?`;
      await this.push(
        await this.charityRecipientIds(inv.charityOrgId, inv.charitySiteId),
        kind === 'REMINDER' ? 'Reminder: can you collect?' : 'Can you collect?',
        body,
        {
          type: kind === 'REMINDER' ? PREFERRED_PUSH.INVITATION_REMINDER : PREFERRED_PUSH.INVITATION,
          invitationId: String(inv.id),
        },
        'high',
      );
    }
  }

  /** BR6 / X2: the invitation closed — another charity accepted, or the host offered it to everyone. */
  async invitationClosed(invitationIds: number[], why: 'ANOTHER_ACCEPTED' | 'HOST_OFFERED'): Promise<void> {
    for (const inv of await this.invitationRows(invitationIds)) {
      const host = inv.collection.group.organisation.name;
      await this.push(
        await this.charityRecipientIds(inv.charityOrgId, inv.charitySiteId),
        why === 'ANOTHER_ACCEPTED' ? 'Another charity is collecting' : 'Offered to everyone',
        why === 'ANOTHER_ACCEPTED'
          ? 'Another charity is collecting this time'
          : `${host} has offered this collection to every nearby charity.`,
        { type: PREFERRED_PUSH.INVITATION_CLOSED, invitationId: String(inv.id) },
      );
    }
  }

  /** The host cancelled, switched to any nearby (BR11), removed the charity, or it was dropped as ineligible. */
  async invitationCancelled(invitationIds: number[], why: 'CANCELLED' | 'NOT_NEEDED'): Promise<void> {
    for (const inv of await this.invitationRows(invitationIds)) {
      const host = inv.collection.group.organisation.name;
      const { date } = this.when(inv.collection);
      await this.push(
        await this.charityRecipientIds(inv.charityOrgId, inv.charitySiteId),
        why === 'CANCELLED' ? 'Collection cancelled' : 'No longer needed',
        why === 'CANCELLED'
          ? `${host} cancelled the collection on ${date}`
          : `${host} no longer needs you on ${date}`,
        { type: PREFERRED_PUSH.INVITATION_CANCELLED, invitationId: String(inv.id) },
      );
    }
  }

  /** X1: claim reminder 1, on the exclusive publish. */
  async invitationReady(invitationId: number, listingId: number): Promise<void> {
    for (const inv of await this.invitationRows([invitationId])) {
      const { date } = this.when(inv.collection);
      await this.push(
        await this.charityRecipientIds(inv.charityOrgId, inv.charitySiteId),
        'Ready to claim',
        `The food list for ${date} is ready. Claim it before ${this.clock(inv.collection.pickupStartAt, inv.collection.timezone)}.`,
        { type: PREFERRED_PUSH.INVITATION_READY, invitationId: String(inv.id), listingId: String(listingId) },
        'high',
      );
    }
  }

  /** X2: claim reminder 2, 30 minutes before pickup starts. */
  async claimReminder(invitationId: number, listingId: number): Promise<void> {
    for (const inv of await this.invitationRows([invitationId])) {
      const host = inv.collection.group.organisation.name;
      await this.push(
        await this.charityRecipientIds(inv.charityOrgId, inv.charitySiteId),
        'Please claim now',
        `Please claim ${host}'s collection now, or they may offer it to everyone.`,
        { type: PREFERRED_PUSH.INVITATION_CLAIM_REMINDER, invitationId: String(inv.id), listingId: String(listingId) },
        'high',
      );
    }
  }

  private async hostPush(
    collectionId: number,
    type: PreferredPushType,
    title: string,
    body: string,
    priority: 'normal' | 'high' = 'normal',
  ): Promise<void> {
    const c = await this.prisma.consolidatedCollection.findUnique({
      where: { id: collectionId },
      select: { groupId: true },
    });
    if (!c) return;
    await this.push(
      await this.groupMemberIds(c.groupId, [ConsolidatedMemberRole.MANAGER]),
      title,
      body,
      { type, collectionId: String(collectionId) },
      priority,
    );
  }

  async charityAccepted(invitationId: number): Promise<void> {
    for (const inv of await this.invitationRows([invitationId])) {
      const { date, time } = this.when(inv.collection);
      await this.hostPush(inv.collection.id, PREFERRED_PUSH.CHARITY_ACCEPTED, 'A charity will collect',
        `${inv.charityOrg.name} will collect on ${date}, ${time}`, 'high');
    }
  }

  async charityDeclined(invitationId: number): Promise<void> {
    for (const inv of await this.invitationRows([invitationId])) {
      const { date } = this.when(inv.collection);
      await this.hostPush(inv.collection.id, PREFERRED_PUSH.CHARITY_DECLINED, "A charity can't make it",
        `${inv.charityOrg.name} can't make it on ${date}`);
    }
  }

  /** BR9 before publish: re-invited the others, or opened to all. */
  async charityWithdrawn(invitationId: number, reinvited: boolean): Promise<void> {
    for (const inv of await this.invitationRows([invitationId])) {
      await this.hostPush(inv.collection.id, PREFERRED_PUSH.CHARITY_WITHDRAWN, 'A charity can no longer collect',
        `${inv.charityOrg.name} can no longer collect. ` +
          (reinvited ? "We've asked your other charities again." : "It's now open to all nearby charities."),
        'high');
    }
  }

  /** BR10 / BR12 / §8: charities dropped because they no longer meet BR1/BR2. */
  async charitiesRemoved(collectionId: number, charityNames: string[]): Promise<void> {
    const c = await this.prisma.consolidatedCollection.findUnique({
      where: { id: collectionId },
      select: { pickupStartAt: true, timezone: true },
    });
    if (!c) return;
    const date = this.dayLabel(c.pickupStartAt, c.timezone);
    for (const name of [...new Set(charityNames)]) {
      await this.hostPush(collectionId, PREFERRED_PUSH.CHARITY_REMOVED, 'Charity removed',
        `${name} can't collect on ${date} any more, so we removed them.`);
    }
  }

  /** BR7/BR8/§8 fallback the host did not trigger. */
  async openedToAll(collectionId: number): Promise<void> {
    const c = await this.prisma.consolidatedCollection.findUnique({
      where: { id: collectionId },
      select: { pickupStartAt: true, timezone: true },
    });
    if (!c) return;
    await this.hostPush(collectionId, PREFERRED_PUSH.OPENED_TO_ALL, 'Open to all nearby charities',
      `No preferred charity accepted. ${this.dayLabel(c.pickupStartAt, c.timezone)}'s collection is now open to all nearby charities`);
  }

  /** X2: still unclaimed at pickup start. */
  async charityNotClaimed(collectionId: number, invitationId: number): Promise<void> {
    for (const inv of await this.invitationRows([invitationId])) {
      const { date } = this.when(inv.collection);
      await this.hostPush(collectionId, PREFERRED_PUSH.CHARITY_NOT_CLAIMED, "Charity hasn't claimed yet",
        `${inv.charityOrg.name} hasn't claimed ${date}'s collection yet. Call them, or release it to every nearby charity.`,
        'high');
    }
  }

  /** BR9 after publish: the withdrawal released the listing automatically. */
  async releasedAfterWithdrawal(collectionId: number, invitationId: number): Promise<void> {
    for (const inv of await this.invitationRows([invitationId])) {
      await this.hostPush(collectionId, PREFERRED_PUSH.RELEASED, 'Released to everyone',
        `${inv.charityOrg.name} can no longer collect. It's now open to all nearby charities.`, 'high');
    }
  }

  async expired(collectionId: number): Promise<void> {
    const c = await this.collectionWith(collectionId);
    if (!c) return;
    await this.push(
      await this.groupMemberIds(c.groupId),
      'Collection expired',
      `Nobody collected the food at ${c.pointName} before the pickup window closed.`,
      { type: CONSOLIDATED_PUSH.CANCELLED, collectionId: String(collectionId) },
    );
  }
}
