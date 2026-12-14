import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditArea, OutboxStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SaversClock } from '../savers/savers-clock';
import { OutboxQueue } from './outbox.queue';

export interface OutboxActor {
  userId: number | null;
  name: string;
  email: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/** CONTRACT §E outbox item. */
export interface OutboxEventView {
  id: string;
  type: string;
  status: OutboxStatus;
  attempts: number;
  lastError: string | null;
}

/**
 * Platform-admin replay of a DEAD event (CONTRACT §E `POST /admin/savers/outbox/:id/replay`, reason required).
 * The row goes back to PENDING with a fresh attempt budget and the dispatcher is nudged. Audited against the
 * event's organisation when it has one (listing events); otherwise the replay is logged.
 */
@Injectable()
export class OutboxAdminService {
  private readonly logger = new Logger(OutboxAdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly queue: OutboxQueue,
  ) {}

  async replay(eventId: string, reason: string, actor: OutboxActor): Promise<OutboxEventView> {
    const now = this.clock.now();
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.outboxEvent.findUnique({ where: { eventId } });
      if (!row) throw new NotFoundException('Outbox event not found');
      const res = await tx.outboxEvent.updateMany({
        where: { id: row.id, status: OutboxStatus.DEAD },
        data: { status: OutboxStatus.PENDING, attempts: 0, nextAttemptAt: now, lastError: null },
      });
      if (res.count === 0) throw new ConflictException(`Only DEAD events can be replayed (this one is ${row.status}).`);
      const organisationId = await this.organisationOf(tx, row.aggregateType, row.aggregateId);
      const summary = `Outbox event ${row.type} replayed (${reason})`;
      if (organisationId !== null) {
        await tx.auditLog.create({
          data: {
            organisationId,
            actorUserId: actor.userId,
            actorName: actor.name,
            actorEmail: actor.email,
            area: AuditArea.SAVERS,
            action: 'outbox.replayed',
            entityType: 'OutboxEvent',
            entityId: row.id,
            entityLabel: row.type,
            previousValue: { status: row.status, attempts: row.attempts, lastError: row.lastError },
            newValue: { status: OutboxStatus.PENDING, eventId: row.eventId, reason },
            summary,
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
          },
        });
      } else {
        this.logger.log(JSON.stringify({ msg: 'outbox replayed', eventId: row.eventId, type: row.type, actorUserId: actor.userId, reason }));
      }
      return tx.outboxEvent.findUniqueOrThrow({ where: { id: row.id } });
    });
    this.queue.nudge();
    return { id: updated.eventId, type: updated.type, status: updated.status, attempts: updated.attempts, lastError: updated.lastError };
  }

  private async organisationOf(
    tx: Pick<PrismaService, 'saversListing'>,
    aggregateType: string,
    aggregateId: string,
  ): Promise<number | null> {
    if (aggregateType === 'SaversListing') {
      const l = await tx.saversListing.findUnique({ where: { publicId: aggregateId }, select: { organisationId: true } });
      return l?.organisationId ?? null;
    }
    return null;
  }
}
