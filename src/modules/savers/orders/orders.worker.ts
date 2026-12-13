import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { NoShowService } from '../collections/no-show.service';
import { OrderPaymentService } from './order-payment.service';
import { SAVERS_ORDER_JOBS, SAVERS_ORDERS_QUEUE } from './orders.constants';
import { OrderJob } from './orders.queue';

@Processor(SAVERS_ORDERS_QUEUE)
export class OrdersWorker extends WorkerHost {
  private readonly logger = new Logger(OrdersWorker.name);

  constructor(
    private readonly payments: OrderPaymentService,
    private readonly noShows: NoShowService,
  ) {
    super();
  }

  async process(job: Job<OrderJob>): Promise<void> {
    switch (job.name) {
      case SAVERS_ORDER_JOBS.EXPIRE:
        await this.payments.expire(job.data.orderId);
        return;
      case SAVERS_ORDER_JOBS.SWEEP:
        await this.payments.sweepExpired();
        return;
      case SAVERS_ORDER_JOBS.NO_SHOW:
        await this.noShows.markNoShow(job.data.orderId);
        return;
      case SAVERS_ORDER_JOBS.NO_SHOW_SWEEP:
        await this.noShows.sweep();
        return;
      default:
        this.logger.warn(`Unhandled Savers order job: ${job.name}`);
    }
  }
}
