import { Injectable, Logger } from '@nestjs/common';
import { OutboxStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SaversClock } from '../savers/savers-clock';
import {
  OUTBOX_BATCH_SIZE,
  OUTBOX_CLAIM_LEASE_MS,
  OUTBOX_LAST_ERROR_MAX,
  OUTBOX_MAX_ATTEMPTS,
  OUTBOX_MAX_BATCHES_PER_RUN,
  outboxRetryDelayMs,
} from './outbox.constants';
import { OutboxEnvelope, Sv1EventsClient } from './sv1-events.client';

export interface ClaimedRow {
  id: number;
  eventId: string;
  type: string;
  payload: { type: string; occurredAt: string; version: number; data: Record<string, unknown> };
  attempts: number;
}

export interface DispatchResult {
  batches: number;
  delivered: number;
  retrying: number;
  dead: number;
}

/**
 * Delivers outbox rows to sv1 (ARCHITECTURE §4, CONTRACT §F, E18). At-least-once: rows are claimed with a lease
 * (`FOR UPDATE SKIP LOCKED`, `nextAttemptAt` pushed past the HTTP timeout) and only change status after sv1
 * answers, so a crash mid-batch leaves them to be claimed again; sv1 dedupes by `eventId`. Accepted → DELIVERED.
 * Not accepted / sv1 error → FAILED with backoff 1 m → 6 h; the 12th failure → DEAD and an alert log.
 */
@Injectable()
export class OutboxDispatcher {
  private readonly logger = new Logger(OutboxDispatcher.name);
  private warnedUnconfigured = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sv1: Sv1EventsClient,
    private readonly clock: SaversClock,
  ) {}

  async dispatchDue(): Promise<DispatchResult> {
    const result: DispatchResult = { batches: 0, delivered: 0, retrying: 0, dead: 0 };
    const config = this.sv1.config();
    if (!config) {
      if (!this.warnedUnconfigured) {
        this.logger.warn('SV1_EVENTS_URL / SV1_HMAC_KEY_ID / SV1_HMAC_SECRET not set: outbox events stay PENDING');
        this.warnedUnconfigured = true;
      }
      return result;
    }
    for (let i = 0; i < OUTBOX_MAX_BATCHES_PER_RUN; i++) {
      const rows = await this.claim();
      if (!rows.length) break;
      result.batches++;
      const now = this.clock.now();
      const sent = await this.sv1.send(config, rows.map(envelope), now);
      const accepted = sent.ok ? new Set(sent.accepted) : new Set<string>();
      const delivered = rows.filter((r) => accepted.has(r.eventId));
      const failed = rows.filter((r) => !accepted.has(r.eventId));
      await this.markDelivered(delivered);
      const error = sent.ok ? 'not accepted by sv1' : sent.error;
      const { retrying, dead } = await this.markFailed(failed, error, now);
      result.delivered += delivered.length;
      result.retrying += retrying;
      result.dead += dead;
      // sv1 down or refusing: don't hammer it; the next tick tries the next due rows.
      if (!sent.ok || rows.length < OUTBOX_BATCH_SIZE) break;
    }
    if (result.batches) this.logger.log(JSON.stringify({ msg: 'outbox dispatched', ...result }));
    return result;
  }

  /** Takes up to 50 due rows, oldest first, and leases them. Public for the restart spec (E18). */
  async claim(): Promise<ClaimedRow[]> {
    const now = this.clock.now();
    const leaseUntil = new Date(now.getTime() + OUTBOX_CLAIM_LEASE_MS);
    const rows = await this.prisma.$queryRaw<ClaimedRow[]>`
      UPDATE "outbox_events" SET "nextAttemptAt" = ${leaseUntil}, "updatedAt" = ${now}
      WHERE "id" IN (
        SELECT "id" FROM "outbox_events"
        WHERE "status" IN ('PENDING'::"OutboxStatus", 'FAILED'::"OutboxStatus") AND "nextAttemptAt" <= ${now}
        ORDER BY "nextAttemptAt", "id"
        LIMIT ${OUTBOX_BATCH_SIZE}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "id", "eventId", "type", "payload", "attempts"`;
    return rows.sort((a, b) => a.id - b.id);
  }

  private async markDelivered(rows: ClaimedRow[]): Promise<void> {
    if (!rows.length) return;
    await this.prisma.outboxEvent.updateMany({
      where: { id: { in: rows.map((r) => r.id) }, status: { in: [OutboxStatus.PENDING, OutboxStatus.FAILED] } },
      data: { status: OutboxStatus.DELIVERED, attempts: { increment: 1 }, lastError: null },
    });
  }

  private async markFailed(rows: ClaimedRow[], error: string, now: Date): Promise<{ retrying: number; dead: number }> {
    let retrying = 0;
    let dead = 0;
    const lastError = error.slice(0, OUTBOX_LAST_ERROR_MAX);
    for (const r of rows) {
      const attempts = r.attempts + 1;
      const isDead = attempts >= OUTBOX_MAX_ATTEMPTS;
      await this.prisma.outboxEvent.updateMany({
        where: { id: r.id, status: { in: [OutboxStatus.PENDING, OutboxStatus.FAILED] } },
        data: {
          status: isDead ? OutboxStatus.DEAD : OutboxStatus.FAILED,
          attempts,
          lastError,
          ...(isDead ? {} : { nextAttemptAt: new Date(now.getTime() + outboxRetryDelayMs(attempts)) }),
        },
      });
      if (isDead) {
        dead++;
        // Monitoring alert (DEPLOYMENT "Outbox DEAD rows > 0"): ids and type only, never the payload.
        this.logger.error(JSON.stringify({ alert: 'SAVERS_OUTBOX_DEAD', eventId: r.eventId, type: r.type, attempts, lastError }));
      } else {
        retrying++;
      }
    }
    return { retrying, dead };
  }
}

function envelope(r: ClaimedRow): OutboxEnvelope {
  const p = r.payload;
  return { eventId: r.eventId, type: p.type, occurredAt: p.occurredAt, version: p.version, data: p.data };
}
