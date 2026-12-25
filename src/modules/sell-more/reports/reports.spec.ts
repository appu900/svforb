import { AttentionRow, byUrgency, timeLeft } from './attention.service';
import { categoryLabel, midnight, periodOf } from './report-scope';
import { decimal } from './reports.service';

const TZ = 'Australia/Melbourne';

describe('report periods', () => {
  it('defaults to this month so far, in the business’s time zone', () => {
    // 1 Dec 2026, 02:00 in Melbourne; still November in UTC.
    const p = periodOf({}, new Date('2026-11-30T15:00:00Z'), TZ);
    expect(p.period).toEqual({ from: '2026-12-01', to: '2026-12-01' });
    expect(p.from).toEqual(new Date('2026-11-30T13:00:00Z'));
    expect(p.to).toEqual(new Date('2026-12-01T13:00:00Z'));
    // The period before is just as long and ends where this one starts.
    expect(p.prior.to).toEqual(p.from);
  });

  it('keeps whole days when the clocks change', () => {
    // 4 Oct 2026 has 23 hours in Melbourne.
    expect(midnight('2026-10-05', TZ).getTime() - midnight('2026-10-04', TZ).getTime()).toBe(23 * 3_600_000);
  });

  it.each([[{ from: '2026-12-10', to: '2026-12-01' }], [{ from: '2026-02-31', to: '2026-03-02' }], [{ from: '2024-01-01', to: '2026-12-01' }]])('refuses %j', (q) => {
    expect(() => periodOf(q, new Date('2026-12-13T03:00:00Z'), TZ)).toThrow(expect.objectContaining({ code: 'SELL_MORE_INVALID_DATES' }));
  });
});

describe('report words', () => {
  it('time left, amounts, categories', () => {
    expect([18 * 3_600_000 + 5, 3_600_000, 40 * 60_000, 1000].map(timeLeft)).toEqual(['18 hours', '1 hour', '40 minutes', '1 minute']);
    expect([760000, 5, 0].map(decimal)).toEqual(['7600.00', '0.05', '0.00']);
    expect(categoryLabel('NOT_HUMAN')).toBe('Not for eating');
  });

  it('recalls and unpaid fees come first, then what ends soonest', () => {
    const row = (type: AttentionRow['type'], secondsLeft: number | null) => ({ type, deadline: secondsLeft === null ? null : { at: '', secondsLeft } }) as AttentionRow;
    expect(byUrgency([row('PRICE_NEEDED', null), row('ORDERS_TO_CONFIRM', 500), row('FEES_UNPAID', null), row('OFFERS', 100), row('RECALL', null)]).map((r) => r.type)).toEqual(['RECALL', 'FEES_UNPAID', 'OFFERS', 'ORDERS_TO_CONFIRM', 'PRICE_NEEDED']);
  });
});
