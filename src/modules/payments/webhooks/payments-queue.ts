import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { StripeWebhookSource } from '@prisma/client';
import { Queue } from 'bullmq';
import { PAYMENTS_JOB_OPTIONS, PAYMENTS_JOBS, PAYMENTS_QUEUE } from '../payments.constants';

/** What a webhook job carries: the verified event, as received. */
export interface StripeEventJob {
  source: 'PLATFORM' | 'CONNECT';
  event: { id: string; type: string; account?: string | null; created: number; data: { object: unknown } };
}

/** Enqueues verified webhook events. Specs replace this with an inline runner. */
@Injectable()
export class PaymentsQueue {
  constructor(@InjectQueue(PAYMENTS_QUEUE) private readonly queue: Queue) {}

  async enqueueStripeEvent(job: StripeEventJob): Promise<void> {
    await this.queue.add(PAYMENTS_JOBS.STRIPE_EVENT, job, {
      ...PAYMENTS_JOB_OPTIONS,
      jobId: `${job.source}-${job.event.id}`,
    });
  }
}

export type WebhookSource = Extract<StripeWebhookSource, 'PLATFORM' | 'CONNECT'>;
