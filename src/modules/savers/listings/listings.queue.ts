import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  DONATION_OUTCOME_SWEEP_EVERY_MS,
  EXPIRING_NOTICE_BEFORE_MS,
  LISTING_SWEEP_EVERY_MS,
  RECURRING_SWEEP_EVERY_MS,
  SAVERS_LISTING_JOB_OPTIONS,
  SAVERS_LISTING_JOBS,
  SAVERS_LISTINGS_QUEUE,
} from './listings.constants';

export interface ListingJob {
  listingId: number;
  /** PB1 product import jobs only */
  importJobId?: number;
}

export interface ScheduleInput {
  id: number;
  availableFrom: Date;
  collectionEnd: Date;
}

/**
 * Delayed lifecycle jobs (R-LST-20/21). Job ids are stable per listing, so scheduling again is harmless; the jobs
 * themselves re-check state (conditional updates), and the 5-minute sweep repairs anything missed. Specs replace
 * this class with a recorder.
 */
@Injectable()
export class ListingsQueue implements OnModuleInit {
  private readonly logger = new Logger(ListingsQueue.name);

  constructor(@InjectQueue(SAVERS_LISTINGS_QUEUE) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.queue.add(
        SAVERS_LISTING_JOBS.SWEEP,
        {},
        { ...SAVERS_LISTING_JOB_OPTIONS, jobId: 'savers-listing-sweep', repeat: { every: LISTING_SWEEP_EVERY_MS } },
      );
    } catch (err) {
      this.logger.warn(`Could not schedule the Savers listing sweep: ${(err as Error).message}`);
    }
    try {
      await this.queue.add(
        SAVERS_LISTING_JOBS.DONATION_OUTCOME_SWEEP,
        {},
        {
          ...SAVERS_LISTING_JOB_OPTIONS,
          jobId: 'savers-donation-outcome-sweep',
          repeat: { every: DONATION_OUTCOME_SWEEP_EVERY_MS },
        },
      );
    } catch (err) {
      this.logger.warn(`Could not schedule the Savers donation outcome sweep: ${(err as Error).message}`);
    }
    try {
      await this.queue.add(
        SAVERS_LISTING_JOBS.RECURRING_SWEEP,
        {},
        { ...SAVERS_LISTING_JOB_OPTIONS, attempts: 1, jobId: 'savers-recurring-sweep', repeat: { every: RECURRING_SWEEP_EVERY_MS } },
      );
    } catch (err) {
      this.logger.warn(`Could not schedule the Savers recurring listings sweep: ${(err as Error).message}`);
    }
  }

  /** After publish or resume. Never throws: the sweep covers a failed enqueue. */
  async schedule(l: ScheduleInput, now: Date): Promise<void> {
    const jobs: [string, number][] = [
      [SAVERS_LISTING_JOBS.GO_LIVE, l.availableFrom.getTime()],
      [SAVERS_LISTING_JOBS.EXPIRING_NOTICE, l.collectionEnd.getTime() - EXPIRING_NOTICE_BEFORE_MS],
      [SAVERS_LISTING_JOBS.END, l.collectionEnd.getTime()],
    ];
    for (const [name, at] of jobs) {
      if (name === SAVERS_LISTING_JOBS.GO_LIVE && at <= now.getTime()) continue;
      try {
        await this.queue.add(name, { listingId: l.id } satisfies ListingJob, {
          ...SAVERS_LISTING_JOB_OPTIONS,
          jobId: `${name.replace('.', '-')}-${l.id}`,
          delay: Math.max(0, at - now.getTime()),
        });
      } catch (err) {
        this.logger.warn(`Could not schedule ${name} for listing ${l.id}: ${(err as Error).message}`);
      }
    }
  }

  /** PB1 product CSV import. Never throws: the listing sweep starts a job whose enqueue was lost. */
  async enqueueImport(jobId: number): Promise<void> {
    try {
      await this.queue.add(SAVERS_LISTING_JOBS.PRODUCT_IMPORT, { listingId: 0, importJobId: jobId } satisfies ListingJob, {
        ...SAVERS_LISTING_JOB_OPTIONS,
        attempts: 1,
        jobId: `savers-product-import-${jobId}`,
      });
    } catch (err) {
      this.logger.warn(`Could not enqueue product import ${jobId}: ${(err as Error).message}`);
    }
  }
}
