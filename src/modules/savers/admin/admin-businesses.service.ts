import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditArea, OrderActorType, PauseReason, Prisma, SaversActivationStatus, SaversListingStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { remaining } from '../listings/listing.rules';
import { ListingsService } from '../listings/listings.service';
import { OrderCancellationService } from '../orders/order-cancellation.service';
import { SaversClock } from '../savers-clock';
import { adminAudit } from './admin-write';
import {
  SaversAdminBusinessDto,
  SaversAdminBusinessesDto,
  SaversAdminBusinessesQueryDto,
  SaversAdminListingDto,
  SaversAdminListingsDto,
  SaversAdminListingsQueryDto,
  SaversAdminRemoveResultDto,
  SaversAdminSuspendResultDto,
} from './admin.dto';

/** Listings a suspension pauses (PAUSED too: a weaker pause is upgraded to ADMIN_SUSPENDED). */
const SUSPENDABLE: SaversListingStatus[] = [SaversListingStatus.LIVE, SaversListingStatus.SCHEDULED, SaversListingStatus.SOLD_OUT, SaversListingStatus.PAUSED];
const CUID = /^c[a-z0-9]{20,30}$/;

export const pagination = (page: number, pageSize: number, total: number) => ({ page, pageSize, total, totalPages: Math.ceil(total / pageSize) });

type ListingWithNames = Prisma.SaversListingGetPayload<{ include: { site: { select: { name: true; organisationName: true } }; organisation: { select: { name: true } } } }>;

export function adminListing(l: ListingWithNames): SaversAdminListingDto {
  return {
    id: l.publicId,
    name: l.name,
    kind: l.kind,
    status: l.status,
    pausedReason: l.pausedReason,
    organisationId: l.organisationId,
    organisationName: l.organisation.name,
    siteId: l.siteId,
    siteName: l.site.name ?? l.site.organisationName ?? '',
    collectionStart: l.collectionStart.toISOString(),
    collectionEnd: l.collectionEnd.toISOString(),
    quantityTotal: l.quantityTotal,
    quantitySold: l.quantitySold,
    remaining: remaining(l),
    saverPriceMinor: l.saverPriceMinor,
    currency: l.currency,
    createdAt: l.createdAt.toISOString(),
  };
}

const LISTING_INCLUDE = { site: { select: { name: true, organisationName: true } }, organisation: { select: { name: true } } } as const;

/**
 * PB2a (CONTRACT §E): businesses (suspend / unsuspend) and listings (remove) for platform admins. Every write has a
 * reason and an audit row (area SAVERS) in the same transaction as the change it records.
 */
@Injectable()
export class AdminBusinessesService {
  private readonly logger = new Logger(AdminBusinessesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly listings: ListingsService,
    private readonly cancellations: OrderCancellationService,
  ) {}

