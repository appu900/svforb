import { OUTBOX_CLAIM_LEASE_MS, OUTBOX_HTTP_TIMEOUT_MS, outboxRetryDelayMs } from './outbox.constants';

describe('outbox backoff (ARCHITECTURE §4: 1 m → 6 h, 12 attempts)', () => {
  it('doubles from 1 minute and caps at 6 hours', () => {
    const minutes = Array.from({ length: 11 }, (_, i) => outboxRetryDelayMs(i + 1) / 60_000);
    expect(minutes).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 360, 360]);
  });

  it('the claim lease outlasts one delivery attempt', () => {
    expect(OUTBOX_CLAIM_LEASE_MS).toBeGreaterThan(OUTBOX_HTTP_TIMEOUT_MS);
  });
});
