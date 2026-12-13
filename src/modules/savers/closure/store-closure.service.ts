import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import {
  AuditArea,
  EnterpriseRole,
  OrderActorType,
  OrderRefundState,
  PauseReason,
  Prisma,
  Refund,
  RefundReason,
  SaversListingStatus,
  SaversOrder,
  SaversOrderStatus,
  SiteRole,
  StoreClosureReason,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { zonedMidnight } from '../../marketplace-core/modules/fee-preview';
import { roundHalfUp } from '../../marketplace-core/money/round';
import { shortRef } from '../collections/collections.constants';
import { localDate } from '../collections/collections.service';
import { AfterCommit, ListingsService, runAfter } from '../listings/listings.service';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { OrderCancellationService } from '../orders/order-cancellation.service';
import { ProductAccessPolicy, ProductCaller } from '../products/product-access';
import { lockOrder } from '../refunds/refund.service';
import { viewOnly } from '../savers.errors';
import { SaversClock } from '../savers-clock';

type Tx = Prisma.TransactionClient;

/** CONTRACT B.4 close-preview. */
export interface ClosePreview {
  ordersToRefund: { orderId: string; reference: string; shortRef: string; lines: { name: string; quantity: number }[]; grossMinor: number }[];
  listingsToPause: { id: string; name: string }[];
  feeChargedToBusinessMinorEstimate: number;
}

/** CONTRACT B.4 close-today (counts). */
export interface CloseResult {
  refundedOrders: number;
  pausedListings: number;
}

export interface CloseRequest {
  reason: StoreClosureReason;
  note: string | null;
}

/** Listings of today still selling or about to: paused (SCHEDULED ones are withdrawn). */
const CLOSABLE: readonly SaversListingStatus[] = [
  SaversListingStatus.LIVE,
  SaversListingStatus.SOLD_OUT,
  SaversListingStatus.PAUSED,
  SaversListingStatus.SCHEDULED,
];
/** R-PERM-04: enterprise roles that may close a site in their reach (besides head office). */
const CLOSING_ROLES: readonly EnterpriseRole[] = [EnterpriseRole.GROUP_ADMIN, EnterpriseRole.CLUSTER_ADMIN, EnterpriseRole.SITE_ADMIN];
const PAUSE_STRENGTH: Record<PauseReason, number> = { BUSINESS: 0, STORE_CLOSED: 1, MODULE_OFF: 2, ADMIN_SUSPENDED: 3 };

/**
 * "Close Savers for today" (SPEC §5.9 R-CLS-01/02, CONTRACT B.4, B10.1; S9b). One transaction, once per site and local
 * date: today's listings paused with STORE_CLOSED (SCHEDULED ones withdrawn), every paid order of today still awaiting
 * collection cancelled by the business, each with a full refund (key `cancel:{orderId}`) whose processing-fee share is
 * charged to the business (R-PAY-04). After the commit the refunds go through the queue, sockets and outbox tell the
 * apps; purchasers are pushed by sv1 from `savers.order.cancelled`. Units of the cancelled orders go back to the
 * paused listings, so nothing is sold again until the business resumes them (R-CLS-02: never automatic).
 */
@Injectable()
export class StoreClosureService {
  private readonly logger = new Logger(StoreClosureService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly policy: ProductAccessPolicy,
    private readonly listings: ListingsService,
    private readonly cancellation: OrderCancellationService,
    private readonly markets: MarketSettingsService,
  ) {}

  async preview(caller: ProductCaller, siteId: number): Promise<ClosePreview> {
    await this.assertMayClose(caller, siteId);
    const { from, to } = await this.today(siteId);
    const [orders, listings] = await Promise.all([this.openOrders(this.prisma, siteId, from, to), this.closableListings(this.prisma, siteId, from, to)]);
    const full = await this.prisma.saversOrder.findMany({
      where: { id: { in: orders.map((o) => o.id) } },
      include: { lines: { orderBy: { id: 'asc' } } },
      orderBy: [{ collectionStart: 'asc' }, { id: 'asc' }],
    });
    let fee = 0;
    for (const o of full) fee += await this.feeShare(o);
    return {
      ordersToRefund: full.map((o) => ({
        orderId: o.publicId,
        reference: o.reference,
        shortRef: shortRef(o.reference),
        lines: o.lines.map((l) => ({ name: l.name, quantity: l.quantity })),
        grossMinor: o.grossMinor - o.refundedMinor,
      })),
      listingsToPause: listings.filter((l) => this.willChange(l)).map((l) => ({ id: l.publicId, name: l.name })),
      feeChargedToBusinessMinorEstimate: fee,
    };
  }

  /** Once per site and local date: a repeat (any key) returns the first result. */
  async closeToday(caller: ProductCaller, siteId: number, req: CloseRequest, idempotencyKey: string, actor: ModuleSwitchActor): Promise<CloseResult> {
    await this.assertMayClose(caller, siteId);
    const { day, from, to } = await this.today(siteId);
    const localDay = new Date(`${day}T00:00:00Z`);
    const done = await this.prisma.siteClosure.findUnique({ where: { siteId_localDate: { siteId, localDate: localDay } } });
    if (done) return { refundedOrders: done.refundedOrders, pausedListings: done.pausedListings };

    const effects: AfterCommit = [];
    const reason = req.reason as string;
    const cancelOpts = {
      by: 'BUSINESS' as const,
      reason,
      actor: { type: OrderActorType.BUSINESS_USER, ref: String(caller.userId) },
      refundReason: RefundReason.STORE_CLOSED,
    };
    let cancelled: { order: SaversOrder; refund: Refund | null }[] = [];
    let result: CloseResult;
    try {
      result = await this.prisma.$transaction(async (tx) => {
        // The unique (site, date) row first: a parallel close waits here and then fails as a duplicate.
        const closure = await tx.siteClosure.create({
          data: {
            siteId,
            organisationId: caller.organisationId,
            localDate: localDay,
            reason: req.reason,
            note: req.note,
            idempotencyKey,
            closedByUserId: caller.userId,
            refundedOrders: 0,
            pausedListings: 0,
          },
        });
        // Orders before listings, each in id order: the same order as payment and cancel (no deadlock).
        const orders = await this.openOrders(tx, siteId, from, to);
        for (const o of orders) await lockOrder(tx, o.id);
        let paused = 0;
        const now = this.clock.now();
        for (const l of await this.closableListings(tx, siteId, from, to)) {
          const locked = await this.listings.lock(tx, l.id);
          if (!this.willChange(locked)) continue;
          if (locked.status === SaversListingStatus.SCHEDULED) await this.listings.withdrawLocked(tx, locked, caller.userId, now, effects);
          else await this.listings.pauseLocked(tx, locked, PauseReason.STORE_CLOSED, caller.userId, effects);
          paused++;
        }
        cancelled = [];
        for (const o of orders) {
          const done = await this.cancellation.cancelInTx(tx, o.id, cancelOpts, effects);
          if (done.fresh) cancelled.push(done);
        }
        await tx.siteClosure.update({ where: { id: closure.id }, data: { refundedOrders: cancelled.length, pausedListings: paused } });
        await tx.auditLog.create({
          data: {
            organisationId: caller.organisationId,
            actorUserId: actor.userId,
            actorName: actor.name,
            actorEmail: actor.email,
            area: AuditArea.SAVERS,
            action: 'SAVERS_STORE_CLOSED',
            entityType: 'SiteClosure',
            entityId: closure.id,
            entityLabel: day,
            previousValue: Prisma.JsonNull,
            newValue: { siteId, localDate: day, reason: req.reason, note: req.note, refundedOrders: cancelled.length, pausedListings: paused } as Prisma.InputJsonValue,
            summary: `Closed Savers for ${day} at site ${siteId}: ${cancelled.length} orders refunded, ${paused} listings paused`,
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
          },
        });
        return { refundedOrders: cancelled.length, pausedListings: paused };
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const first = await this.prisma.siteClosure.findUniqueOrThrow({ where: { siteId_localDate: { siteId, localDate: localDay } } });
        return { refundedOrders: first.refundedOrders, pausedListings: first.pausedListings };
      }
      throw err;
    }

    await runAfter(effects, this.logger);
    for (const c of cancelled) await this.cancellation.afterCancel(c.order, c.refund, 'BUSINESS', 'queue');
    // A payment confirmed while the closure ran (its stock was reserved before): cancelled the same way.
    const late = await this.openOrders(this.prisma, siteId, from, to);
    for (const o of late) {
      try {
        await this.cancellation.cancel(o.id, cancelOpts);
        result.refundedOrders++;
      } catch (err) {
        this.logger.warn(`Store closure: order ${o.id} not cancelled: ${(err as Error).message}`);
      }
    }
    if (late.length) await this.prisma.siteClosure.update({ where: { siteId_localDate: { siteId, localDate: localDay } }, data: { refundedOrders: result.refundedOrders } });
    this.logger.log(JSON.stringify({ msg: 'savers store closed', siteId, localDate: day, ...result }));
    return result;
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  /** R-PERM-04: SITE_ADMIN or above, at a site in reach; view-only roles 403 SAVERS_VIEW_ONLY; staff 403. */
  private async assertMayClose(caller: ProductCaller, siteId: number): Promise<void> {
    await this.policy.assertSiteInReach(caller, siteId);
    if (caller.viewOnly) throw viewOnly();
    if (caller.isHeadOffice || (caller.role !== null && CLOSING_ROLES.includes(caller.role))) return;
    const access = await this.prisma.siteAccess.findUnique({ where: { userId_siteId: { userId: caller.userId, siteId } }, select: { siteRole: true } });
    if (access?.siteRole === SiteRole.SITE_ADMIN) return;
    throw new ForbiddenException('Only a site admin or above can close Savers for the day.');
  }

  private async today(siteId: number): Promise<{ day: string; from: Date; to: Date }> {
    const site = await this.prisma.site.findUnique({ where: { id: siteId }, select: { timezone: true } });
    const timezone = site?.timezone ?? 'UTC';
    const day = localDate(this.clock.now(), timezone);
    const [y, m, d] = day.split('-').map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    return { day, from: zonedMidnight(y, m, d, timezone), to: zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), timezone) };
  }

  private openOrders(db: Tx | PrismaService, siteId: number, from: Date, to: Date) {
    return db.saversOrder.findMany({
      where: { siteId, status: SaversOrderStatus.AWAITING_COLLECTION, refundState: { not: OrderRefundState.FULL }, collectionStart: { gte: from, lt: to } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
  }

  private closableListings(db: Tx | PrismaService, siteId: number, from: Date, to: Date) {
    return db.saversListing.findMany({
      where: { siteId, status: { in: [...CLOSABLE] }, collectionStart: { gte: from, lt: to } },
      orderBy: { id: 'asc' },
    });
  }

  /** Paused already for this reason or a stronger one (module off, Saveful): left alone. */
  private willChange(l: { status: SaversListingStatus; pausedReason: PauseReason | null }): boolean {
    if (l.status !== SaversListingStatus.PAUSED) return true;
    return l.pausedReason === null || PAUSE_STRENGTH[l.pausedReason] < PAUSE_STRENGTH[PauseReason.STORE_CLOSED];
  }

  /** R-PAY-04 fee share of a full refund of what is left: the actual fee, else the market's estimate. */
  private async feeShare(order: SaversOrder): Promise<number> {
    const left = order.grossMinor - order.refundedMinor;
    if (left <= 0) return 0;
    let fee = order.feeMinor;
    if (fee === null && order.paymentIntentId) {
      fee = (await this.prisma.paymentRecord.findUnique({ where: { providerPaymentId: order.paymentIntentId }, select: { feeMinor: true } }))?.feeMinor ?? null;
    }
    if (fee === null) {
      const market = await this.markets.marketForSite(order.siteId);
      const { settings: s } = await this.markets.resolve(market.code, this.clock.now());
      fee = roundHalfUp(order.grossMinor * s.estimatedFeeBps + s.estimatedFeeFixedMinor * 10_000, 10_000);
    }
    return roundHalfUp(fee * left, order.grossMinor);
  }
}
