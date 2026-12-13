import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { MfcClaimHookService } from '../../make-food-count/services/mfc-claim-hook.service';
import { DonationOutcomeService } from '../../marketplace-core/outcomes/donation-outcome.service';
import { RecurringGeneratorService } from '../recurring/recurring-generator.service';
import { ListingLifecycleService } from './listing-lifecycle.service';
import { SAVERS_LISTING_JOBS, SAVERS_LISTINGS_QUEUE } from './listings.constants';
import { ListingJob } from './listings.queue';

@Processor(SAVERS_LISTINGS_QUEUE)
export class ListingsWorker extends WorkerHost {
  private readonly logger = new Logger(ListingsWorker.name);

  constructor(
    private readonly lifecycle: ListingLifecycleService,
    private readonly donations: DonationOutcomeService,
    private readonly mfcHook: MfcClaimHookService,
    private readonly prisma: PrismaService,
    private readonly recurring: RecurringGeneratorService,
  ) {
    super();
  }

  async process(job: Job<ListingJob>): Promise<void> {
    switch (job.name) {
      case SAVERS_LISTING_JOBS.GO_LIVE:
        await this.lifecycle.goLive(job.data.listingId);
        return;
      case SAVERS_LISTING_JOBS.END:
        await this.lifecycle.end(job.data.listingId);
        return;
      case SAVERS_LISTING_JOBS.EXPIRING_NOTICE:
        await this.lifecycle.expiringNotice(job.data.listingId);
        return;
      case SAVERS_LISTING_JOBS.SWEEP:
        await this.lifecycle.sweep();
        return;
      case SAVERS_LISTING_JOBS.DONATION_OUTCOME_SWEEP:
        await this.donations.sweep();
        // Same hourly job: Make Food Count events for claims collected by paths that skip the hook.
        await this.mfcHook.sweepCollected(this.prisma);
        return;
      case SAVERS_LISTING_JOBS.RECURRING_SWEEP:
        await this.recurring.sweep();
        return;
      default:
        this.logger.warn(`Unhandled Savers listing job: ${job.name}`);
    }
  }
}
