import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PAYMENTS_JOBS, PAYMENTS_QUEUE } from '../payments.constants';
import { PaymentsEventProcessor } from './payments-event.processor';
import { StripeEventJob } from './payments-queue';

@Processor(PAYMENTS_QUEUE)
export class PaymentsWorker extends WorkerHost {
  private readonly logger = new Logger(PaymentsWorker.name);

  constructor(private readonly processor: PaymentsEventProcessor) {
    super();
  }

  async process(job: Job<StripeEventJob>): Promise<void> {
    if (job.name !== PAYMENTS_JOBS.STRIPE_EVENT) {
      this.logger.warn(`Unhandled payments job: ${job.name}`);
      return;
    }
    await this.processor.process(job.data);
  }
}
