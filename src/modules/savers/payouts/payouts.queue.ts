import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';
import { BUSINESS_CHARGES_EVERY_MS, PAYOUT_SWEEP_EVERY_MS, RECONCILE_EVERY_MS, SAVERS_PAYOUT_JOB_OPTIONS, SAVERS_PAYOUT_JOBS, SAVERS_PAYOUTS_QUEUE, STATEMENTS_EVERY_MS } from './payouts.constants';

export interface PayoutJob {
  orderId: number;
}

export interface RefundJob {
  refundId: number;
}

/** Payouts (R-PAY-01, S8b): a job per due order plus a 5-minute sweep. Specs replace this class. */
@Injectable()
export class PayoutsQueue implements OnModuleInit {
  private readonly logger = new Logger(PayoutsQueue.name);

  constructor(@InjectQueue(SAVERS_PAYOUTS_QUEUE) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.queue.add(
        SAVERS_PAYOUT_JOBS.SWEEP,
        {},
        { ...SAVERS_PAYOUT_JOB_OPTIONS, attempts: 1, jobId: 'savers-payout-sweep', repeat: { every: PAYOUT_SWEEP_EVERY_MS } },
      );
    } catch (err) {
      this.logger.warn(`Could not schedule the Savers payout sweep: ${(err as Error).message}`);
    }
    try {
      await this.queue.add(
        SAVERS_PAYOUT_JOBS.CHARGES,
        {},
        { ...SAVERS_PAYOUT_JOB_OPTIONS, attempts: 1, jobId: 'savers-business-charges', repeat: { every: BUSINESS_CHARGES_EVERY_MS } },
      );
    } catch (err) {
      this.logger.warn(`Could not schedule the Savers business-charge collection: ${(err as Error).message}`);
    }
    try {
      await this.queue.add(
        SAVERS_PAYOUT_JOBS.RECONCILE,
        {},
        { ...SAVERS_PAYOUT_JOB_OPTIONS, attempts: 1, jobId: 'savers-reconciliation', repeat: { every: RECONCILE_EVERY_MS } },
      );
    } catch (err) {
      this.logger.warn(`Could not schedule the Savers reconciliation: ${(err as Error).message}`);
    }
    try {
      await this.queue.add(
        SAVERS_PAYOUT_JOBS.STATEMENTS,
        {},
        { ...SAVERS_PAYOUT_JOB_OPTIONS, attempts: 1, jobId: 'savers-statements', repeat: { every: STATEMENTS_EVERY_MS } },
      );
    } catch (err) {
      this.logger.warn(`Could not schedule the Savers monthly statements: ${(err as Error).message}`);
    }
  }

  /** S9: a refund the inline attempt could not send. Never throws: the sweep covers a failed enqueue. */
  async enqueueRefund(refundId: number): Promise<void> {
    try {
      await this.queue.add(SAVERS_PAYOUT_JOBS.REFUND, { refundId } satisfies RefundJob, { ...SAVERS_PAYOUT_JOB_OPTIONS, jobId: `refund-${refundId}` });
    } catch (err) {
      this.logger.warn(`Could not enqueue refund ${refundId}: ${(err as Error).message}`);
    }
  }

  /** After the order became due commits. Never throws: the sweep covers a failed enqueue. */
  async enqueue(orderId: number): Promise<void> {
    try {
      await this.queue.add(SAVERS_PAYOUT_JOBS.PAYOUT, { orderId } satisfies PayoutJob, { ...SAVERS_PAYOUT_JOB_OPTIONS, jobId: `payout-${orderId}` });
    } catch (err) {
      this.logger.warn(`Could not enqueue the payout for order ${orderId}: ${(err as Error).message}`);
    }
  }
}
