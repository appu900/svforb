import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  CollectionAuthorisation,
  CollectionAuthorisationStatus,
  CollectionHolderType,
  Consumer,
  GiftState,
  OrderActorType,
  OrderRefundState,
  OutcomePathway,
  Prisma,
  ReceiptAckState,
  RedemptionMethod,
  SaversOrder,
  SaversOrderStatus,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { OutboxService } from '../../outbox/outbox.service';
import { orderEventLines } from '../orders/order-event-data';
import { LISTING_STOCK_SOURCE } from '../listings/listings.constants';
import { PayoutsQueue } from '../payouts/payouts.queue';
import { StockService } from '../stock/stock.service';
import { SAVERS_REALTIME, SaversRealtime } from '../realtime/savers-realtime';
import {
  alreadyCollected,
  forbiddenSite,
  noShowFinal,
  notAuthorisedCollector,
  notInWindow,
  orderCancelled,
  orderRefunded,
  receiptAckNotRequired,
} from '../savers.errors';
import { SaversClock } from '../savers-clock';
import { COLLECTION_EVENT, shortRef } from './collections.constants';
import { writeLineOutcomes } from './food-outcomes';

type Tx = Prisma.TransactionClient;

/** Who redeems: the consumer swiping (C10) or staff handing over after a code check (B14). */
export type Redeemer =
  | { type: 'CONSUMER'; consumer: Consumer }
  | { type: 'BUSINESS_USER'; userId: number; siteId: number };

export interface RedemptionResult {
  status: 'COLLECTED';
  collectedAt: string;
}

/** CONTRACT §C C.4 order status for C10 polling. */
export interface ConsumerOrderStatusView {
  orderId: string;
  status: SaversOrderStatus;
  canSwipeNow: boolean;
  collectionStart: string;
  collectionEnd: string;
  lateUntil: string | null;
  collectedAt: string | null;
  redemptionMethod: RedemptionMethod | null;
  receiptAckState: ReceiptAckState;
}

const CANCELLED: readonly SaversOrderStatus[] = [
  SaversOrderStatus.CANCELLED_BY_CONSUMER,
  SaversOrderStatus.CANCELLED_BY_BUSINESS,
  SaversOrderStatus.CANCELLED_BY_ADMIN,
];

/** Latest moment the order can be redeemed (R-COL-01): window end, or the approved late time (R-ORD-31). */
export function redemptionDeadline(order: Pick<SaversOrder, 'collectionEnd' | 'lateUntil'>): Date {
  return order.lateUntil && order.lateUntil > order.collectionEnd ? order.lateUntil : order.collectionEnd;
}

export function inRedemptionWindow(order: Pick<SaversOrder, 'collectionStart' | 'collectionEnd' | 'lateUntil'>, now: Date): boolean {
  return order.collectionStart <= now && now <= redemptionDeadline(order);
}

/** R-COL-05: when nothing was updated, the caller gets the order's actual state. */
export function redemptionStateError(order: SaversOrder): Error {
  if (order.status === SaversOrderStatus.COLLECTED) {
    return alreadyCollected({ collectedAt: order.collectedAt?.toISOString() ?? null, method: order.redemptionMethod });
  }
  if (order.status === SaversOrderStatus.NO_SHOW) return noShowFinal();
  if (CANCELLED.includes(order.status)) return orderCancelled();
  if (order.status === SaversOrderStatus.AWAITING_COLLECTION) {
    if (order.refundState === OrderRefundState.FULL) return orderRefunded();
    return notInWindow({
      collectionStart: order.collectionStart.toISOString(),
      collectionEnd: order.collectionEnd.toISOString(),
      lateUntil: order.lateUntil?.toISOString() ?? null,
    });
  }
  // Not paid (PENDING_PAYMENT, PAYMENT_FAILED): nothing to collect.
  return new NotFoundException('Order not found');
}

/**
 * Collection (S8; SPEC §8.2 R-COL-04..10). One conditional UPDATE decides who wins: of any number of swipes and
 * handovers at once, exactly one collects (E4); the rest get the actual state. The same transaction voids every
 * authorisation and the code, records the event, the food outcome, the `savers.order.collected` outbox row, and
 * marks the payout due (`payoutState = PENDING`); the payout job is enqueued after commit (S8b).
 */
