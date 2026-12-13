import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  GIFT_SWEEP_EVERY_MS,
  NO_SHOW_SWEEP_EVERY_MS,
  ORDER_EXPIRY_SWEEP_EVERY_MS,
  SAVERS_ORDER_JOB_OPTIONS,
  SAVERS_ORDER_JOBS,
  SAVERS_ORDERS_QUEUE,
} from './orders.constants';

export interface OrderJob {
  orderId: number;
}

export interface WindowStartingJob {
  siteId: number;
  /** ISO time the collection window starts */
  windowStart: string;
}

/**
 * Reservation expiry (R-INV-05): one delayed job per order plus a 1-minute sweep. No-show (R-ORD-30, S8b): one delayed
 * job per order and deadline plus a 5-minute sweep. Job ids are stable per order; the
 * job re-checks the order under its lock, so running it twice or late is harmless. Specs replace this class.
 */
@Injectable()
export class OrdersQueue implements OnModuleInit {
  private readonly logger = new Logger(OrdersQueue.name);

  constructor(
    @InjectQueue(SAVERS_ORDERS_QUEUE) private readonly queue: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.queue.add(
        SAVERS_ORDER_JOBS.SWEEP,
        {},
        {
          ...SAVERS_ORDER_JOB_OPTIONS,
          jobId: 'savers-order-expiry-sweep',
          repeat: { every: ORDER_EXPIRY_SWEEP_EVERY_MS },
        },
      );
      await this.queue.add(
        SAVERS_ORDER_JOBS.NO_SHOW_SWEEP,
        {},
        {
          ...SAVERS_ORDER_JOB_OPTIONS,
          jobId: 'savers-order-no-show-sweep',
          repeat: { every: NO_SHOW_SWEEP_EVERY_MS },
        },
      );
      await this.queue.add(
        SAVERS_ORDER_JOBS.GIFT_SWEEP,
        {},
        {
          ...SAVERS_ORDER_JOB_OPTIONS,
          jobId: 'savers-order-gift-sweep',
          repeat: { every: GIFT_SWEEP_EVERY_MS },
        },
      );
    } catch (err) {
      this.logger.warn(
        `Could not schedule the Savers order sweeps: ${(err as Error).message}`,
      );
    }
  }

  /**
   * After payment commits: one job per site and window start (the job id dedupes orders of the same window). Skipped
   * when the notice time has passed (the new-order push already told the business). Never throws.
   */
  async scheduleWindowStarting(
    siteId: number,
    windowStart: Date,
    noticeAt: Date,
    now: Date,
  ): Promise<void> {
    if (noticeAt.getTime() <= now.getTime()) return;
    try {
      await this.queue.add(
        SAVERS_ORDER_JOBS.WINDOW_STARTING,
        {
          siteId,
          windowStart: windowStart.toISOString(),
        } satisfies WindowStartingJob,
        {
          ...SAVERS_ORDER_JOB_OPTIONS,
          jobId: `window-starting-${siteId}-${windowStart.getTime()}`,
          delay: noticeAt.getTime() - now.getTime(),
        },
      );
    } catch (err) {
      this.logger.warn(
        `Could not schedule the window-starting notice for site ${siteId}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * After payment and after "allow late" commit. The job id carries the due time, so a later deadline adds a new job;
   * the earlier one finds the order not yet due and does nothing. Never throws: the sweep covers a failed enqueue.
   */
  async scheduleNoShow(orderId: number, dueAt: Date, now: Date): Promise<void> {
    try {
      await this.queue.add(
        SAVERS_ORDER_JOBS.NO_SHOW,
        { orderId } satisfies OrderJob,
        {
          ...SAVERS_ORDER_JOB_OPTIONS,
          jobId: `order-no-show-${orderId}-${dueAt.getTime()}`,
          delay: Math.max(0, dueAt.getTime() - now.getTime()),
        },
      );
    } catch (err) {
      this.logger.warn(
        `Could not schedule the no-show check for order ${orderId}: ${(err as Error).message}`,
      );
    }
  }

  /** After checkout commits. Never throws: the sweep covers a failed enqueue. */
  async scheduleExpiry(
    orderId: number,
    expiresAt: Date,
    now: Date,
  ): Promise<void> {
    try {
      await this.queue.add(
        SAVERS_ORDER_JOBS.EXPIRE,
        { orderId } satisfies OrderJob,
        {
          ...SAVERS_ORDER_JOB_OPTIONS,
          jobId: `order-expire-${orderId}`,
          delay: Math.max(0, expiresAt.getTime() - now.getTime()),
        },
      );
    } catch (err) {
      this.logger.warn(
        `Could not schedule reservation expiry for order ${orderId}: ${(err as Error).message}`,
      );
    }
  }
}
