import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  CollectionAuthorisationStatus,
  Consumer,
  OrderActorType,
  OrderRefundState,
  Prisma,
  Refund,
  RefundReason,
  SaversListing,
  SaversListingStatus,
  SaversOrder,
  SaversOrderStatus,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { OutboxService } from '../../outbox/outbox.service';
import { redemptionStateError } from '../collections/redemption.service';
import { shortRef } from '../collections/collections.constants';
import { AfterCommit, ListingsService, runAfter } from '../listings/listings.service';
import { remaining } from '../listings/listing.rules';
import { SAVERS_BUSINESS_NOTIFIER, SaversBusinessNotifier } from '../notifications/savers-business-notifier';
import { SAVERS_REALTIME, SaversRealtime } from '../realtime/savers-realtime';
import { lockOrder, RefundService } from '../refunds/refund.service';
import { cancelTooLate, orderRefunded } from '../savers.errors';
import { SaversClock } from '../savers-clock';
import { ORDER_EVENT } from './orders.constants';

type Tx = Prisma.TransactionClient;

export type CancelledBy = 'CONSUMER' | 'BUSINESS' | 'ADMIN';

export interface CancelOptions {
  by: CancelledBy;
  /** Consumer: optional; business and admin: required by their routes. */
  reason: string | null;
  actor: { type: OrderActorType; ref: string | null };
  /** Refund reason when not the default for `by` (closure: STORE_CLOSED; recall: RECALL). */
  refundReason?: RefundReason;
  /** Admin cancels: whether the business pays the fee share (R-PAY-04). Business cancels always do. */
  businessCaused?: boolean;
}

/** CONTRACT §C C.5 cancel-preview. */
export interface CancelPreview {
  orderId: string;
  canCancel: boolean;
  cancelCutoffAt: string;
  refundMinor: number;
  currency: string;
  siteTimezone: string;
  blockedReason: 'TOO_LATE' | 'NOT_CANCELLABLE' | null;
}

/** CONTRACT §C C.5 cancel response. */
export interface CancelResult {
  orderId: string;
  status: 'CANCELLED_BY_CONSUMER';
  refundMinor: number;
  currency: string;
}

const STATUS_FOR: Record<CancelledBy, SaversOrderStatus> = {
  CONSUMER: SaversOrderStatus.CANCELLED_BY_CONSUMER,
  BUSINESS: SaversOrderStatus.CANCELLED_BY_BUSINESS,
  ADMIN: SaversOrderStatus.CANCELLED_BY_ADMIN,
};
const REFUND_REASON_FOR: Record<CancelledBy, RefundReason> = {
  CONSUMER: RefundReason.CONSUMER_CANCEL,
  BUSINESS: RefundReason.BUSINESS_CANCEL,
  ADMIN: RefundReason.ADMIN,
};
/** R-INV-04: units go back on sale only to a listing still selling (SOLD_OUT included: it becomes LIVE again). */
const RETURNABLE: readonly SaversListingStatus[] = [SaversListingStatus.LIVE, SaversListingStatus.PAUSED, SaversListingStatus.SOLD_OUT];

export const cancelCutoffAt = (order: Pick<SaversOrder, 'collectionStart' | 'cancellationCutoffMinutes'>): Date =>
  new Date(order.collectionStart.getTime() - order.cancellationCutoffMinutes * 60_000);

/**
 * Cancelling a paid order (SPEC §8.4 R-ORD-20/21, S9), shared by the consumer (C12.1), store closure (S9b) and Saveful
 * admins (portal PB2). One transaction: status, authorisations and code voided, event, units back on sale when the
 * listing still sells (R-INV-04), a full refund of what is left (Saveful absorbs the fee unless business-caused,
 * R-PAY-02/04) and outbox `savers.order.cancelled`. After commit: the refund is sent, socket `order.cancelled`, and a
 * business push unless the business cancelled it itself.
 */
@Injectable()
export class OrderCancellationService {
  private readonly logger = new Logger(OrderCancellationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly listings: ListingsService,
    private readonly outbox: OutboxService,
    private readonly refunds: RefundService,
    @Inject(SAVERS_BUSINESS_NOTIFIER) private readonly notifier: SaversBusinessNotifier,
    @Inject(SAVERS_REALTIME) private readonly realtime: SaversRealtime,
  ) {}

