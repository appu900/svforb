import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { sellMoreEnabled } from '../../marketplace-core/feature-switches';
import { SellMoreJobRegistry } from './job-registry';
import { SELL_MORE_QUEUE } from './sell-more.queue';

@Processor(SELL_MORE_QUEUE)
export class SellMoreWorker extends WorkerHost {
  constructor(private readonly registry: SellMoreJobRegistry) {
    super();
  }

  async process(job: Job): Promise<void> {
    // Schedules stay in Redis when the switch is turned off; they must then do nothing.
    if (sellMoreEnabled()) await this.registry.run(job.name);
  }
}
