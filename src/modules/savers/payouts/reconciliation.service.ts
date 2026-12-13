import { Inject, Injectable, Logger } from '@nestjs/common';
import { PayoutKind, Prisma, ReconciliationStatus, RefundStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { BalanceTxnInfo, PAYMENT_PROVIDER, PaymentProvider } from '../../payments/payment-provider.interface';
import { SaversClock } from '../savers-clock';
import { LEDGER_TYPE } from './payouts.constants';

const DAY_MS = 24 * 60 * 60_000;
/** Order references (transfer_group of Savers charges and transfers). */
const SAVERS_GROUP = /^SV-[0-9A-HJKMNP-TV-Z]{6}$/;
const MAX_DETAILS = 200;

export interface Mismatch {
  /** charge | refund | transfer | transfer_reversal | dispute | business_charge_payment | ledger */
  kind: string;
  /** the provider object id or balance transaction id */
  ref: string;
  problem: 'MISSING_IN_SAVERS' | 'MISSING_AT_PROVIDER' | 'AMOUNT' | 'FEE' | 'STATUS';
  expected?: number | string | null;
  actual?: number | string | null;
}

export interface ReconciliationResult {
  day: string;
  status: ReconciliationStatus;
  checked: number;
  mismatches: Mismatch[];
}

/**
 * Daily reconciliation (SPEC §8.5 R-PAY-08, S9c). For the previous UTC day, every Savers balance transaction on the
 * platform account (charges of orders and of business charges, their refunds and disputes, transfers and reversals)
 * must match svforb's record of it, amount and fee: payment_records, business_charge_collections, refunds, payouts,
 * the dispute ledger rows. And the other way: what svforb recorded that day (ledger TRANSFER, REFUND, REVERSAL,
 * BUSINESS_CHARGE_COLLECTED) must be at the provider, looked up a day either side (a refund settles after it is
 * created). Each mismatch logs `RECONCILIATION_MISMATCH`; the day's result is kept in `reconciliation_runs`.
 * Charges of other products on the same account (billing) are left out: they carry no SV- reference and no Savers record.
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  /** Hourly job: yesterday (UTC), unless it already ran (a FAILED run is tried again). Never throws. */
  async runDue(): Promise<ReconciliationResult | null> {
    const day = previousUtcDay(this.clock.now());
    const done = await this.prisma.reconciliationRun.findUnique({ where: { day } });
    if (done && done.status !== ReconciliationStatus.FAILED) return null;
    try {
      return await this.reconcile(day);
    } catch (err) {
      this.logger.error(JSON.stringify({ msg: 'savers reconciliation failed', day: iso(day), error: (err as Error).message }));
      return null;
    }
  }

  /** Compares one UTC day and stores the result (a re-run replaces it). */
  async reconcile(day: Date): Promise<ReconciliationResult> {
    const startedAt = this.clock.now();
    const from = startOfUtcDay(day);
    const to = new Date(from.getTime() + DAY_MS);
    let result: ReconciliationResult;
    try {
      const around = await this.provider.listBalanceTransactions(new Date(from.getTime() - DAY_MS), new Date(to.getTime() + DAY_MS));
      const today = around.filter((b) => b.createdAt >= from && b.createdAt < to);
      const mismatches: Mismatch[] = [];
      let checked = 0;
      for (const b of today) {
        const r = await this.checkProvider(b);
        if (r === null) continue;
        checked++;
        mismatches.push(...r);
      }
      const back = await this.checkSavers(from, to, around);
      checked += back.checked;
      mismatches.push(...back.mismatches);
      result = { day: iso(from), status: mismatches.length ? ReconciliationStatus.MISMATCH : ReconciliationStatus.OK, checked, mismatches };
    } catch (err) {
      await this.store(from, { day: iso(from), status: ReconciliationStatus.FAILED, checked: 0, mismatches: [] }, startedAt, (err as Error).message);
      throw err;
    }
    for (const m of result.mismatches) {
      this.logger.error(JSON.stringify({ alert: 'RECONCILIATION_MISMATCH', msg: 'savers reconciliation mismatch', day: result.day, ...m }));
    }
    await this.store(from, result, startedAt, null);
    this.logger.log(JSON.stringify({ msg: 'savers reconciliation done', day: result.day, checked: result.checked, mismatches: result.mismatches.length }));
    return result;
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  /** One provider balance transaction → its mismatches, or null when it is not a Savers movement. */
  private async checkProvider(b: BalanceTxnInfo): Promise<Mismatch[] | null> {
    const ref = b.objectId ?? b.id;
    const out: Mismatch[] = [];
    switch (b.kind) {
      case 'charge': {
        const record = b.paymentIntentId ? await this.prisma.paymentRecord.findUnique({ where: { providerPaymentId: b.paymentIntentId } }) : null;
        if (record) {
          if (record.amountMinor !== b.amountMinor) out.push({ kind: 'charge', ref, problem: 'AMOUNT', expected: record.amountMinor, actual: b.amountMinor });
          if (record.feeMinor !== null && record.feeMinor !== b.feeMinor) out.push({ kind: 'charge', ref, problem: 'FEE', expected: record.feeMinor, actual: b.feeMinor });
          return out;
        }
        const collection = b.paymentIntentId ? await this.prisma.businessChargeCollection.findUnique({ where: { providerPaymentId: b.paymentIntentId } }) : null;
        if (collection) {
          if (collection.amountMinor !== b.amountMinor) out.push({ kind: 'business_charge_payment', ref, problem: 'AMOUNT', expected: collection.amountMinor, actual: b.amountMinor });
          return out;
        }
        if (b.transferGroup && SAVERS_GROUP.test(b.transferGroup)) return [{ kind: 'charge', ref, problem: 'MISSING_IN_SAVERS', actual: b.amountMinor }];
        return null;
      }
      case 'refund': {
        const refund = b.objectId ? await this.prisma.refund.findUnique({ where: { providerRefundId: b.objectId } }) : null;
        if (refund) {
          if (refund.amountMinor !== -b.amountMinor) out.push({ kind: 'refund', ref, problem: 'AMOUNT', expected: refund.amountMinor, actual: -b.amountMinor });
          if (refund.status === RefundStatus.FAILED) out.push({ kind: 'refund', ref, problem: 'STATUS', expected: 'SUCCEEDED', actual: refund.status });
          return out;
        }
        if (await this.isSaversPayment(b.paymentIntentId)) return [{ kind: 'refund', ref, problem: 'MISSING_IN_SAVERS', actual: -b.amountMinor }];
        return null;
      }
      case 'transfer': {
        const payout = b.objectId ? await this.prisma.payout.findUnique({ where: { providerTransferId: b.objectId } }) : null;
        if (payout) {
          if (payout.amountMinor !== -b.amountMinor) out.push({ kind: 'transfer', ref, problem: 'AMOUNT', expected: payout.amountMinor, actual: -b.amountMinor });
          return out;
        }
        if (b.transferGroup && SAVERS_GROUP.test(b.transferGroup)) return [{ kind: 'transfer', ref, problem: 'MISSING_IN_SAVERS', actual: -b.amountMinor }];
        return null;
      }
      case 'transfer_reversal': {
        const reversal = b.objectId ? await this.prisma.payout.findUnique({ where: { providerTransferId: b.objectId } }) : null;
        if (reversal) {
          if (reversal.amountMinor !== b.amountMinor) out.push({ kind: 'transfer_reversal', ref, problem: 'AMOUNT', expected: reversal.amountMinor, actual: b.amountMinor });
          return out;
        }
        const reversed = b.transferId ? await this.prisma.payout.findUnique({ where: { providerTransferId: b.transferId } }) : null;
        if (reversed?.kind === PayoutKind.PAYOUT) return [{ kind: 'transfer_reversal', ref, problem: 'MISSING_IN_SAVERS', actual: b.amountMinor }];
        return null;
      }
      case 'dispute': {
        const rows = await this.prisma.ledgerEntry.findMany({ where: { providerRef: b.id } });
        if (rows.length === 0) {
          if (await this.isSaversPayment(b.paymentIntentId)) return [{ kind: 'dispute', ref: b.id, problem: 'MISSING_IN_SAVERS', actual: b.amountMinor }];
          return null;
        }
        const amount = sum(rows, LEDGER_TYPE.DISPUTE_REINSTATED) - sum(rows, LEDGER_TYPE.DISPUTE_WITHDRAWN);
        const fee = sum(rows, LEDGER_TYPE.DISPUTE_FEE) - sum(rows, LEDGER_TYPE.DISPUTE_FEE_RETURNED);
        if (amount !== b.amountMinor) out.push({ kind: 'dispute', ref: b.id, problem: 'AMOUNT', expected: amount, actual: b.amountMinor });
        if (fee !== b.feeMinor) out.push({ kind: 'dispute', ref: b.id, problem: 'FEE', expected: fee, actual: b.feeMinor });
        return out;
      }
      default:
        return null;
    }
  }

  /** What svforb recorded that day must be at the provider (looked up a day either side). */
  private async checkSavers(from: Date, to: Date, around: BalanceTxnInfo[]): Promise<{ checked: number; mismatches: Mismatch[] }> {
    const rows = await this.prisma.ledgerEntry.findMany({
      where: {
        createdAt: { gte: from, lt: to },
        type: { in: [LEDGER_TYPE.TRANSFER, LEDGER_TYPE.REFUND, LEDGER_TYPE.REVERSAL, LEDGER_TYPE.BUSINESS_CHARGE_COLLECTED] },
      },
      orderBy: { id: 'asc' },
    });
    const byObject = new Map<string, BalanceTxnInfo>();
    for (const b of around) {
      if (b.objectId) byObject.set(b.objectId, b);
      if (b.kind === 'charge' && b.paymentIntentId) byObject.set(b.paymentIntentId, b);
    }
    const mismatches: Mismatch[] = [];
    for (const row of rows) {
      if (!row.providerRef) {
        mismatches.push({ kind: 'ledger', ref: `ledger:${row.id}`, problem: 'MISSING_AT_PROVIDER', expected: row.amountMinor });
        continue;
      }
      const b = byObject.get(row.providerRef);
      if (!b) {
        mismatches.push({ kind: 'ledger', ref: row.providerRef, problem: 'MISSING_AT_PROVIDER', expected: row.amountMinor });
        continue;
      }
      if (Math.abs(b.amountMinor) !== row.amountMinor) mismatches.push({ kind: 'ledger', ref: row.providerRef, problem: 'AMOUNT', expected: row.amountMinor, actual: Math.abs(b.amountMinor) });
    }
    return { checked: rows.length, mismatches };
  }

  private async isSaversPayment(paymentIntentId: string | null): Promise<boolean> {
    if (!paymentIntentId) return false;
    return (await this.prisma.paymentRecord.count({ where: { providerPaymentId: paymentIntentId } })) > 0;
  }

  private async store(day: Date, result: ReconciliationResult, startedAt: Date, error: string | null): Promise<void> {
    const details = { mismatches: result.mismatches.slice(0, MAX_DETAILS), truncated: result.mismatches.length > MAX_DETAILS, error } as unknown as Prisma.InputJsonValue;
    const data = { status: result.status, checked: result.checked, mismatches: result.mismatches.length, details, startedAt, finishedAt: this.clock.now() };
    await this.prisma.reconciliationRun.upsert({ where: { day }, create: { day, ...data }, update: data });
  }
}

function sum(rows: { type: string; amountMinor: number }[], type: string): number {
  return rows.filter((r) => r.type === type).reduce((s, r) => s + r.amountMinor, 0);
}

export function startOfUtcDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}

export function previousUtcDay(now: Date): Date {
  return new Date(startOfUtcDay(now).getTime() - DAY_MS);
}

function iso(day: Date): string {
  return day.toISOString().slice(0, 10);
}