@Injectable()
export class RedemptionService {
  private readonly logger = new Logger(RedemptionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly outbox: OutboxService,
    @Inject(SAVERS_REALTIME) private readonly realtime: SaversRealtime,
    private readonly payouts: PayoutsQueue,
    private readonly stock: StockService,
  ) {}

  async redeem(publicId: string, by: Redeemer, idempotencyKey: string): Promise<RedemptionResult> {
    const order = await this.prisma.saversOrder.findUnique({ where: { publicId } });
    if (!order) throw new NotFoundException('Order not found');
    if (by.type === 'BUSINESS_USER' && order.siteId !== by.siteId) throw forbiddenSite();
    if (by.type === 'CONSUMER') await this.assertMayCollect(order, by.consumer);

    // R-COL-07: a retry of the redemption that won gets the same answer.
    if (order.status === SaversOrderStatus.COLLECTED && order.redemptionIdempotencyKey === idempotencyKey && order.collectedAt) {
      return { status: 'COLLECTED', collectedAt: order.collectedAt.toISOString() };
    }

    const now = this.clock.now();
    const method = by.type === 'CONSUMER' ? RedemptionMethod.CONSUMER_SWIPE : RedemptionMethod.RETAILER_CODE;
    const actorType = by.type === 'CONSUMER' ? OrderActorType.CONSUMER : OrderActorType.BUSINESS_USER;
    const actorRef = by.type === 'CONSUMER' ? by.consumer.consumerRef : String(by.userId);
    const consumerId = by.type === 'CONSUMER' ? by.consumer.id : null;
    const ack = method === RedemptionMethod.RETAILER_CODE ? ReceiptAckState.PENDING : ReceiptAckState.NOT_REQUIRED;

    const collected = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: number }[]>`
        UPDATE "savers_orders" SET
          "status" = 'COLLECTED', "collectedAt" = ${now}, "redemptionMethod" = ${method}::"RedemptionMethod",
          "redeemedByType" = ${actorType}::"OrderActorType", "redeemedByRef" = ${actorRef},
          "receiptAckState" = ${ack}::"ReceiptAckState", "payoutState" = 'PENDING',
          "redemptionIdempotencyKey" = ${idempotencyKey}, "updatedAt" = ${now}
        WHERE "id" = ${order.id}
          AND "status" = 'AWAITING_COLLECTION'
          AND "refundState" <> 'FULL'
          AND "collectionStart" <= ${now}
          AND ${now} <= GREATEST("collectionEnd", COALESCE("lateUntil", "collectionEnd"))
          AND (${consumerId}::int IS NULL OR EXISTS (
            SELECT 1 FROM "collection_authorisations" a
            WHERE a."orderId" = ${order.id} AND a."consumerId" = ${consumerId}::int AND a."status" = 'ACTIVE'))
        RETURNING "id"`;
      if (rows.length === 0) return null;
      return this.afterRedeem(tx, order.id, by, method, now);
    });

    if (!collected) {
      const actual = await this.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } });
      if (actual.status === SaversOrderStatus.COLLECTED && actual.redemptionIdempotencyKey === idempotencyKey && actual.collectedAt) {
        return { status: 'COLLECTED', collectedAt: actual.collectedAt.toISOString() };
      }
      throw redemptionStateError(actual);
    }
    this.realtime.orderCollected(collected.socket);
    await this.payouts.enqueue(order.id);
    this.logger.log(JSON.stringify({ msg: 'savers order collected', orderId: publicId, method }));
    return { status: 'COLLECTED', collectedAt: now.toISOString() };
  }

  /** `GET /internal/savers/orders/:publicId/status` (C10 polling). */
  async status(consumer: Consumer, publicId: string): Promise<ConsumerOrderStatusView> {
    const order = await this.prisma.saversOrder.findUnique({ where: { publicId }, include: { authorisations: true } });
    if (!order) throw new NotFoundException('Order not found');
    const mine = order.authorisations.filter((a) => a.consumerId === consumer.id);
    const visible = order.purchaserId === consumer.id || mine.some((a) => a.status === 'ACTIVE' || a.status === 'USED');
    if (!visible) throw new NotFoundException('Order not found');
    const now = this.clock.now();
    const canSwipeNow =
      order.status === SaversOrderStatus.AWAITING_COLLECTION &&
      order.refundState !== OrderRefundState.FULL &&
      mine.some((a) => a.status === CollectionAuthorisationStatus.ACTIVE) &&
      inRedemptionWindow(order, now);
    return {
      orderId: order.publicId,
      status: order.status,
      canSwipeNow,
      collectionStart: order.collectionStart.toISOString(),
      collectionEnd: order.collectionEnd.toISOString(),
      lateUntil: order.lateUntil?.toISOString() ?? null,
      collectedAt: order.collectedAt?.toISOString() ?? null,
      redemptionMethod: order.redemptionMethod,
      receiptAckState: order.receiptAckState,
    };
  }

  /** R-COL-04 / E21: the food recipient confirms a staff handover. Idempotent; never touches redemption or payout. */
  async acknowledgeReceipt(consumer: Consumer, publicId: string): Promise<{ receiptAckState: 'ACKNOWLEDGED' }> {
    const order = await this.prisma.saversOrder.findUnique({ where: { publicId }, include: { authorisations: true } });
    if (!order) throw new NotFoundException('Order not found');
    const recipientId = foodRecipientId(order, order.authorisations);
    if (recipientId !== consumer.id) {
      const related = order.purchaserId === consumer.id || order.authorisations.some((a) => a.consumerId === consumer.id);
      if (!related) throw new NotFoundException('Order not found');
      throw notAuthorisedCollector();
    }
    if (order.receiptAckState === ReceiptAckState.ACKNOWLEDGED) return { receiptAckState: 'ACKNOWLEDGED' };
    if (order.receiptAckState !== ReceiptAckState.PENDING) {
      throw receiptAckNotRequired({ status: order.status, redemptionMethod: order.redemptionMethod });
    }
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.saversOrder.updateMany({
        where: { id: order.id, receiptAckState: ReceiptAckState.PENDING },
        data: { receiptAckState: ReceiptAckState.ACKNOWLEDGED },
      });
      if (updated.count === 0) return; // a parallel call did it
      await tx.orderEvent.create({
        data: { orderId: order.id, type: COLLECTION_EVENT.RECEIPT_ACKNOWLEDGED, actorType: OrderActorType.CONSUMER, actorRef: consumer.consumerRef },
      });
      await this.outbox.add(tx, {
        type: 'savers.order.receipt_acknowledged',
        aggregateType: 'SaversOrder',
        aggregateId: order.publicId,
        data: { orderId: order.publicId, foodRecipientRef: consumer.consumerRef },
        occurredAt: now,
      });
    });
    return { receiptAckState: 'ACKNOWLEDGED' };
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  /** R-COL-06: the swiper must hold (or have held) an authorisation; revoked only → 403; strangers → 404. */
  private async assertMayCollect(order: SaversOrder, consumer: Consumer): Promise<void> {
    const mine = await this.prisma.collectionAuthorisation.findMany({ where: { orderId: order.id, consumerId: consumer.id } });
    if (mine.length === 0) {
      if (order.purchaserId === consumer.id) throw redemptionStateError(order);
      throw new NotFoundException('Order not found');
    }
    if (mine.every((a) => a.status === CollectionAuthorisationStatus.REVOKED)) throw notAuthorisedCollector();
  }

  /**
   * Product listings: the collected units leave stock on hand (StockMovement SOLD, ref = the order). Until now they
   * stayed committed on the listing's allocation for ever. Never fails a collection: a shortfall is only logged.
   */
  private async consumeStock(tx: Tx, order: { id: number; publicId: string }, by: Redeemer): Promise<void> {
    const lines = await tx.$queryRaw<{ quantity: number; listingRef: string }[]>`
      SELECT ln."quantity", l."publicId" AS "listingRef"
      FROM "savers_order_lines" ln JOIN "savers_listings" l ON l."id" = ln."listingId"
      WHERE ln."orderId" = ${order.id} AND l."productId" IS NOT NULL
      ORDER BY ln."id"`;
    for (const line of lines) {
      const done = await this.stock.consumeFromSource(
        { type: LISTING_STOCK_SOURCE, id: line.listingRef },
        line.quantity,
        { ref: { type: 'SAVERS_ORDER', id: order.publicId }, actorUserId: by.type === 'BUSINESS_USER' ? by.userId : null },
        tx,
      );
      if (done < line.quantity) {
        this.logger.warn(JSON.stringify({ msg: 'savers collection: stock allocation short', orderId: order.publicId, listingId: line.listingRef, units: line.quantity, consumed: done }));
      }
    }
  }

  private async afterRedeem(tx: Tx, orderId: number, by: Redeemer, method: RedemptionMethod, now: Date) {
    const order = await tx.saversOrder.findUniqueOrThrow({ where: { id: orderId }, include: { authorisations: true } });
    // Every other authorisation and the code die with the redemption (R-COL-09).
    if (by.type === 'CONSUMER') {
      await tx.collectionAuthorisation.updateMany({
        where: { orderId, consumerId: by.consumer.id, status: CollectionAuthorisationStatus.ACTIVE },
        data: { status: CollectionAuthorisationStatus.USED },
      });
    }
    await tx.collectionAuthorisation.updateMany({
      where: { orderId, status: CollectionAuthorisationStatus.ACTIVE },
      data: { status: CollectionAuthorisationStatus.VOID },
    });
    await tx.collectionCode.updateMany({
      where: { orderId, status: 'ACTIVE' },
      data: { status: method === RedemptionMethod.RETAILER_CODE ? 'USED' : 'VOID' },
    });
    // S10a: an accepted gift is now collected (sv1 notifies the purchaser from `savers.order.collected`).
    if (order.giftState === GiftState.ACCEPTED) {
      await tx.saversOrder.update({ where: { id: orderId }, data: { giftState: GiftState.COLLECTED } });
    }
    await tx.orderEvent.create({
      data: {
        orderId,
        type: COLLECTION_EVENT.REDEEMED,
        actorType: by.type === 'CONSUMER' ? OrderActorType.CONSUMER : OrderActorType.BUSINESS_USER,
        actorRef: by.type === 'CONSUMER' ? by.consumer.consumerRef : String(by.userId),
        data: { method, collectedAt: now.toISOString() },
      },
    });

    const { lines, view } = await orderEventLines(tx, orderId);
    await writeLineOutcomes(tx, order, lines, OutcomePathway.SOLD_TO_CONSUMER, now);
    await this.consumeStock(tx, order, by);

    const refs = await this.consumerRefs(tx, order);
    await this.outbox.add(tx, {
      type: 'savers.order.collected',
      aggregateType: 'SaversOrder',
      aggregateId: order.publicId,
      data: {
        orderId: order.publicId,
        purchaserRef: refs.purchaserRef,
        foodRecipientRef: refs.foodRecipientRef,
        // Staff handovers do not know who stood at the counter.
        collectorRef: by.type === 'CONSUMER' ? by.consumer.consumerRef : null,
        method,
        collectedAt: now.toISOString(),
        currency: order.currency,
        totalMinor: order.grossMinor,
        savingMinor: order.savingMinor,
        lines: view,
        receiptAckRequired: method === RedemptionMethod.RETAILER_CODE,
      },
      occurredAt: now,
    });
    return {
      socket: {
        orderId: order.publicId,
        siteId: order.siteId,
        shortRef: shortRef(order.reference),
        lines: lines.map((l) => ({ name: l.name, quantity: l.quantity })),
        collectedAt: now.toISOString(),
        method,
      },
    };
  }

  private async consumerRefs(tx: Tx, order: SaversOrder & { authorisations: CollectionAuthorisation[] }) {
    const recipientId = foodRecipientId(order, order.authorisations);
    const ids = [...new Set([order.purchaserId, recipientId])];
    const consumers = await tx.consumer.findMany({ where: { id: { in: ids } }, select: { id: true, consumerRef: true } });
    const ref = new Map(consumers.map((c) => [c.id, c.consumerRef]));
    return { purchaserRef: ref.get(order.purchaserId) as string, foodRecipientRef: ref.get(recipientId) as string };
  }
}

/** The person the food is for: an accepted gift recipient (S10), else the purchaser. */
export function foodRecipientId(order: Pick<SaversOrder, 'purchaserId'>, auths: CollectionAuthorisation[]): number {
  const gift = auths.find((a) => a.holderType === CollectionHolderType.GIFT_RECIPIENT && a.status !== CollectionAuthorisationStatus.REVOKED && a.consumerId !== null);
  return gift?.consumerId ?? order.purchaserId;
}
