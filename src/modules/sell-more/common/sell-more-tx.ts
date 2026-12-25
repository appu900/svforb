import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { sellMoreError } from '../sell-more.errors';
import { SellMoreRequest } from './sell-more-request';

export type Tx = Prisma.TransactionClient;
/** Adds something to do once the transaction has committed (sockets, queues). It must never be needed for correctness. */
export type After = (effect: () => void | Promise<void>) => void;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TRIES = 3;

/** The Idempotency-Key header, for the one write that spans two systems (a donation) and so can't use `once`. */
export function idempotencyKeyOf(req: SellMoreRequest): string {
  const header = req.headers['idempotency-key'];
  const key = typeof header === 'string' ? header.trim().toLowerCase() : '';
  if (!UUID.test(key)) throw sellMoreError('IDEMPOTENCY_KEY_REQUIRED');
  return key;
}

/** Same fields in any order give the same text, so a retried request always has the same hash. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Deadlocks and write conflicts: the database undid everything, so running it again is safe. */
function isRetryable(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  return e?.code === 'P2034' || /deadlock detected|could not serialize/i.test(e?.message ?? '');
}

/** Runs Sell More writes: one transaction, effects after the commit, and Idempotency-Key replays (CONTRACT §A). */
@Injectable()
export class SellMoreTx {
  private readonly logger = new Logger(SellMoreTx.name);

  constructor(private readonly prisma: PrismaService) {}

  async run<T>(fn: (tx: Tx, after: After) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const effects: (() => void | Promise<void>)[] = [];
      try {
        const result = await this.prisma.$transaction((tx) => fn(tx, (e) => effects.push(e)), { maxWait: 10_000, timeout: 20_000 });
        for (const effect of effects) {
          try {
            await effect();
          } catch (err) {
            this.logger.warn(`After-commit step failed: ${(err as Error).message}`);
          }
        }
        return result;
      } catch (err) {
        if (attempt >= MAX_TRIES || !isRetryable(err)) throw err;
      }
    }
  }

  /**
   * Runs `fn` once per organisation and Idempotency-Key. `fn` returns the public id of what it made or changed; a repeat
   * with the same body returns that id without doing anything, another body is SELL_MORE_IDEMPOTENCY_CONFLICT.
   * The key row is written in the same transaction, so a failed request leaves its key free to use again. Two at the
   * same time: the second waits for the first on the unique index.
   */
  async once(req: SellMoreRequest, organisationId: number, scope: string, body: unknown, fn: (tx: Tx, after: After) => Promise<string>): Promise<string> {
    const key = idempotencyKeyOf(req);
    const bodyHash = createHash('sha256').update(`${scope}\n${stable(body)}`).digest('hex');
    return this.run(async (tx, after) => {
      const made = await tx.sellMoreIdempotencyKey.createMany({ data: [{ organisationId, key, scope, bodyHash }], skipDuplicates: true });
      if (made.count === 0) {
        const row = await tx.sellMoreIdempotencyKey.findUnique({ where: { organisationId_key: { organisationId, key } } });
        if (!row || row.bodyHash !== bodyHash || typeof row.result !== 'string') throw sellMoreError('IDEMPOTENCY_CONFLICT');
        return row.result;
      }
      const result = await fn(tx, after);
      await tx.sellMoreIdempotencyKey.update({ where: { organisationId_key: { organisationId, key } }, data: { result } });
      return result;
    });
  }
}
