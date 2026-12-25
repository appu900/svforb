import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Queue } from 'bullmq';
import { sellMoreEnabled } from '../../marketplace-core/feature-switches';
import { SellMoreJobRegistry } from './job-registry';

export const SELL_MORE_QUEUE = 'sell-more';

/** Schedules every registered job. Nothing is scheduled while SELL_MORE_ENABLED is off. Specs replace this class. */
@Injectable()
export class SellMoreQueue implements OnApplicationBootstrap {
  private readonly logger = new Logger(SellMoreQueue.name);

  constructor(
    @InjectQueue(SELL_MORE_QUEUE) private readonly queue: Queue,
    private readonly registry: SellMoreJobRegistry,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!sellMoreEnabled()) return;
    try {
      for (const job of this.registry.all()) {
        await this.queue.upsertJobScheduler(job.name, { every: job.everyMs }, { name: job.name, opts: { removeOnComplete: true, removeOnFail: 100 } });
      }
    } catch (err) {
      this.logger.warn(`Could not schedule the Sell More jobs: ${(err as Error).message}`);
    }
  }
}
