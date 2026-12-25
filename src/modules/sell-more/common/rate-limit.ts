import { Injectable } from '@nestjs/common';
import { SaversClock } from '../../savers/savers-clock';
import { sellMoreError } from '../sell-more.errors';

const WINDOW_MS = 60_000;

/** Calls per minute and user. Kept in memory: with several servers each counts for itself, which is enough to stop a script. */
@Injectable()
export class SellMoreRateLimit {
  private window = 0;
  private counts = new Map<string, number>();

  constructor(private readonly clock: SaversClock) {}

  hit(what: string, userId: number, perMinute: number): void {
    const window = Math.floor(this.clock.now().getTime() / WINDOW_MS);
    if (window !== this.window) {
      this.window = window;
      this.counts = new Map();
    }
    const key = `${what}:${userId}`;
    const n = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, n);
    if (n > perMinute) throw sellMoreError('RATE_LIMITED');
  }
}
