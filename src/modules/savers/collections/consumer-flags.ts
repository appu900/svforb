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

/**
 * R-ORD-35 (S11c): the same rule for problem reports. Counts the consumer's issues in the last `flagWindowDays`, only
 * those after their latest reviewed ISSUES flag, and at `issueFlagThreshold` or more keeps one OPEN flag current.
 */
export async function recordIssueFlag(
  tx: Tx,
  consumerId: number,
  settings: { issueFlagThreshold: number; flagWindowDays: number },
  now: Date,
): Promise<number | null> {
  await tx.$queryRaw`SELECT "id" FROM "consumers" WHERE "id" = ${consumerId} FOR UPDATE`;
  const windowStart = new Date(now.getTime() - settings.flagWindowDays * DAY_MS);
  const reviewed = await tx.consumerFlag.findFirst({
    where: { consumerId, reason: ConsumerFlagReason.ISSUES, status: ConsumerFlagStatus.REVIEWED },
    orderBy: { updatedAt: 'desc' },
    select: { updatedAt: true, reviewedAt: true },
  });
  const reviewedAt = reviewed ? (reviewed.reviewedAt ?? reviewed.updatedAt) : null;
  const since = reviewedAt && reviewedAt > windowStart ? reviewedAt : windowStart;
  const count = await tx.supportIssue.count({ where: { consumerId, createdAt: { gt: since } } });
  if (count < settings.issueFlagThreshold) return null;
  await tx.$executeRaw`
    INSERT INTO "consumer_flags" ("consumerId", "reason", "count", "status", "createdAt", "updatedAt")
    VALUES (${consumerId}, 'ISSUES', ${count}, 'OPEN', ${now}, ${now})
    ON CONFLICT ("consumerId", "reason") WHERE "status" = 'OPEN'
    DO UPDATE SET "count" = EXCLUDED."count", "updatedAt" = EXCLUDED."updatedAt"`;
  return count;
}
