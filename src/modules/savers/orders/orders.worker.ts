import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { OrderPaymentService } from './order-payment.service';
import { SAVERS_ORDER_JOBS, SAVERS_ORDERS_QUEUE } from './orders.constants';
import { OrderJob } from './orders.queue';

@Processor(SAVERS_ORDERS_QUEUE)
export class OrdersWorker extends WorkerHost {
  private readonly logger = new Logger(OrdersWorker.name);

  constructor(private readonly payments: OrderPaymentService) {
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
      default:
        this.logger.warn(`Unhandled Savers order job: ${job.name}`);
    }
  }
}
