import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { MfcClaimHookService } from '../../make-food-count/services/mfc-claim-hook.service';
import { DonationOutcomeService } from '../../marketplace-core/outcomes/donation-outcome.service';
import { ProductImportService } from '../products/import/product-import.service';
import { ModuleBillingService } from '../modules-admin/module-billing.service';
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
    private readonly imports: ProductImportService,
    private readonly moduleBilling: ModuleBillingService,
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
        // Same 5-minute job: product imports whose enqueue was lost or whose worker died.
        await this.imports.sweep();
        // S16: paid-module switch-offs whose 1st has come (DB only; never throws).
        await this.moduleBilling.sweepSwitchOffs();
        return;
      case SAVERS_LISTING_JOBS.DONATION_OUTCOME_SWEEP:
        await this.donations.sweep();
        // Same hourly job: Make Food Count events for claims collected by paths that skip the hook.
        await this.mfcHook.sweepCollected(this.prisma);
        // S16: reconcile MODULES organisations with Stripe (never charges; never throws).
        await this.moduleBilling.reconcileAll();
        return;
      case SAVERS_LISTING_JOBS.PRODUCT_IMPORT:
        if (job.data.importJobId) await this.imports.process(job.data.importJobId);
        return;
      case SAVERS_LISTING_JOBS.RECURRING_SWEEP:
        await this.recurring.sweep();
        return;
      default:
        this.logger.warn(`Unhandled Savers listing job: ${job.name}`);
    }
  }
}
