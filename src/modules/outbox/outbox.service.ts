import { Injectable, Optional } from '@nestjs/common';
import { OutboxEvent, Prisma } from '@prisma/client';
import { OutboxQueue } from './outbox.queue';

export interface OutboxEventInput {
  /** CONTRACT §F type, e.g. `savers.listing.published` */
  type: string;
  aggregateType: string;
  aggregateId: string;
  /** CONTRACT §F `data` */
  data: Record<string, unknown>;
  occurredAt: Date;
}

/** Envelope version sent to sv1 (CONTRACT §F). */
export const OUTBOX_EVENT_VERSION = 1;

/**
 * Transactional outbox (ARCHITECTURE §3): events are inserted in the same transaction as the change they describe,
 * so they exist exactly when the change committed. S6's dispatcher (OutboxDispatcher) delivers them to sv1; each
 * insert also nudges it so events go out within a second rather than at the next 5 s tick.
 */
@Injectable()
export class OutboxService {
  constructor(@Optional() private readonly queue?: OutboxQueue) {}

  async add(tx: Prisma.TransactionClient, event: OutboxEventInput): Promise<OutboxEvent> {
    const row = await tx.outboxEvent.create({
      data: {
        type: event.type,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        // Due from the app's clock (SaversClock, which callers use for occurredAt), not the database's.
        nextAttemptAt: event.occurredAt,
        payload: {
          type: event.type,
          occurredAt: event.occurredAt.toISOString(),
          version: OUTBOX_EVENT_VERSION,
          data: event.data,
        } as Prisma.InputJsonValue,
      },
    });
    // Delayed a little: the row is only visible once the caller's transaction commits.
    this.queue?.nudge();
    return row;
  }
}
