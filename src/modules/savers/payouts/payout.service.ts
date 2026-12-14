import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DisputeStatus, OrderPayoutState, Payout, PayoutKind, PayoutStatus, Prisma, SaversOrder, SaversOrderStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { succeededRefundsMinor } from '../refunds/refund.service';
import { BusinessChargesService } from './business-charges.service';
import { allocate } from '../../marketplace-core/money/allocation';
import { PAYMENT_PROVIDER, PaymentProvider } from '../../payments/payment-provider.interface';
import { payoutAccountReady } from '../../payments/payout-accounts.service';
import { ConnectPayoutOutcome, PaymentEventsHub, PayoutEventHandler } from '../../payments/webhooks/payment-events.hub';
import { SAVERS_BUSINESS_NOTIFIER, SaversBusinessNotifier } from '../notifications/savers-business-notifier';
import { SaversClock } from '../savers-clock';
import { ACCOUNT_NOT_READY, DISPUTED, LEDGER_TYPE, PAYOUT_SWEEP_BATCH, payoutIdempotencyKey } from './payouts.constants';
import { PayoutsQueue } from './payouts.queue';

type Tx = Prisma.TransactionClient;

/** Why `pay` stopped; specs and logs read it. */
export type PayoutResult = 'TRANSFERRED' | 'NOTHING_TO_PAY' | 'HELD' | 'ALREADY_SENT' | 'NOT_DUE';

const DUE_STATUSES: readonly SaversOrderStatus[] = [SaversOrderStatus.COLLECTED, SaversOrderStatus.NO_SHOW];
const RETRYABLE: readonly PayoutStatus[] = [PayoutStatus.PENDING, PayoutStatus.FAILED];

/**
 * Exactly-once payout per order (SPEC §8.5 R-PAY-01/06/08, ARCHITECTURE §5). On COLLECTED or NO_SHOW the order's
 * `payoutState` is PENDING and this transfers `allocate()`'s business share to the connected account, once:
 *  1. the actual fee and charge (re-read from the provider if the paid webhook did not have them yet);
 *  2. one transaction, under the order row lock: the PAYOUT row (partial unique per order), the shares on the order
 *     and the CHARGE / FEE / COMMISSION / DONATION ledger rows, written only with the row;
 *  3. account not ready → held (`ACCOUNT_NOT_READY`, PENDING), retried when the account is ready again and by the sweep;
 *  4. provider transfer with idempotency key `payout:{orderId}` and `source_transaction` = the charge;
 *  5. PROCESSING + TRANSFER ledger row; a failure → FAILED and the job retries with the same key.
 * Connect `payout.paid` / `payout.failed` then move the transfers it contained to PAID / FAILED.
 */
@Injectable()
export class PayoutService implements PayoutEventHandler, OnModuleInit {
  private readonly logger = new Logger(PayoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly queue: PayoutsQueue,
    private readonly hub: PaymentEventsHub,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(SAVERS_BUSINESS_NOTIFIER) private readonly notifier: SaversBusinessNotifier,
    private readonly charges: BusinessChargesService,
  ) {}

  onModuleInit(): void {
    this.hub.registerPayouts(this);
  }