  /** C12.1: only the purchaser sees it (others 404). */
  async preview(consumer: Consumer, publicId: string): Promise<CancelPreview> {
    const order = await this.purchasersOrder(consumer, publicId);
    const site = await this.prisma.site.findUnique({ where: { id: order.siteId }, select: { timezone: true } });
    const cutoff = cancelCutoffAt(order);
    const open = order.status === SaversOrderStatus.AWAITING_COLLECTION && order.refundState !== OrderRefundState.FULL;
    const canCancel = open && this.clock.now() <= cutoff;
    return {
      orderId: order.publicId,
      canCancel,
      cancelCutoffAt: cutoff.toISOString(),
      refundMinor: canCancel ? order.grossMinor - order.refundedMinor : 0,
      currency: order.currency,
      siteTimezone: site?.timezone ?? 'UTC',
      blockedReason: canCancel ? null : open ? 'TOO_LATE' : 'NOT_CANCELLABLE',
    };
  }

  /** C12.1 cancel by the purchaser. A repeat returns the same answer. */
  async cancelByConsumer(consumer: Consumer, publicId: string, reason: string | null): Promise<CancelResult> {
    const order = await this.purchasersOrder(consumer, publicId);
    if (order.status !== SaversOrderStatus.CANCELLED_BY_CONSUMER) {
      await this.cancel(order.id, { by: 'CONSUMER', reason, actor: { type: OrderActorType.CONSUMER, ref: consumer.consumerRef } });
    }
    const refund = await this.prisma.refund.findUnique({ where: { idempotencyKey: cancelRefundKey(order.id) } });
    return { orderId: order.publicId, status: 'CANCELLED_BY_CONSUMER', refundMinor: refund?.amountMinor ?? 0, currency: order.currency };
  }

  /** Shared cancel. Throws the order's state error when it is not awaiting collection. */
  async cancel(orderId: number, opts: CancelOptions): Promise<{ order: SaversOrder; refund: Refund | null }> {
    const effects: AfterCommit = [];
    const result = await this.prisma.$transaction((tx) => this.cancelInTx(tx, orderId, opts, effects));
    if (!result.fresh) return { order: result.order, refund: null };
    await runAfter(effects, this.logger);
    await this.afterCancel(result.order, result.refund, opts.by, 'now');
    return { order: result.order, refund: result.refund };
  }

  /**
   * The cancel inside the caller's transaction (S9b store closure cancels many in one). `fresh` is false when it was
   * already cancelled the same way. The caller runs `effects` and {@link afterCancel} after the commit.
   */
  async cancelInTx(tx: Tx, orderId: number, opts: CancelOptions, effects: AfterCommit): Promise<{ order: SaversOrder; refund: Refund | null; fresh: boolean }> {
    const now = this.clock.now();
    const order = await lockOrder(tx, orderId);
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === STATUS_FOR[opts.by]) return { order, refund: null, fresh: false };
    if (order.status !== SaversOrderStatus.AWAITING_COLLECTION) throw redemptionStateError(order);
    if (order.refundState === OrderRefundState.FULL) throw orderRefunded();
    if (opts.by === 'CONSUMER' && now > cancelCutoffAt(order)) throw cancelTooLate({ cancelCutoffAt: cancelCutoffAt(order).toISOString() });

    const cancelled = await tx.saversOrder.update({
      where: { id: order.id },
      data: { status: STATUS_FOR[opts.by], cancelledAt: now, cancelReason: opts.reason },
    });
    await tx.collectionAuthorisation.updateMany({
      where: { orderId, status: CollectionAuthorisationStatus.ACTIVE },
      data: { status: CollectionAuthorisationStatus.VOID },
    });
    await tx.collectionCode.updateMany({ where: { orderId, status: 'ACTIVE' }, data: { status: 'VOID' } });
    await tx.orderEvent.create({
      data: { orderId, type: ORDER_EVENT.CANCELLED, actorType: opts.actor.type, actorRef: opts.actor.ref, data: { by: opts.by, reason: opts.reason } },
    });
    await this.returnStock(tx, orderId, now, effects);

