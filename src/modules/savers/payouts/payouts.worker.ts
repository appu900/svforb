import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PayoutService } from './payout.service';
import { SAVERS_PAYOUT_JOBS, SAVERS_PAYOUTS_QUEUE } from './payouts.constants';
import { PayoutJob } from './payouts.queue';

@Processor(SAVERS_PAYOUTS_QUEUE)
export class PayoutsWorker extends WorkerHost {
  private readonly logger = new Logger(PayoutsWorker.name);

  constructor(private readonly payouts: PayoutService) {
    super();
  }

  async process(job: Job<PayoutJob>): Promise<void> {
    switch (job.name) {
      case SAVERS_PAYOUT_JOBS.PAYOUT:
        // The last attempt tells the business (SAVERS_PAYOUT_FAILED) if it fails too.
        await this.payouts.pay(job.data.orderId, { finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1) });
        return;
      case SAVERS_PAYOUT_JOBS.SWEEP:
        await this.payouts.sweep();
        return;
      default:
        this.logger.warn(`Unhandled Savers payout job: ${job.name}`);
    }
  }
}
