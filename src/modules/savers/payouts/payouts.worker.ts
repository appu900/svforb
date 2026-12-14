import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { RefundService } from '../refunds/refund.service';
import { StatementService } from '../statements/statement.service';
import { BusinessChargesService } from './business-charges.service';
import { PayoutService } from './payout.service';
import { ReconciliationService } from './reconciliation.service';
import { SAVERS_PAYOUT_JOBS, SAVERS_PAYOUTS_QUEUE } from './payouts.constants';
import { PayoutJob, RefundJob } from './payouts.queue';

@Processor(SAVERS_PAYOUTS_QUEUE)
export class PayoutsWorker extends WorkerHost {
  private readonly logger = new Logger(PayoutsWorker.name);

  constructor(
    private readonly payouts: PayoutService,
    private readonly refunds: RefundService,
    private readonly charges: BusinessChargesService,
    private readonly reconciliation: ReconciliationService,
    private readonly statements: StatementService,
  ) {
    super();
  }

  async process(job: Job<PayoutJob | RefundJob>): Promise<void> {
    switch (job.name) {
      case SAVERS_PAYOUT_JOBS.PAYOUT:
        // The last attempt tells the business (SAVERS_PAYOUT_FAILED) if it fails too.
        await this.payouts.pay((job.data as PayoutJob).orderId, { finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1) });
        return;
      case SAVERS_PAYOUT_JOBS.SWEEP:
        await this.payouts.sweep();
        await this.refunds.sweep();
        return;
      case SAVERS_PAYOUT_JOBS.REFUND:
        await this.refunds.execute((job.data as RefundJob).refundId);
        return;
      case SAVERS_PAYOUT_JOBS.CHARGES:
        await this.charges.collectOverdue();
        return;
      case SAVERS_PAYOUT_JOBS.RECONCILE:
        await this.reconciliation.runDue();
        return;
      case SAVERS_PAYOUT_JOBS.STATEMENTS:
        await this.statements.runDue();
        return;
      default:
        this.logger.warn(`Unhandled Savers payout job: ${job.name}`);
    }
  }
}
