import { Injectable } from '@nestjs/common';
import { OutboxEvent, Prisma } from '@prisma/client';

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
 * so they exist exactly when the change committed. S6's dispatcher delivers PENDING rows to sv1; until it is
 * deployed rows simply accumulate.
 */
@Injectable()
export class OutboxService {
  async add(tx: Prisma.TransactionClient, event: OutboxEventInput): Promise<OutboxEvent> {
    return tx.outboxEvent.create({
      data: {
        type: event.type,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        payload: {
          type: event.type,
          occurredAt: event.occurredAt.toISOString(),
          version: OUTBOX_EVENT_VERSION,
          data: event.data,
        } as Prisma.InputJsonValue,
      },
    });
  }
}