  async businesses(q: SaversAdminBusinessesQueryDto): Promise<SaversAdminBusinessesDto> {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where: Prisma.SaversActivationWhereInput = {
      ...(q.status === SaversActivationStatus.SUSPENDED
        ? { saversSuspendedAt: { not: null } }
        : q.status
          ? { status: q.status, saversSuspendedAt: null }
          : {}),
      ...(q.q ? { organisation: { name: { contains: q.q, mode: 'insensitive' } } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.saversActivation.count({ where }),
      this.prisma.saversActivation.findMany({
        where,
        include: { organisation: { select: { name: true } } },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const counts = await this.counts(rows.map((r) => r.organisationId));
    return {
      rows: rows.map((r) => this.business(r, counts)),
      pagination: pagination(page, pageSize, total),
    };
  }

  /** Suspend: blocks publishing (SAVERS_NOT_ACTIVATED) and pauses every open listing (ADMIN_SUSPENDED). Paid orders stay valid. */
  async suspend(orgId: number, reason: string, actor: ModuleSwitchActor): Promise<SaversAdminSuspendResultDto> {
    const now = this.clock.now();
    const changed = await this.prisma.$transaction(async (tx) => {
      const before = await tx.saversActivation.findUnique({ where: { organisationId: orgId } });
      if (!before) throw new NotFoundException('This organisation has not started Savers.');
      if (before.saversSuspendedAt) return false;
      await tx.saversActivation.update({ where: { organisationId: orgId }, data: { saversSuspendedAt: now, saversSuspendedReason: reason } });
      await adminAudit(tx, actor, {
        organisationId: orgId,
        area: AuditArea.SAVERS,
        action: 'savers.business.suspended',
        entityType: 'SaversActivation',
        entityId: before.id,
        entityLabel: null,
        before: { saversSuspendedAt: null },
        after: { saversSuspendedAt: now.toISOString() },
        reason,
        summary: `Savers suspended by Saveful (${reason})`,
      });
      return true;
    });
    let listingsChanged = 0;
    if (changed) {
      const open = await this.prisma.saversListing.findMany({
        // pausedReason is null on open listings: `NOT { pausedReason }` alone would skip them (SQL NULL).
        where: { organisationId: orgId, status: { in: SUSPENDABLE }, OR: [{ pausedReason: null }, { pausedReason: { not: PauseReason.ADMIN_SUSPENDED } }] },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      for (const l of open) {
        try {
          const after = await this.listings.pause(l.id, PauseReason.ADMIN_SUSPENDED, { type: 'USER', userId: actor.userId });
          if (after.pausedReason === PauseReason.ADMIN_SUSPENDED) listingsChanged++;
        } catch (err) {
          this.logger.error(`Suspend of organisation ${orgId}: listing ${l.id} not paused: ${(err as Error).message}`);
        }
      }
    }
    return { ...(await this.one(orgId)), listingsChanged };
  }

  /** Unsuspend: clears the suspension, then resumes only listings Saveful paused (each re-checked as a resume). */
  async unsuspend(orgId: number, reason: string, actor: ModuleSwitchActor): Promise<SaversAdminSuspendResultDto> {
    const changed = await this.prisma.$transaction(async (tx) => {
      const before = await tx.saversActivation.findUnique({ where: { organisationId: orgId } });
      if (!before) throw new NotFoundException('This organisation has not started Savers.');
      if (!before.saversSuspendedAt) return false;
      await tx.saversActivation.update({ where: { organisationId: orgId }, data: { saversSuspendedAt: null, saversSuspendedReason: null } });
      await adminAudit(tx, actor, {
        organisationId: orgId,
        area: AuditArea.SAVERS,
        action: 'savers.business.unsuspended',
        entityType: 'SaversActivation',
        entityId: before.id,
        entityLabel: null,
        before: { saversSuspendedAt: before.saversSuspendedAt.toISOString(), saversSuspendedReason: before.saversSuspendedReason },
        after: { saversSuspendedAt: null },
        reason,
        summary: `Savers suspension lifted by Saveful (${reason})`,
      });
      return true;
    });
    let listingsChanged = 0;
    if (changed) {
      const paused = await this.prisma.saversListing.findMany({
        where: { organisationId: orgId, status: SaversListingStatus.PAUSED, pausedReason: PauseReason.ADMIN_SUSPENDED },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      for (const l of paused) {
        try {
          await this.listings.resume(l.id, { type: 'USER', userId: actor.userId });
          listingsChanged++;
        } catch (err) {
          // Its window has passed or its food date is over: it stays paused, as a business resume would.
          this.logger.warn(`Unsuspend of organisation ${orgId}: listing ${l.id} stays paused: ${(err as Error).message}`);
        }
      }
    }
    return { ...(await this.one(orgId)), listingsChanged };
  }

  async listingsPage(q: SaversAdminListingsQueryDto): Promise<SaversAdminListingsDto> {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const text = q.q?.trim();
    const where: Prisma.SaversListingWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.orgId ? { organisationId: q.orgId } : {}),
      ...(text
        ? CUID.test(text)
          ? { publicId: text }
          : { OR: [{ name: { contains: text, mode: 'insensitive' } }, { organisation: { name: { contains: text, mode: 'insensitive' } } }] }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.saversListing.count({ where }),
      this.prisma.saversListing.findMany({ where, include: LISTING_INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return { rows: rows.map(adminListing), pagination: pagination(page, pageSize, total) };
  }

  /** Remove (R-LST admin remove): the listing ends as REMOVED (audited in its transaction); open paid orders are cancelled by ADMIN with a full refund. */
  async removeListing(publicId: string, reason: string, businessCaused: boolean, actor: ModuleSwitchActor): Promise<SaversAdminRemoveResultDto> {
    const { listing, cancelledOrders } = await this.cancellations.removeListing(publicId, reason, actor.userId ?? 0, businessCaused, async (tx, before, after) => {
      await adminAudit(tx, actor, {
        organisationId: before.organisationId,
        area: AuditArea.SAVERS,
        action: 'savers.listing.removed',
        entityType: 'SaversListing',
        entityId: before.id,
        entityLabel: before.name,
        before: { status: before.status, quantityWithdrawn: before.quantityWithdrawn },
        after: { status: after.status, quantityWithdrawn: after.quantityWithdrawn, businessCaused },
        reason,
        summary: `Listing "${before.name}" removed by Saveful (${reason})`,
      });
    });
    const full = await this.prisma.saversListing.findUniqueOrThrow({ where: { id: listing.id }, include: LISTING_INCLUDE });
    return { listing: adminListing(full), cancelledOrders };
  }

  private async one(orgId: number): Promise<SaversAdminBusinessDto> {
    const row = await this.prisma.saversActivation.findUniqueOrThrow({ where: { organisationId: orgId }, include: { organisation: { select: { name: true } } } });
    return this.business(row, await this.counts([orgId]));
  }

  private async counts(orgIds: number[]): Promise<{ sites: Map<number, number>; live: Map<number, number> }> {
    if (!orgIds.length) return { sites: new Map(), live: new Map() };
    const [sites, live] = await Promise.all([
      this.prisma.site.groupBy({ by: ['organisationId'], where: { organisationId: { in: orgIds } }, _count: { _all: true } }),
      this.prisma.saversListing.groupBy({ by: ['organisationId'], where: { organisationId: { in: orgIds }, status: SaversListingStatus.LIVE }, _count: { _all: true } }),
    ]);
    return {
      sites: new Map(sites.map((s) => [s.organisationId as number, s._count._all])),
      live: new Map(live.map((s) => [s.organisationId, s._count._all])),
    };
  }

  private business(
    r: Prisma.SaversActivationGetPayload<{ include: { organisation: { select: { name: true } } } }>,
    counts: { sites: Map<number, number>; live: Map<number, number> },
  ): SaversAdminBusinessDto {
    return {
      orgId: r.organisationId,
      name: r.organisation.name,
      status: r.saversSuspendedAt ? SaversActivationStatus.SUSPENDED : r.status,
      activatedAt: r.activatedAt?.toISOString() ?? null,
      suspendedAt: r.saversSuspendedAt?.toISOString() ?? null,
      suspendedReason: r.saversSuspendedReason,
      sites: counts.sites.get(r.organisationId) ?? 0,
      liveListings: counts.live.get(r.organisationId) ?? 0,
    };
  }
}

export { OrderActorType };
