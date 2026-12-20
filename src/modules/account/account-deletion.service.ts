import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditArea,
  ClaimStatus,
  ConsolidatedListingRole,
  DriverPickupStatus,
  ListingStatus,
  OrgRole,
  OrgType,
  PlatformRole,
  SaversOrderStatus,
  SubscriptionStatus,
} from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { Jwtpayload } from '../auth/interface/jwt.interface';
import { BillingService } from '../billing/services/billing.service';
import { FoodListingCacheManager } from '../foodlisting/cache/food.listing.cache';
import { AuditActor, EnterpriseAuditService } from '../enterprise/services/enterprise-audit.service';
import { requiresBilling } from '../subscriptions/subscription.constants';

/** Machine-readable codes so the app can show the right message. */
export const ACCOUNT_DELETION_ERROR = {
  /** An account owner whose organisation still has other active members. */
  OWNER_HAS_MEMBERS: 'OWNER_HAS_MEMBERS',
  /** Owner of a provisioned Enterprise: closed by Saveful, not from the app. */
  ENTERPRISE_OWNER: 'ENTERPRISE_OWNER',
  /** A pickup, claim, shared collection or Savers order is still open. */
  WORK_IN_PROGRESS: 'WORK_IN_PROGRESS',
} as const;

const OPEN_CLAIM: ClaimStatus[] = [ClaimStatus.PENDING, ClaimStatus.CONFIRMED];
const OPEN_LISTING: ListingStatus[] = [ListingStatus.ACTIVE, ListingStatus.PARTIAL];
const OPEN_DRIVER_PICKUP: DriverPickupStatus[] = [
  DriverPickupStatus.ASSIGNED,
  DriverPickupStatus.ACCEPTED,
  DriverPickupStatus.EN_ROUTE,
  DriverPickupStatus.ARRIVED,
];
const OPEN_SAVERS_ORDER: SaversOrderStatus[] = [
  SaversOrderStatus.PENDING_PAYMENT,
  SaversOrderStatus.PAID,
  SaversOrderStatus.AWAITING_COLLECTION,
];

type OwnedOrg = { id: number; name: string; organizationType: OrgType };

