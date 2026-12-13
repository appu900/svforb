import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';
import { ORDER_EXPIRY_SWEEP_EVERY_MS, SAVERS_ORDER_JOB_OPTIONS, SAVERS_ORDER_JOBS, SAVERS_ORDERS_QUEUE } from './orders.constants';

export interface OrderJob {
  orderId: number;
}

/**
 * Reservation expiry (R-INV-05): one delayed job per order plus a 1-minute sweep. Job ids are stable per order; the
 * job re-checks the order under its lock, so running it twice or late is harmless. Specs replace this class.
 */
@Injectable()
export class OrdersQueue implements OnModuleInit {
  private readonly logger = new Logger(OrdersQueue.name);

  constructor(@InjectQueue(SAVERS_ORDERS_QUEUE) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.queue.add(
        SAVERS_ORDER_JOBS.SWEEP,
        {},
        { ...SAVERS_ORDER_JOB_OPTIONS, jobId: 'savers-order-expiry-sweep', repeat: { every: ORDER_EXPIRY_SWEEP_EVERY_MS } },
      );
    } catch (err) {
      this.logger.warn(`Could not schedule the Savers reservation sweep: ${(err as Error).message}`);
    }
  }

  /** After checkout commits. Never throws: the sweep covers a failed enqueue. */
  async scheduleExpiry(orderId: number, expiresAt: Date, now: Date): Promise<void> {
    try {
      await this.queue.add(SAVERS_ORDER_JOBS.EXPIRE, { orderId } satisfies OrderJob, {
        ...SAVERS_ORDER_JOB_OPTIONS,
        jobId: `order-expire-${orderId}`,
        delay: Math.max(0, expiresAt.getTime() - now.getTime()),
      });
    } catch (err) {
      this.logger.warn(`Could not schedule reservation expiry for order ${orderId}: ${(err as Error).message}`);
    }
  }
}
