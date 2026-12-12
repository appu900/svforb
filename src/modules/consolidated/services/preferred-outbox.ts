import { Logger } from '@nestjs/common';

/**
 * Pushes to send once a transaction has committed.
 *
 * Preferred-charity changes happen inside a transaction (BR4: invitations are
 * created with the collection). A push sent from inside one could announce an
 * invitation that a rollback then erases, so work that tells people things is
 * queued here and run after commit. A failed push is logged, never thrown: the
 * database is the record, the push is a nudge.
 */
export class PreferredOutbox {
  private readonly jobs: { label: string; run: () => Promise<unknown> }[] = [];

  add(label: string, run: () => Promise<unknown>): void {
    this.jobs.push({ label, run });
  }

  get size(): number {
    return this.jobs.length;
  }

  async flush(logger?: Logger): Promise<void> {
    const jobs = this.jobs.splice(0, this.jobs.length);
    for (const job of jobs) {
      try {
        await job.run();
      } catch (err) {
        logger?.warn(`Push after commit failed (${job.label}): ${(err as Error).message}`);
      }
    }
  }
}