  async pay(orderId: number, opts: { finalAttempt: boolean } = { finalAttempt: false }): Promise<PayoutResult> {
    const order = await this.prisma.saversOrder.findUnique({ where: { id: orderId } });
    if (!order || !DUE_STATUSES.includes(order.status) || order.payoutState === OrderPayoutState.NOT_DUE) return 'NOT_DUE';
    const existing = await this.prisma.payout.findFirst({ where: { orderId, kind: PayoutKind.PAYOUT } });
    if (existing && !RETRYABLE.includes(existing.status)) return 'ALREADY_SENT';
    // R-PAY-05 (S9c): no transfer while the charge is disputed; never after a lost dispute.
    const dispute = await this.prisma.dispute.findFirst({ where: { orderId, status: { in: [DisputeStatus.OPEN, DisputeStatus.LOST] } }, select: { status: true } });
    if (dispute?.status === DisputeStatus.LOST) return 'NOT_DUE';
    if (dispute) {
      if (existing) await this.prisma.payout.updateMany({ where: { id: existing.id, status: { in: [...RETRYABLE] } }, data: { failureCode: DISPUTED } });
      this.logger.warn(JSON.stringify({ msg: 'savers payout held: disputed', orderId: order.publicId }));
      return 'HELD';
    }

    const settlement = await this.settlement(order);
    const account = await this.prisma.payoutAccount.findUnique({ where: { organisationId: order.organisationId } });
    if (!account) {
      this.logger.warn(JSON.stringify({ msg: 'savers payout held: no payout account', orderId: order.publicId }));
      return 'HELD';
    }

    const payout = await this.prisma.$transaction((tx) => this.prepare(tx, order, account.id, settlement));
    if (!RETRYABLE.includes(payout.status)) return 'ALREADY_SENT';
    if (payout.amountMinor === 0) {
      await this.prisma.$transaction(async (tx) => {
        await tx.payout.updateMany({ where: { id: payout.id, status: { in: [...RETRYABLE] } }, data: { status: PayoutStatus.PAID, failureCode: null } });
        await tx.saversOrder.update({ where: { id: orderId }, data: { payoutState: OrderPayoutState.PAID } });
      });
      return 'NOTHING_TO_PAY';
    }
    if (!payoutAccountReady(account)) {
      await this.prisma.payout.updateMany({ where: { id: payout.id, status: PayoutStatus.PENDING }, data: { failureCode: ACCOUNT_NOT_READY } });
      this.logger.warn(JSON.stringify({ msg: 'savers payout held: account not ready', orderId: order.publicId }));
      return 'HELD';
    }

    let transferId: string;
    try {
      transferId = await this.provider.createTransfer({
        amountMinor: payout.amountMinor,
        currency: payout.currency,
        destination: account.providerAccountId,
        sourceTransaction: settlement.chargeId,
        transferGroup: order.reference,
        orderId: order.publicId,
        idempotencyKey: payout.idempotencyKey,
      });
    } catch (err) {
      await this.recordFailure(order, payout, err as Error, opts.finalAttempt);
      throw err;
    }

    await this.prisma.$transaction(async (tx) => {
      // Conditional: a parallel run that already recorded the same transfer wins; nothing is written twice.
      const moved = await tx.payout.updateMany({
        where: { id: payout.id, status: { in: [...RETRYABLE] } },
        data: { status: PayoutStatus.PROCESSING, providerTransferId: transferId, failureCode: null, attempts: { increment: 1 } },
      });
      if (moved.count === 0) return;
      await this.ledger(tx, order, LEDGER_TYPE.TRANSFER, payout.amountMinor, transferId);
      await tx.saversOrder.update({ where: { id: orderId }, data: { payoutState: OrderPayoutState.PROCESSING } });
    });
    this.logger.log(JSON.stringify({ msg: 'savers payout transferred', orderId: order.publicId, transferId, amountMinor: payout.amountMinor }));
    return 'TRANSFERRED';
  }

  /** Due orders never enqueued, or held while the account was not ready. Errors are logged, never thrown. */
  async sweep(): Promise<number> {
    const due = await this.prisma.saversOrder.findMany({
      where: { payoutState: OrderPayoutState.PENDING, status: { in: [...DUE_STATUSES] }, disputes: { none: { status: { in: [DisputeStatus.OPEN, DisputeStatus.LOST] } } } },
      orderBy: { updatedAt: 'asc' },
      take: PAYOUT_SWEEP_BATCH,
      select: { id: true },
    });
    let sent = 0;
    for (const { id } of due) {
      try {
        if ((await this.pay(id)) === 'TRANSFERRED') sent++;
      } catch (err) {
        this.logger.warn(`Payout sweep: order ${id} failed: ${(err as Error).message}`);
      }
    }
    return sent;
  }

