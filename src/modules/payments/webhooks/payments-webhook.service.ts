import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { PaymentsQueue, StripeEventJob, WebhookSource } from './payments-queue';

/**
 * Receives a verified event: records it once per endpoint (StripeWebhookEvent, unique (source, eventId)) and queues
 * it, so Stripe gets its 200 fast. A duplicate delivery is acknowledged and not queued again. If queueing fails the
 * marker is removed and the request fails, so Stripe retries.
 */
@Injectable()
export class PaymentsWebhookService {
  private readonly logger = new Logger(PaymentsWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: PaymentsQueue,
  ) {}

  async receive(source: WebhookSource, event: StripeEventJob['event']): Promise<{ received: true; duplicate?: true }> {
    try {
      await this.prisma.stripeWebhookEvent.create({ data: { source, stripeEventId: event.id, type: event.type } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        this.logger.log(`Duplicate ${source} Stripe event ${event.id} (${event.type}): ignored`);
        return { received: true, duplicate: true };
      }
      throw err;
    }

    try {
      await this.queue.enqueueStripeEvent({
        source,
        event: { id: event.id, type: event.type, account: event.account ?? null, created: event.created, data: event.data },
      });
    } catch (err) {
      await this.prisma.stripeWebhookEvent.deleteMany({ where: { source, stripeEventId: event.id } }).catch(() => undefined);
      throw err;
    }
    return { received: true };
  }
}
