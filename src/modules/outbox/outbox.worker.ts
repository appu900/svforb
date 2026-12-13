import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { OUTBOX_JOBS, OUTBOX_QUEUE } from './outbox.constants';
import { OutboxDispatcher } from './outbox.dispatcher';

/** One run at a time per process; several processes are safe (rows are claimed with SKIP LOCKED + lease). */
@Processor(OUTBOX_QUEUE, { concurrency: 1 })
export class OutboxWorker extends WorkerHost {
  private readonly logger = new Logger(OutboxWorker.name);

  constructor(private readonly dispatcher: OutboxDispatcher) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name !== OUTBOX_JOBS.DISPATCH) {
      this.logger.warn(`Unhandled outbox job: ${job.name}`);
      return;
    }
    await this.dispatcher.dispatchDue();
  }
}
