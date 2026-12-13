import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AdminTaskType, Dispute, DisputeStatus, OrderPayoutState, PayoutKind, PayoutStatus, Prisma, SaversOrder } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { DisputeInfo, PAYMENT_PROVIDER, PaymentProvider } from '../../payments/payment-provider.interface';
import { DisputeEventHandler, PaymentEventsHub } from '../../payments/webhooks/payment-events.hub';
import { openAdminTask } from '../payouts/business-charges.service';
import { DISPUTE_LOST, LEDGER_TYPE } from '../payouts/payouts.constants';
import { PayoutsQueue } from '../payouts/payouts.queue';
import { lockOrder, RefundService } from '../refunds/refund.service';
import { SaversClock } from '../savers-clock';

type Tx = Prisma.TransactionClient;

/** Provider statuses that end a dispute. `warning_closed`: an inquiry that never became a chargeback. */
export function disputeStatusOf(providerStatus: string): DisputeStatus {
  if (providerStatus === 'lost') return DisputeStatus.LOST;
  if (providerStatus === 'won' || providerStatus === 'warning_closed') return DisputeStatus.WON;
  return DisputeStatus.OPEN;
}

/**
 * Disputes / chargebacks on Savers charges (SPEC §8.5 R-PAY-05, S9c). Every `charge.dispute.*` webhook re-reads the
 * dispute and syncs it ({@link onDisputeUpdated}); disputes on other charges are ignored. While OPEN the order's payout
 * is held (PayoutService checks it) and an admin task `DISPUTE_OPENED` is open. Ledger rows mirror the provider's
 * balance movements (withdrawn amount and fee, reinstatement); Saveful absorbs the dispute fee. Won → the held payout
 * is released. Lost → a business already paid gives back its share from the transfer (reversal, key
 * `dispute:{providerDisputeId}`), the rest as a business charge; an unpaid business is never paid. The business is not
 * notified (internal until portal PB2).
 */