  async onPayoutAccountReady(organisationId: number): Promise<void> {
    const held = await this.prisma.saversOrder.findMany({
      where: { organisationId, payoutState: OrderPayoutState.PENDING, status: { in: [...DUE_STATUSES] }, disputes: { none: { status: { in: [DisputeStatus.OPEN, DisputeStatus.LOST] } } } },
      select: { id: true },
      take: PAYOUT_SWEEP_BATCH,
    });
    for (const { id } of held) await this.queue.enqueue(id);
  }

  /** Connect `payout.paid` / `payout.failed` (R-PAY-06): the transfers the bank payout contained. */
  async onConnectPayout(accountId: string, payoutId: string, outcome: ConnectPayoutOutcome, failureCode: string | null): Promise<void> {
    const account = await this.prisma.payoutAccount.findUnique({ where: { providerAccountId: accountId } });
    if (!account) return;
    const transferIds = await this.provider.listPayoutTransferIds(accountId, payoutId);
    if (transferIds.length === 0) return;
    const rows = await this.prisma.payout.findMany({
      where: { providerTransferId: { in: transferIds }, payoutAccountId: account.id, kind: PayoutKind.PAYOUT },
      select: { id: true, orderId: true },
    });
    if (rows.length === 0) return;
    const status = outcome === 'PAID' ? PayoutStatus.PAID : PayoutStatus.FAILED;
    const orderState = outcome === 'PAID' ? OrderPayoutState.PAID : OrderPayoutState.FAILED;
    await this.prisma.$transaction(async (tx) => {
      await tx.payout.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { status, providerPayoutId: payoutId, failureCode: outcome === 'FAILED' ? (failureCode ?? 'payout_failed') : null },
      });
      await tx.saversOrder.updateMany({
        where: { id: { in: rows.map((r) => r.orderId) }, payoutState: { in: [OrderPayoutState.PROCESSING, OrderPayoutState.PAID, OrderPayoutState.FAILED] } },
        data: { payoutState: orderState },
      });
    });
    this.logger.log(JSON.stringify({ msg: `savers bank payout ${outcome.toLowerCase()}`, payoutId, transfers: rows.length }));
    if (outcome === 'FAILED') await this.notifier.payoutFailed({ organisationId: account.organisationId, reference: null });
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  /** Actual fee and charge (ARCHITECTURE §5); re-read when the paid webhook ran before the balance transaction existed. */
  private async settlement(order: SaversOrder): Promise<{ feeMinor: number; chargeId: string; balanceTxnId: string | null }> {
    const record = order.paymentIntentId
      ? await this.prisma.paymentRecord.findUnique({ where: { providerPaymentId: order.paymentIntentId } })
      : null;
    if (order.feeMinor !== null && record?.chargeId) {
      return { feeMinor: order.feeMinor, chargeId: record.chargeId, balanceTxnId: record.balanceTxnId };
    }
    if (!order.paymentIntentId) throw new Error(`Order ${order.publicId} has no payment`);
    const s = await this.provider.getPaymentSettlement(order.paymentIntentId);
    if (s.feeMinor === null || !s.chargeId) throw new Error(`Fee for order ${order.publicId} not available yet`);
    await this.prisma.$transaction([
      this.prisma.saversOrder.update({ where: { id: order.id }, data: { feeMinor: s.feeMinor } }),
      this.prisma.paymentRecord.updateMany({
        where: { providerPaymentId: order.paymentIntentId },
        data: { feeMinor: s.feeMinor, chargeId: s.chargeId, balanceTxnId: s.balanceTxnId },
      }),
    ]);
    return { feeMinor: s.feeMinor, chargeId: s.chargeId, balanceTxnId: s.balanceTxnId };
  }

  /** The PAYOUT row and its split, once per order (row lock + partial unique index). */
  private async prepare(
    tx: Tx,
    order: SaversOrder,
    payoutAccountId: number,
    settlement: { feeMinor: number; chargeId: string; balanceTxnId: string | null },
  ): Promise<Payout> {
    await tx.$queryRaw`SELECT "id" FROM "savers_orders" WHERE "id" = ${order.id} FOR UPDATE`;
    const existing = await tx.payout.findFirst({ where: { orderId: order.id, kind: PayoutKind.PAYOUT } });
    if (existing) return existing;
    // Only refunds the provider confirmed: a pending one may still fail (S9b); when it succeeds it adjusts the payout.
    const split = allocate({
      grossMinor: order.grossMinor - (await succeededRefundsMinor(tx, order.id)),
      feeMinor: settlement.feeMinor,
      commissionBps: order.commissionBps,
      donationEnabled: order.donationEnabled,
      donationShareBps: order.donationShareBps,
    });
    // R-PAY-04 (S9b): the organisation's open business charges come off this payout, never below 0.
    const takes = await this.charges.takeFromPayout(tx, order.organisationId, order.currency, split.businessShareMinor);
    const nettedMinor = takes.reduce((sum, t) => sum + t.amountMinor, 0);
    const payout = await tx.payout.create({
      data: {
        orderId: order.id,
        kind: PayoutKind.PAYOUT,
        payoutAccountId,
        amountMinor: split.businessShareMinor - nettedMinor,
        nettedMinor,
        currency: order.currency,
        idempotencyKey: payoutIdempotencyKey(order.id),
      },
    });
    await this.charges.recordNetting(tx, takes, payout, order);
    await tx.saversOrder.update({
      where: { id: order.id },
      data: { businessShareMinor: split.businessShareMinor, savefulShareMinor: split.savefulShareMinor, donationMinor: split.donationMinor },
    });
    // A refund settled before the payout already recorded the charge and fee (S9).
    if ((await tx.ledgerEntry.count({ where: { orderId: order.id, type: LEDGER_TYPE.CHARGE } })) === 0) {
      await this.ledger(tx, order, LEDGER_TYPE.CHARGE, order.grossMinor, settlement.chargeId);
      await this.ledger(tx, order, LEDGER_TYPE.FEE, settlement.feeMinor, settlement.balanceTxnId);
    }
    if (split.savefulShareMinor > 0) await this.ledger(tx, order, LEDGER_TYPE.COMMISSION, split.savefulShareMinor, null);
    if (split.donationMinor > 0) await this.ledger(tx, order, LEDGER_TYPE.DONATION, split.donationMinor, null);
    return payout;
  }

  private async recordFailure(order: SaversOrder, payout: Payout, err: Error, finalAttempt: boolean): Promise<void> {
    const code = (err as Error & { code?: string }).code ?? 'transfer_failed';
    await this.prisma.$transaction(async (tx) => {
      const failed = await tx.payout.updateMany({
        where: { id: payout.id, status: { in: [...RETRYABLE] } },
        data: { status: PayoutStatus.FAILED, failureCode: code, attempts: { increment: 1 } },
      });
      if (failed.count === 1) await tx.saversOrder.update({ where: { id: order.id }, data: { payoutState: OrderPayoutState.FAILED } });
    });
    this.logger.error(JSON.stringify({ msg: 'savers payout transfer failed', orderId: order.publicId, code, finalAttempt }));
    if (finalAttempt) await this.notifier.payoutFailed({ organisationId: order.organisationId, reference: order.reference });
  }

  private async ledger(tx: Tx, order: SaversOrder, type: string, amountMinor: number, providerRef: string | null): Promise<void> {
    await tx.ledgerEntry.create({
      data: { orderId: order.id, organisationId: order.organisationId, type, amountMinor, currency: order.currency, providerRef, createdAt: this.clock.now() },
    });
  }
}
