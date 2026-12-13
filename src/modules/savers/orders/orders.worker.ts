import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { NoShowService } from '../collections/no-show.service';
import { WindowStartingService } from '../collections/window-starting.service';
import { InviteService } from './invite.service';
import { OrderPaymentService } from './order-payment.service';
import { SAVERS_ORDER_JOBS, SAVERS_ORDERS_QUEUE } from './orders.constants';
import { OrderJob, WindowStartingJob } from './orders.queue';

@Processor(SAVERS_ORDERS_QUEUE)
export class OrdersWorker extends WorkerHost {
  private readonly logger = new Logger(OrdersWorker.name);

  constructor(
    private readonly payments: OrderPaymentService,
    private readonly noShows: NoShowService,
    private readonly windowStarting: WindowStartingService,
    private readonly invites: InviteService,
  ) {
    super();
  }

  async process(job: Job<OrderJob | WindowStartingJob>): Promise<void> {
    switch (job.name) {
      case SAVERS_ORDER_JOBS.EXPIRE:
        await this.payments.expire((job.data as OrderJob).orderId);
        return;
      case SAVERS_ORDER_JOBS.SWEEP:
        await this.payments.sweepExpired();
        return;
      case SAVERS_ORDER_JOBS.NO_SHOW:
        await this.noShows.markNoShow((job.data as OrderJob).orderId);
        return;
      case SAVERS_ORDER_JOBS.NO_SHOW_SWEEP:
        await this.noShows.sweep();
        return;
      case SAVERS_ORDER_JOBS.WINDOW_STARTING: {
        const data = job.data as WindowStartingJob;
        await this.windowStarting.notify(data.siteId, data.windowStart);
        return;
      }
      case SAVERS_ORDER_JOBS.GIFT_SWEEP:
        await this.invites.sweep();
        return;
      default:
        this.logger.warn(`Unhandled Savers order job: ${job.name}`);
    }
  }
}