@Injectable()
export class DisputeService implements DisputeEventHandler, OnModuleInit {
  private readonly logger = new Logger(DisputeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly hub: PaymentEventsHub,
    private readonly queue: PayoutsQueue,
    private readonly refunds: RefundService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  onModuleInit(): void {
    this.hub.registerDisputes(this);
  }

  async onDisputeUpdated(providerDisputeId: string): Promise<void> {
    const info = await this.provider.getDispute(providerDisputeId);
    if (!info.paymentIntentId) return;
    const found = await this.prisma.saversOrder.findUnique({ where: { paymentIntentId: info.paymentIntentId }, select: { id: true } });
    if (!found) return; // not a Savers order (billing, business-charge payments)

    const result = await this.prisma.$transaction(async (tx) => {
      const order = (await lockOrder(tx, found.id)) as SaversOrder;
      const now = this.clock.now();
      let dispute = await tx.dispute.findUnique({ where: { providerDisputeId: info.id } });
      const opened = !dispute;
      if (!dispute) {
        dispute = await tx.dispute.create({
          data: {
            orderId: order.id,
            providerDisputeId: info.id,
            providerChargeId: info.chargeId,
            amountMinor: info.amountMinor,
            currency: info.currency,
            reason: info.reason,
            providerStatus: info.status,
            openedAt: info.createdAt,
          },
        });
        await openAdminTask(tx, AdminTaskType.DISPUTE_OPENED, `dispute:${info.id}`, order.organisationId, order.id, {
          orderId: order.publicId,
          reference: order.reference,
          amountMinor: info.amountMinor,
          currency: info.currency,
          reason: info.reason,
        });
      }
      await this.recordMoves(tx, order, info);
      const status = disputeStatusOf(info.status);
      const closes = dispute.status === DisputeStatus.OPEN && status !== DisputeStatus.OPEN;
      await tx.dispute.update({
        where: { id: dispute.id },
        data: { providerStatus: info.status, ...(closes ? { status, closedAt: now } : {}) },
      });
      if (closes && status === DisputeStatus.LOST) await this.lose(tx, order, dispute, now);
      return { order, opened, closedAs: closes ? status : null };
    });

    if (result.opened) {
      this.logger.warn(JSON.stringify({ msg: 'savers dispute opened', disputeId: info.id, orderId: result.order.publicId, amountMinor: info.amountMinor }));
    }
    if (result.closedAs === DisputeStatus.WON) {
      if (result.order.payoutState === OrderPayoutState.PENDING) await this.queue.enqueue(result.order.id);
      this.logger.log(JSON.stringify({ msg: 'savers dispute won', disputeId: info.id, orderId: result.order.publicId }));
    } else if (result.closedAs === DisputeStatus.LOST) {
      await this.refunds.executeReversals(result.order.id);
      this.logger.warn(JSON.stringify({ msg: 'savers dispute lost', disputeId: info.id, orderId: result.order.publicId }));
    }
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  /** One ledger row per provider movement and part (amount, fee), each once (providerRef = balance transaction id). */
  private async recordMoves(tx: Tx, order: SaversOrder, info: DisputeInfo): Promise<void> {
    for (const move of info.balanceMoves) {
      if ((await tx.ledgerEntry.count({ where: { providerRef: move.id } })) > 0) continue;
      const rows: [string, number][] = [];
      if (move.amountMinor < 0) rows.push([LEDGER_TYPE.DISPUTE_WITHDRAWN, -move.amountMinor]);
      if (move.amountMinor > 0) rows.push([LEDGER_TYPE.DISPUTE_REINSTATED, move.amountMinor]);
      if (move.feeMinor > 0) rows.push([LEDGER_TYPE.DISPUTE_FEE, move.feeMinor]);
      if (move.feeMinor < 0) rows.push([LEDGER_TYPE.DISPUTE_FEE_RETURNED, -move.feeMinor]);
      for (const [type, amountMinor] of rows) {
        await tx.ledgerEntry.create({
          data: { orderId: order.id, organisationId: order.organisationId, type, amountMinor, currency: info.currency, providerRef: move.id, createdAt: this.clock.now() },
        });
      }
    }
  }

  /** A lost dispute: the business keeps nothing of this order. */
  private async lose(tx: Tx, order: SaversOrder, dispute: Dispute, now: Date): Promise<void> {
    const payout = await tx.payout.findFirst({ where: { orderId: order.id, kind: PayoutKind.PAYOUT } });
    if (payout?.providerTransferId) {
      const back = order.businessShareMinor ?? payout.amountMinor + payout.nettedMinor;
      const reversed = await tx.payout.aggregate({ where: { orderId: order.id, kind: PayoutKind.REVERSAL }, _sum: { amountMinor: true } });
      const alreadyBack = reversed._sum.amountMinor ?? 0;
      // What the business still has of this order: its current share (after refunds' reversals were taken).
      const holds = Math.max(0, payout.amountMinor - alreadyBack);
      const reverse = Math.min(back, holds);
      if (reverse > 0) {
        await tx.payout.create({
          data: {
            orderId: order.id,
            kind: PayoutKind.REVERSAL,
            payoutAccountId: payout.payoutAccountId,
            amountMinor: reverse,
            currency: order.currency,
            idempotencyKey: `dispute:${dispute.providerDisputeId}`,
          },
        });
      }
      if (back > reverse) {
        await tx.businessCharge.create({
          data: { organisationId: order.organisationId, orderId: order.id, reason: DISPUTE_LOST, amountMinor: back - reverse, currency: order.currency, createdAt: now },
        });
      }
      await tx.saversOrder.update({ where: { id: order.id }, data: { businessShareMinor: 0 } });
      return;
    }
    // Never transferred: it never will be. Charges netted into that payout are owed again.
    if (payout) {
      await tx.payout.updateMany({
        where: { id: payout.id, status: { in: [PayoutStatus.PENDING, PayoutStatus.FAILED] } },
        data: { status: PayoutStatus.FAILED, failureCode: DISPUTE_LOST },
      });
      if (payout.nettedMinor > 0) {
        await tx.businessCharge.create({
          data: { organisationId: order.organisationId, orderId: order.id, reason: DISPUTE_LOST, amountMinor: payout.nettedMinor, currency: order.currency, createdAt: now },
        });
      }
    }
    await tx.saversOrder.update({ where: { id: order.id }, data: { payoutState: OrderPayoutState.NOT_DUE } });
  }
}