    const refund = await this.refunds.create(tx, cancelled, {
      reason: opts.refundReason ?? REFUND_REASON_FOR[opts.by],
      businessCaused: opts.by === 'BUSINESS' ? true : (opts.businessCaused ?? false),
      actor: opts.actor,
      idempotencyKey: cancelRefundKey(orderId),
    });
    const purchaser = await tx.consumer.findUniqueOrThrow({ where: { id: order.purchaserId }, select: { consumerRef: true } });
    await this.outbox.add(tx, {
      type: 'savers.order.cancelled',
      aggregateType: 'SaversOrder',
      aggregateId: order.publicId,
      data: { orderId: order.publicId, purchaserRef: purchaser.consumerRef, by: opts.by, reason: opts.reason, refundMinor: refund.amountMinor },
      occurredAt: now,
    });
    return { order: cancelled, refund, fresh: true };
  }

  /** After the commit: socket, business push (not for its own cancels), and the refund sent now or by the queue. */
  async afterCancel(order: SaversOrder, refund: Refund | null, by: CancelledBy, send: 'now' | 'queue'): Promise<void> {
    this.realtime.orderCancelled({ siteId: order.siteId, orderId: order.publicId, shortRef: shortRef(order.reference), by });
    if (by !== 'BUSINESS') {
      await this.notifier.orderCancelled({ organisationId: order.organisationId, siteId: order.siteId, orderId: order.publicId, reference: order.reference, by });
    }
    if (refund) {
      if (send === 'now') await this.refunds.executeSafely(refund.id);
      else await this.refunds.enqueue(refund.id);
    }
    this.logger.log(JSON.stringify({ msg: 'savers order cancelled', orderId: order.publicId, by }));
  }

  /**
   * Admin remove (portal PB2; SPEC "admin remove → REMOVED"): the listing is removed, then every paid order with it
   * still awaiting collection is cancelled by ADMIN with a full refund. Returns how many orders were cancelled.
   */
  async removeListing(
    listingPublicId: string,
    reason: string,
    adminUserId: number,
    businessCaused = false,
    audit?: (tx: Tx, before: SaversListing, after: SaversListing) => Promise<void>,
  ): Promise<{ listing: SaversListing; cancelledOrders: number }> {
    const found = await this.prisma.saversListing.findUnique({ where: { publicId: listingPublicId }, select: { id: true } });
    if (!found) throw new NotFoundException('Listing not found');
    const listing = await this.listings.remove(found.id, reason, adminUserId, audit);
    const open = await this.prisma.saversOrder.findMany({
      where: { status: SaversOrderStatus.AWAITING_COLLECTION, lines: { some: { listingId: listing.id } } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    let cancelledOrders = 0;
    for (const { id } of open) {
      try {
        await this.cancel(id, { by: 'ADMIN', reason, actor: { type: OrderActorType.ADMIN, ref: String(adminUserId) }, businessCaused });
        cancelledOrders++;
      } catch (err) {
        // Collected or cancelled meanwhile: nothing to do for that order.
        this.logger.warn(`Listing ${listingPublicId} removed; order ${id} not cancelled: ${(err as Error).message}`);
      }
    }
    return { listing, cancelledOrders };
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  private async purchasersOrder(consumer: Consumer, publicId: string): Promise<SaversOrder> {
    const order = await this.prisma.saversOrder.findUnique({ where: { publicId } });
    if (!order || order.purchaserId !== consumer.id) throw new NotFoundException('Order not found');
    return order;
  }

  /** R-INV-04: before the listing's window ends and while it still sells, the units go back on sale. */
  private async returnStock(tx: Tx, orderId: number, now: Date, effects: AfterCommit): Promise<void> {
    const lines = await tx.saversOrderLine.findMany({ where: { orderId }, orderBy: { listingId: 'asc' } });
    for (const line of lines) {
      const listing = await this.listings.lock(tx, line.listingId);
      if (!RETURNABLE.includes(listing.status) || now >= listing.collectionEnd) continue;
      const before = remaining(listing);
      const updated = await tx.saversListing.update({ where: { id: listing.id }, data: { quantitySold: { decrement: line.quantity } } });
      await this.listings.onRemainingChanged(tx, updated, before, remaining(updated), effects);
    }
  }
}

/** One cancellation refund per order. */
export const cancelRefundKey = (orderId: number): string => `cancel:${orderId}`;
