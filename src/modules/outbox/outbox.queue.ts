import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';
import { OUTBOX_JOB_OPTIONS, OUTBOX_JOBS, OUTBOX_NUDGE_DELAY_MS, OUTBOX_QUEUE, OUTBOX_TICK_EVERY_MS } from './outbox.constants';

/**
 * Wakes the dispatcher: a repeatable tick every 5 s, and a nudge after inserts. The nudge has one fixed job id,
 * so a burst of inserts queues one run, not one per event. Never throws: the tick covers a failed nudge.
 */
@Injectable()
export class OutboxQueue implements OnModuleInit {
  private readonly logger = new Logger(OutboxQueue.name);

  constructor(@InjectQueue(OUTBOX_QUEUE) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.queue.add(OUTBOX_JOBS.DISPATCH, {}, { ...OUTBOX_JOB_OPTIONS, jobId: 'savers-outbox-tick', repeat: { every: OUTBOX_TICK_EVERY_MS } });
    } catch (err) {
      this.logger.warn(`Could not schedule the outbox tick: ${(err as Error).message}`);
    }
  }

  nudge(): void {
    this.queue
      .add(OUTBOX_JOBS.DISPATCH, {}, { ...OUTBOX_JOB_OPTIONS, jobId: 'savers-outbox-nudge', delay: OUTBOX_NUDGE_DELAY_MS })
      .catch((err: Error) => this.logger.warn(`Could not nudge the outbox dispatcher: ${err.message}`));
  }
}
