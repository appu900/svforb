import { ConsumerFlagReason, ConsumerFlagStatus, Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * R-ORD-35 (S8b): counts the consumer's no-shows in the last `flagWindowDays`, only those after their latest
 * reviewed flag, and at `threshold` or more keeps one OPEN flag (partial unique per consumer + reason) with the count
 * current. Never blocks anyone (no automatic ban). The consumer row lock serialises two no-shows of one consumer.
 */
export async function recordNoShowFlag(
  tx: Tx,
  consumerId: number,
  settings: { noShowFlagThreshold: number; flagWindowDays: number },
  now: Date,
): Promise<number | null> {
  await tx.$queryRaw`SELECT "id" FROM "consumers" WHERE "id" = ${consumerId} FOR UPDATE`;
  const windowStart = new Date(now.getTime() - settings.flagWindowDays * DAY_MS);
  const reviewed = await tx.consumerFlag.findFirst({
    where: { consumerId, reason: ConsumerFlagReason.NO_SHOWS, status: ConsumerFlagStatus.REVIEWED },
    orderBy: { updatedAt: 'desc' },
    select: { updatedAt: true },
  });
  const since = reviewed && reviewed.updatedAt > windowStart ? reviewed.updatedAt : windowStart;
  const count = await tx.saversOrder.count({ where: { noShowConsumerId: consumerId, noShowAt: { gt: since } } });
  if (count < settings.noShowFlagThreshold) return null;
  await tx.$executeRaw`
    INSERT INTO "consumer_flags" ("consumerId", "reason", "count", "status", "createdAt", "updatedAt")
    VALUES (${consumerId}, 'NO_SHOWS', ${count}, 'OPEN', ${now}, ${now})
    ON CONFLICT ("consumerId", "reason") WHERE "status" = 'OPEN'
    DO UPDATE SET "count" = EXCLUDED."count", "updatedAt" = EXCLUDED."updatedAt"`;
  return count;
}
