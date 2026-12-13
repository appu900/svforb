import { Inject, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import {
  OrderActorType,
  OrderPayoutState,
  OrderRefundState,
  PayoutKind,
  PayoutStatus,
  Prisma,
  Refund,
  RefundReason,
  RefundStatus,
  SaversOrder,
  SaversOrderStatus,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { allocate } from '../../marketplace-core/money/allocation';
import { roundHalfUp } from '../../marketplace-core/money/round';
import { OutboxService } from '../../outbox/outbox.service';
import { PAYMENT_PROVIDER, PaymentProvider, RefundInfo } from '../../payments/payment-provider.interface';
import { PaymentEventsHub, RefundEventHandler } from '../../payments/webhooks/payment-events.hub';
import { ORDER_EVENT } from '../orders/orders.constants';
import { LEDGER_TYPE, REVERSAL_SHORTFALL } from '../payouts/payouts.constants';
import { PayoutsQueue } from '../payouts/payouts.queue';
import { idempotencyConflict, refundExceedsRemaining } from '../savers.errors';
import { SaversClock } from '../savers-clock';

type Tx = Prisma.TransactionClient;

export interface RefundActor {
  type: OrderActorType;
  ref: string | null;
}

export interface RefundRequest {
  /** Minor units; everything not yet refunded when omitted. */
  amountMinor?: number;
  reason: RefundReason;
  /** R-PAY-04: the fee share is charged to the business. */
  businessCaused: boolean;
  actor: RefundActor;
  /** Same key → the same refund; a different order or amount → 409 SAVERS_IDEMPOTENCY_CONFLICT. */
  idempotencyKey: string;
}

/** Orders that took the consumer's money. */
const PAID_STATUSES: readonly SaversOrderStatus[] = [
  SaversOrderStatus.AWAITING_COLLECTION,
  SaversOrderStatus.COLLECTED,
  SaversOrderStatus.NO_SHOW,
  SaversOrderStatus.CANCELLED_BY_CONSUMER,
  SaversOrderStatus.CANCELLED_BY_BUSINESS,
  SaversOrderStatus.CANCELLED_BY_ADMIN,
];
const PENDING_AGE_MS = 60_000;
const RECHECK_AGE_MS = 60 * 60_000;
const SWEEP_BATCH = 100;
const REVERSAL_MAX_ATTEMPTS = 8;

/**
 * Refunds (SPEC §8.5 R-PAY-02/03/04/08, S9). Two steps:
 *  1. {@link create} (inside the caller's transaction, order row locked): a PENDING Refund, counted at once in
 *     `refundedMinor` / `refundState`, so caps and later payouts see it.
 *  2. {@link execute} after commit: the provider refund (key `savers-refund:{id}`). When the provider confirms it
 *     (at once, or by the `refund.updated` webhook) {@link settle} applies the money effects once: ledger (CHARGE/FEE
 *     if the order never reached payout, REFUND, share adjustments), the recomputed split (R-PAY-03) on what is left
 *     after the refunds the provider confirmed, a transfer reversal of what the business got above its new share (the
 *     PAYOUT row is never edited, so a transfer in flight is never out of step), a business charge for what the
 *     transfer no longer holds (charges netted from it), the fee-share charge for a business-caused refund (R-PAY-04)
 *     and outbox `savers.order.refunded`. A failed refund is uncounted again and changes no money.
 * A refund the provider could not be asked for is retried by a job and by the payout sweep.
 */
@Injectable()
export class RefundService implements RefundEventHandler, OnModuleInit {
  private readonly logger = new Logger(RefundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly outbox: OutboxService,
    private readonly queue: PayoutsQueue,
    private readonly hub: PaymentEventsHub,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  onModuleInit(): void {
    this.hub.registerRefunds(this);
  }

  /** Standalone refund (admin, issue resolution later): its own transaction, then sent to the provider. */
  async refund(orderId: number, req: RefundRequest): Promise<Refund> {
    const refund = await this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, orderId);
      if (!order || !PAID_STATUSES.includes(order.status) || !order.paymentIntentId) throw new NotFoundException('Order not found');
      return this.create(tx, order, req);
    });
    await this.executeSafely(refund.id);
    return this.prisma.refund.findUniqueOrThrow({ where: { id: refund.id } });
  }

  /** Step 1, inside the caller's transaction with the order row locked (see {@link lockOrder}). */
  async create(tx: Tx, order: SaversOrder, req: RefundRequest): Promise<Refund> {
    const existing = await tx.refund.findUnique({ where: { idempotencyKey: req.idempotencyKey } });
    if (existing) {
      if (existing.orderId !== order.id || (req.amountMinor !== undefined && req.amountMinor !== existing.amountMinor)) throw idempotencyConflict();
      return existing;
    }
    const left = order.grossMinor - order.refundedMinor;
    const amountMinor = req.amountMinor ?? left;
    if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > left) throw refundExceedsRemaining({ remainingMinor: left });
    const refund = await tx.refund.create({
      data: {
        orderId: order.id,
        amountMinor,
        currency: order.currency,
        reason: req.reason,
        businessCaused: req.businessCaused,
        idempotencyKey: req.idempotencyKey,
        createdByType: req.actor.type,
        createdByRef: req.actor.ref,
      },
    });
    const refundedMinor = order.refundedMinor + amountMinor;
    await tx.saversOrder.update({ where: { id: order.id }, data: { refundedMinor, refundState: refundStateOf(order.grossMinor, refundedMinor) } });
    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        type: ORDER_EVENT.REFUND_REQUESTED,
        actorType: req.actor.type,
        actorRef: req.actor.ref,
        data: { refundId: refund.id, amountMinor, reason: req.reason, businessCaused: req.businessCaused },
      },
    });
    return refund;
  }

  /** Step 2 by the queue (store closure: many refunds after one commit, R-CLS-01). */
  async enqueue(refundId: number): Promise<void> {
    await this.queue.enqueueRefund(refundId);
  }

  /** Step 2 without throwing: a failure is queued for retry (and the sweep covers a failed enqueue). */
  async executeSafely(refundId: number): Promise<void> {
    try {
      await this.execute(refundId);
    } catch (err) {
      this.logger.warn(`Refund ${refundId} not sent yet, will retry: ${(err as Error).message}`);
      await this.queue.enqueueRefund(refundId);
    }
  }

  /** Step 2: ask the provider (once per refund) or re-read it, then apply its answer. Throws for job retries. */
  async execute(refundId: number): Promise<void> {
    const refund = await this.prisma.refund.findUnique({ where: { id: refundId }, include: { order: true } });
    if (!refund || refund.status !== RefundStatus.PENDING) {
      if (refund) await this.executeReversals(refund.orderId);
      return;
    }
    await this.ensureFee(refund.order);
    let info: RefundInfo;
    if (refund.providerRefundId) {
      info = await this.provider.getRefund(refund.providerRefundId);
    } else {
      if (!refund.order.paymentIntentId) throw new Error(`Order ${refund.order.publicId} has no payment`);
      info = await this.provider.refundPayment({
        paymentId: refund.order.paymentIntentId,
        amountMinor: refund.amountMinor,
        idempotencyKey: `savers-refund:${refund.id}`,
        reason: refund.reason,
      });
      await this.prisma.refund.updateMany({ where: { id: refund.id, providerRefundId: null }, data: { providerRefundId: info.id } });
    }
    await this.apply(refund.id, info);
  }

  /** Platform `refund.updated` / `refund.failed`. */
  async onRefundUpdated(providerRefundId: string): Promise<void> {
    const refund = await this.prisma.refund.findUnique({ where: { providerRefundId } });
    if (!refund) return;
    await this.apply(refund.id, await this.provider.getRefund(providerRefundId));
  }

  /** Refunds never sent or long pending, and reversals not yet made. Never throws. */
  async sweep(): Promise<void> {
    const now = this.clock.now().getTime();
    const stuck = await this.prisma.refund.findMany({
      where: {
        status: RefundStatus.PENDING,
        OR: [
          { providerRefundId: null, updatedAt: { lt: new Date(now - PENDING_AGE_MS) } },
          { providerRefundId: { not: null }, updatedAt: { lt: new Date(now - RECHECK_AGE_MS) } },
        ],
      },
      orderBy: { updatedAt: 'asc' },
      take: SWEEP_BATCH,
      select: { id: true },
    });
    for (const { id } of stuck) {
      try {
        await this.execute(id);
      } catch (err) {
        this.logger.warn(`Refund sweep: refund ${id} failed: ${(err as Error).message}`);
      }
    }
    const reversals = await this.prisma.payout.findMany({
      where: { kind: PayoutKind.REVERSAL, status: { in: [PayoutStatus.PENDING, PayoutStatus.FAILED] }, attempts: { lt: REVERSAL_MAX_ATTEMPTS } },
      distinct: ['orderId'],
      take: SWEEP_BATCH,
      select: { orderId: true },
    });
    for (const { orderId } of reversals) await this.executeReversals(orderId);
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  private async apply(refundId: number, info: RefundInfo): Promise<void> {
    if (info.status === 'succeeded') await this.settle(refundId);
    else if (info.status === 'failed' || info.status === 'canceled') await this.fail(refundId, info.failureReason ?? info.status);
  }

  private async settle(refundId: number): Promise<void> {
    const now = this.clock.now();
    const settled = await this.prisma.$transaction(async (tx) => {
      const pending = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
      const order = (await lockOrder(tx, pending.orderId)) as SaversOrder;
      const moved = await tx.refund.updateMany({ where: { id: refundId, status: RefundStatus.PENDING }, data: { status: RefundStatus.SUCCEEDED } });
      if (moved.count === 0) return false;
      const refund = { ...pending, status: RefundStatus.SUCCEEDED };
      const ledger = (type: string, amountMinor: number, providerRef: string | null) =>
        tx.ledgerEntry.create({ data: { orderId: order.id, organisationId: order.organisationId, type, amountMinor, currency: order.currency, providerRef, createdAt: now } });

      // A cancelled order never reached payout: its charge and fee are recorded with its first refund.
      const payment = order.paymentIntentId ? await tx.paymentRecord.findUnique({ where: { providerPaymentId: order.paymentIntentId } }) : null;
      const feeMinor = order.feeMinor ?? payment?.feeMinor ?? null;
      if ((await tx.ledgerEntry.count({ where: { orderId: order.id, type: LEDGER_TYPE.CHARGE } })) === 0) {
        await ledger(LEDGER_TYPE.CHARGE, order.grossMinor, payment?.chargeId ?? null);
        if (feeMinor !== null) await ledger(LEDGER_TYPE.FEE, feeMinor, payment?.balanceTxnId ?? null);
      }
      await ledger(LEDGER_TYPE.REFUND, refund.amountMinor, refund.providerRefundId);

      // R-PAY-04: the business pays the fee share of a refund it caused (netted from later payouts, S9b).
      if (refund.businessCaused && feeMinor) {
        const share = roundHalfUp(feeMinor * refund.amountMinor, order.grossMinor);
        if (share > 0) {
          await tx.businessCharge.create({
            data: { organisationId: order.organisationId, orderId: order.id, refundId: refund.id, reason: refund.reason, amountMinor: share, currency: order.currency, createdAt: now },
          });
        }
      }

      // R-PAY-03: the split on what is left after confirmed refunds (pending ones may still fail). Before the payout
      // there is nothing to adjust: the payout uses the same base. After it, the business gives back what it got
      // above its new share, from the transfer while it holds enough (the reversal waits for a transfer in flight).
      const payout = await tx.payout.findFirst({ where: { orderId: order.id, kind: PayoutKind.PAYOUT } });
      if (payout && feeMinor !== null && order.businessShareMinor !== null) {
        const split = allocate({
          grossMinor: order.grossMinor - (await succeededRefundsMinor(tx, order.id)),
          feeMinor,
          commissionBps: order.commissionBps,
          donationEnabled: order.donationEnabled,
          donationShareBps: order.donationShareBps,
        });
        const back = order.businessShareMinor - split.businessShareMinor;
        if (back > 0) {
          // Every reversal row counts (failed ones are retried, never re-created).
          const reversed = await tx.payout.aggregate({ where: { orderId: order.id, kind: PayoutKind.REVERSAL }, _sum: { amountMinor: true } });
          const holds = Math.max(0, payout.amountMinor - (reversed._sum.amountMinor ?? 0));
          const reverse = Math.min(back, holds);
          if (reverse > 0) {
            await tx.payout.create({
              data: {
                orderId: order.id,
                kind: PayoutKind.REVERSAL,
                payoutAccountId: payout.payoutAccountId,
                amountMinor: reverse,
                currency: order.currency,
                idempotencyKey: `reversal:${refund.id}`,
              },
            });
          }
          // Charges netted from this payout left the transfer short: the rest is owed like any business charge.
          if (back > reverse) {
            await tx.businessCharge.create({
              data: { organisationId: order.organisationId, orderId: order.id, reason: REVERSAL_SHORTFALL, amountMinor: back - reverse, currency: order.currency, createdAt: now },
            });
          }
        }
        // A share below 0 (net ≤ 0: the fee is not covered) is the fee itself, already in the FEE row: count to 0 only.
        const commissionDown = Math.max(0, order.savefulShareMinor ?? 0) - Math.max(0, split.savefulShareMinor);
        const donationDown = (order.donationMinor ?? 0) - split.donationMinor;
        if (commissionDown > 0) await ledger(LEDGER_TYPE.COMMISSION_ADJUSTMENT, commissionDown, null);
        if (donationDown > 0) await ledger(LEDGER_TYPE.DONATION_ADJUSTMENT, donationDown, null);
        await tx.saversOrder.update({
          where: { id: order.id },
          data: { businessShareMinor: split.businessShareMinor, savefulShareMinor: split.savefulShareMinor, donationMinor: split.donationMinor },
        });
      }

      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: ORDER_EVENT.REFUNDED,
          actorType: OrderActorType.PROVIDER,
          actorRef: refund.providerRefundId,
          data: { refundId: refund.id, amountMinor: refund.amountMinor },
        },
      });
      // A late payment for stock already gone was never confirmed to sv1: the app shows that refund itself (S7b).
      if (order.status === SaversOrderStatus.PAYMENT_FAILED) return true;
      const confirmedMinor = await succeededRefundsMinor(tx, order.id);
      const purchaser = await tx.consumer.findUniqueOrThrow({ where: { id: order.purchaserId }, select: { consumerRef: true } });
      await this.outbox.add(tx, {
        type: 'savers.order.refunded',
        aggregateType: 'SaversOrder',
        aggregateId: order.publicId,
        data: {
          orderId: order.publicId,
          purchaserRef: purchaser.consumerRef,
          refundMinor: refund.amountMinor,
          totalRefundedMinor: confirmedMinor,
          partial: confirmedMinor < order.grossMinor,
        },
        occurredAt: now,
      });
      return true;
    });
    if (!settled) return;
    this.logger.log(JSON.stringify({ msg: 'savers refund succeeded', refundId }));
    await this.executeReversals((await this.prisma.refund.findUniqueOrThrow({ where: { id: refundId } })).orderId);
  }

  private async fail(refundId: number, reason: string): Promise<void> {
    const failed = await this.prisma.$transaction(async (tx) => {
      const pending = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
      const order = (await lockOrder(tx, pending.orderId)) as SaversOrder;
      const moved = await tx.refund.updateMany({ where: { id: refundId, status: RefundStatus.PENDING }, data: { status: RefundStatus.FAILED, failureReason: reason } });
      if (moved.count === 0) return null;
      const refundedMinor = Math.max(0, order.refundedMinor - pending.amountMinor);
      await tx.saversOrder.update({ where: { id: order.id }, data: { refundedMinor, refundState: refundStateOf(order.grossMinor, refundedMinor) } });
      await tx.orderEvent.create({
        data: { orderId: order.id, type: ORDER_EVENT.REFUND_FAILED, actorType: OrderActorType.PROVIDER, actorRef: pending.providerRefundId, data: { refundId, reason } },
      });
      return order;
    });
    if (failed) {
      this.logger.error(JSON.stringify({ alert: 'SAVERS_REFUND_FAILED', msg: 'savers refund failed', refundId, orderId: failed.publicId, reason }));
    }
  }

  /** The actual fee is needed for the ledger and the fee-share charge; read it once if the paid webhook lacked it. */
  private async ensureFee(order: SaversOrder): Promise<void> {
    if (order.feeMinor !== null || !order.paymentIntentId) return;
    const record = await this.prisma.paymentRecord.findUnique({ where: { providerPaymentId: order.paymentIntentId } });
    if (record?.feeMinor !== null && record?.feeMinor !== undefined) return;
    try {
      const s = await this.provider.getPaymentSettlement(order.paymentIntentId);
      if (s.feeMinor === null) return;
      await this.prisma.paymentRecord.updateMany({
        where: { providerPaymentId: order.paymentIntentId },
        data: { feeMinor: s.feeMinor, chargeId: s.chargeId, balanceTxnId: s.balanceTxnId },
      });
    } catch (err) {
      this.logger.warn(`Fee for order ${order.publicId} not available: ${(err as Error).message}`);
    }
  }

  /** Transfer reversals due for the order (R-PAY-03 refunds, R-PAY-05 lost disputes), each once by its key. Never throws. */
  async executeReversals(orderId: number): Promise<void> {
    const due = await this.prisma.payout.findMany({
      where: { orderId, kind: PayoutKind.REVERSAL, status: { in: [PayoutStatus.PENDING, PayoutStatus.FAILED] }, attempts: { lt: REVERSAL_MAX_ATTEMPTS } },
      orderBy: { id: 'asc' },
    });
    if (due.length === 0) return;
    const transfer = await this.prisma.payout.findFirst({ where: { orderId, kind: PayoutKind.PAYOUT } });
    if (!transfer?.providerTransferId) return;
    for (const reversal of due) {
      try {
        const id = await this.provider.reverseTransfer({
          transferId: transfer.providerTransferId,
          amountMinor: reversal.amountMinor,
          idempotencyKey: reversal.idempotencyKey,
        });
        await this.prisma.$transaction(async (tx) => {
          const moved = await tx.payout.updateMany({
            where: { id: reversal.id, status: { in: [PayoutStatus.PENDING, PayoutStatus.FAILED] } },
            data: { status: PayoutStatus.PAID, providerTransferId: id, failureCode: null, attempts: { increment: 1 } },
          });
          if (moved.count === 0) return;
          const order = await tx.saversOrder.findUniqueOrThrow({ where: { id: orderId } });
          await tx.ledgerEntry.create({
            data: {
              orderId,
              organisationId: order.organisationId,
              type: LEDGER_TYPE.REVERSAL,
              amountMinor: reversal.amountMinor,
              currency: reversal.currency,
              providerRef: id,
              createdAt: this.clock.now(),
            },
          });
          await tx.saversOrder.update({ where: { id: orderId }, data: { payoutState: OrderPayoutState.ADJUSTED } });
        });
      } catch (err) {
        const code = (err as Error & { code?: string }).code ?? 'reversal_failed';
        await this.prisma.payout.updateMany({
          where: { id: reversal.id, status: { in: [PayoutStatus.PENDING, PayoutStatus.FAILED] } },
          data: { status: PayoutStatus.FAILED, failureCode: code, attempts: { increment: 1 } },
        });
        this.logger.error(JSON.stringify({ msg: 'savers transfer reversal failed', payoutId: reversal.id, code }));
      }
    }
  }
}

/** Locks the order row for the rest of the transaction (same lock as checkout, payment and payout). */
export async function lockOrder(tx: Tx, orderId: number): Promise<SaversOrder | null> {
  await tx.$queryRaw`SELECT "id" FROM "savers_orders" WHERE "id" = ${orderId} FOR UPDATE`;
  return tx.saversOrder.findUnique({ where: { id: orderId } });
}

/** What the provider has given back so far (pending refunds may still fail, so splits never count them). */
export async function succeededRefundsMinor(tx: Tx, orderId: number): Promise<number> {
  const sum = await tx.refund.aggregate({ where: { orderId, status: RefundStatus.SUCCEEDED }, _sum: { amountMinor: true } });
  return sum._sum.amountMinor ?? 0;
}

export function refundStateOf(grossMinor: number, refundedMinor: number): OrderRefundState {
  if (refundedMinor <= 0) return OrderRefundState.NONE;
  return refundedMinor >= grossMinor ? OrderRefundState.FULL : OrderRefundState.PARTIAL;
}