/**
 * "Delete my account" from the app.
 *
 * The user row is anonymised and locked rather than deleted: listings, claims,
 * ratings, MFC records and impact belong to the organisation and feed other
 * organisations' reports, and many tables point at the user. Name, email,
 * phone, password and device tokens are removed, every membership and access
 * row goes, and isActive=false ends any open session on its next request
 * (JwtStrategy re-checks it). The email is freed, so the person can sign up again.
 *
 * An account owner (SUPER_ADMIN) who is the organisation's only active member
 * also closes the organisation: its sites are deactivated, its open listings
 * cancelled and its subscription set to end at the period's close. An owner
 * with other members is refused until someone else is made owner.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly listingCache: FoodListingCacheManager,
    private readonly audit: EnterpriseAuditService,
  ) {}

  async deleteOwnAccount(
    caller: Jwtpayload,
    req?: { ip?: string; headers?: Record<string, unknown> },
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: caller.sub },
      select: {
        id: true,
        isActive: true,
        platformRole: true,
        orgMemeberShips: {
          select: {
            organisationId: true,
            orgRole: true,
            organisation: {
              select: {
                id: true,
                name: true,
                organizationType: true,
                enterpriseProfile: { select: { id: true } },
              },
            },
          },
        },
      },
    });
    if (!user || !user.isActive) throw new NotFoundException('Account not found');
    if (user.platformRole === PlatformRole.PLATFORM_ADMIN) {
      throw new ForbiddenException('Saveful admin accounts are managed by Saveful.');
    }

    if (await this.prisma.driverPickup.count({
      where: { driverId: user.id, status: { in: OPEN_DRIVER_PICKUP } },
    })) {
      throw this.conflict(
        ACCOUNT_DELETION_ERROR.WORK_IN_PROGRESS,
        'You have a pickup in progress. Finish or cancel it before deleting your account.',
      );
    }

    const owned: OwnedOrg[] = [];
    for (const m of user.orgMemeberShips) {
      if (m.orgRole !== OrgRole.SUPER_ADMIN) continue;
      await this.assertOrgCanClose(user.id, m.organisation);
      owned.push(m.organisation);
    }

    // Billing first: if Stripe refuses, nothing has been changed yet.
    for (const org of owned) await this.endSubscription(caller, org);

    // Resolve the actor's name before it is wiped, so the audit entry reads correctly.
    const actor = await this.audit.actorFrom(caller, req);

    const cancelledByOrg = await this.prisma.$transaction(async (tx) => {
      const cancelled = new Map<number, number[]>();
      for (const org of owned) {
        const open = await tx.foodListing.findMany({
          where: {
            organisationId: org.id,
            consolidatedRole: ConsolidatedListingRole.STANDARD,
            status: { in: OPEN_LISTING },
          },
          select: { id: true },
        });
        const ids = open.map((l) => l.id);
        if (ids.length) {
          await tx.foodListing.updateMany({
            where: { id: { in: ids } },
            data: { status: ListingStatus.CANCELLED },
          });
        }
        cancelled.set(org.id, ids);
        await tx.site.updateMany({ where: { organisationId: org.id }, data: { isActive: false } });
      }

      await tx.siteAccess.deleteMany({ where: { userId: user.id } });
      await tx.orgMemeberShip.deleteMany({ where: { userId: user.id } });
      await tx.userScope.deleteMany({ where: { userId: user.id } });
      await tx.consolidatedGroupMember.deleteMany({ where: { userId: user.id } });
      await tx.deviceToken.deleteMany({ where: { userId: user.id } });
      await tx.userNotificationPreference.deleteMany({ where: { userId: user.id } });

      await tx.user.update({
        where: { id: user.id },
        data: {
          firstName: 'Deleted',
          lastName: 'user',
          // Unique and undeliverable (.invalid is reserved), so the real address is free again.
          email: `deleted-${user.id}-${Date.now()}@deleted.saveful.invalid`,
          // Not a bcrypt hash, so no password can ever match it.
          passwordHash: '!account-deleted',
          phoneNumber: '',
          deviceToken: null,
          emailverifyToken: null,
          emailVerifyExpiry: null,
          passwordResetToken: null,
          passwordResetExpiry: null,
          twoFactorEnabled: false,
          twoFactorSecret: null,
          isActive: false,
        },
      });
      return cancelled;
    });

    await this.afterDeletion(user.orgMemeberShips.map((m) => m.organisation), owned, cancelledByOrg, actor);

    this.logger.log(`Account deleted: userId=${user.id} closedOrgs=[${owned.map((o) => o.id).join(',')}]`);
    return { message: 'Your account has been deleted.' };
  }

  /** An owner may only close an organisation nobody else uses and nothing is waiting on. */
  private async assertOrgCanClose(
    userId: number,
    org: OwnedOrg & { enterpriseProfile: { id: number } | null },
  ) {
    if (org.enterpriseProfile) {
      throw this.conflict(
        ACCOUNT_DELETION_ERROR.ENTERPRISE_OWNER,
        `You own ${org.name}. Contact Saveful support to close it or change its owner.`,
      );
    }

    const others = await this.prisma.orgMemeberShip.count({
      where: { organisationId: org.id, userId: { not: userId }, user: { isActive: true } },
    });
    if (others > 0) {
      throw this.conflict(
        ACCOUNT_DELETION_ERROR.OWNER_HAS_MEMBERS,
        `You own ${org.name} and other people still use it. Make someone else the owner, or contact Saveful support.`,
      );
    }

    const [claims, shared, orders] = await Promise.all([
      this.prisma.foodClaim.count({
        where: {
          status: { in: OPEN_CLAIM },
          OR: [{ claimantOrgId: org.id }, { listing: { organisationId: org.id } }],
        },
      }),
      this.prisma.foodListing.count({
        where: {
          organisationId: org.id,
          consolidatedRole: { not: ConsolidatedListingRole.STANDARD },
          status: { in: OPEN_LISTING },
        },
      }),
      this.prisma.saversOrder.count({
        where: { organisationId: org.id, status: { in: OPEN_SAVERS_ORDER } },
      }),
    ]);
    if (claims + shared + orders > 0) {
      throw this.conflict(
        ACCOUNT_DELETION_ERROR.WORK_IN_PROGRESS,
        `${org.name} has collections or orders in progress. Finish or cancel them before deleting your account.`,
      );
    }
  }

  private async endSubscription(caller: Jwtpayload, org: OwnedOrg) {
    if (!requiresBilling(org.organizationType)) return;
    const sub = await this.prisma.orgSubscription.findUnique({
      where: { organisationId: org.id },
      select: { status: true, cancelAtPeriodEnd: true },
    });
    if (!sub || sub.cancelAtPeriodEnd) return;
    if (sub.status === SubscriptionStatus.CANCELLED || sub.status === SubscriptionStatus.EXPIRED) return;
    // Same path as "Cancel plan": ends at the close of the paid period, never refunds.
    await this.billing.cancelSubscription({
      ...caller,
      orgId: org.id,
      orgRole: OrgRole.SUPER_ADMIN,
      orgType: org.organizationType,
    });
  }

  private async afterDeletion(
    orgs: OwnedOrg[],
    owned: OwnedOrg[],
    cancelledByOrg: Map<number, number[]>,
    actor: AuditActor,
  ) {
    const ownedIds = new Set(owned.map((o) => o.id));
    for (const org of orgs) {
      await this.audit.record(actor, {
        organisationId: org.id,
        area: AuditArea.USERS,
        action: ownedIds.has(org.id) ? 'organisation.closed_by_owner' : 'user.account_deleted',
        entityType: 'User',
        entityId: actor.userId,
        entityLabel: actor.name,
        summary: ownedIds.has(org.id)
          ? `Account owner deleted their account; ${org.name} closed, ${cancelledByOrg.get(org.id)?.length ?? 0} open listing(s) cancelled`
          : 'User deleted their account',
      });
    }

    const cancelled = [...cancelledByOrg.values()].flat();
    if (!cancelled.length) return;
    // Cache misses only cost a read; never fail the request over them.
    await Promise.all([
      ...cancelled.map((id) => this.listingCache.delListing(id)),
      ...[...cancelledByOrg.keys()].map((id) => this.listingCache.invalidateOrgPage1(id)),
      this.listingCache.invalidateRecentPage1(),
      this.listingCache.invalidateAllNearby(),
    ]).catch((err) => this.logger.warn(`listing cache invalidation failed: ${(err as Error).message}`));
  }

  private conflict(code: string, message: string) {
    return new ConflictException({ code, message });
  }
}
