import { Injectable, Logger } from '@nestjs/common';

export interface SellMoreJob {
  name: string;
  /** Repeats after this long … */
  everyMs: number;
  run: () => Promise<unknown>;
}

export const MINUTE_MS = 60_000;

/**
 * Everything Sell More does on a timer. Services register here; the queue schedules them and the worker runs them. Each job
 * is a sweep over rows that are due, so a missed or repeated run is harmless, and deadlines are also checked at the moment
 * of an action (R-SM-BUY-12). Specs call `run(name)`.
 */
@Injectable()
export class SellMoreJobRegistry {
  private readonly logger = new Logger(SellMoreJobRegistry.name);
  private readonly jobs = new Map<string, SellMoreJob>();

  register(job: SellMoreJob): void {
    this.jobs.set(job.name, job);
  }

  all(): SellMoreJob[] {
    return [...this.jobs.values()];
  }

  async run(name: string): Promise<void> {
    const job = this.jobs.get(name);
    if (!job) this.logger.warn(`Unknown Sell More job: ${name}`);
    else await job.run();
  }

  /** One row of a sweep failing must not stop the others. */
  async each<T>(what: string, rows: readonly T[], fn: (row: T) => Promise<unknown>): Promise<void> {
    for (const row of rows) {
      try {
        await fn(row);
      } catch (err) {
        this.logger.error(`${what} failed: ${(err as Error).message}`, (err as Error).stack);
      }
    }
  }
}
