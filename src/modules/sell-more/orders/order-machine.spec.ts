import { SellMoreDeliveryMethod, SellMoreOrderStatus, SellMoreSide } from '@prisma/client';
import { autoConfirmAt, businessDayNumber } from './business-days';
import { ACTIVE_ORDERS, CLOSED_ORDERS, NEXT, OrderFacts, acceptedValue, canMove, orderActions } from './order-machine';

const S = SellMoreOrderStatus;
const now = new Date('2026-12-13T03:00:00Z');
const facts = (status: SellMoreOrderStatus, over: Partial<OrderFacts> = {}): OrderFacts => ({
  status,
  deliveryMethod: SellMoreDeliveryMethod.BUYER_COLLECTS,
  notAcceptedUnits: null,
  returnsRecordedAt: null,
  confirmedAt: status === S.REQUESTED ? null : now,
  expiresAt: status === S.REQUESTED ? new Date(now.getTime() + 1000) : null,
  recallOpen: false,
  ...over,
});

describe('order machine', () => {
  it('final statuses never change and every status is in one tab', () => {
    for (const s of CLOSED_ORDERS) expect(NEXT[s]).toEqual([]);
    expect([...ACTIVE_ORDERS, ...CLOSED_ORDERS].sort()).toEqual(Object.values(S).sort());
    expect(canMove(S.DISPATCHED, S.CANCELLED)).toBe(false);
    expect(canMove(S.DELIVERED, S.COMPLETED)).toBe(true);
  });

  it.each([
    [S.REQUESTED, ['CONFIRM', 'DECLINE', 'MESSAGE'], ['CANCEL', 'MESSAGE']],
    [S.CONFIRMED, ['COLLECTED', 'INVOICE', 'CANCEL', 'MESSAGE', 'RECALL'], ['RECEIVE', 'CANCEL', 'MESSAGE']],
    [S.INVOICED, ['COLLECTED', 'INVOICE', 'CANCEL', 'MESSAGE', 'RECALL'], ['RECEIVE', 'CANCEL', 'MESSAGE']],
    [S.DISPATCHED, ['INVOICE', 'MESSAGE', 'RECALL'], ['RECEIVE', 'MESSAGE']],
    [S.DELIVERED, ['INVOICE', 'MESSAGE', 'RECALL'], ['RECEIVE', 'REJECT', 'MESSAGE']],
    [S.COMPLETED, ['MESSAGE', 'RECALL'], ['MESSAGE']],
    [S.CANCELLED, ['MESSAGE'], ['MESSAGE']],
  ])('%s', (status, seller, buyer) => {
    expect(orderActions(facts(status), SellMoreSide.SELLER, now)).toEqual(seller);
    expect(orderActions(facts(status), SellMoreSide.BUYER, now)).toEqual(buyer);
  });

  it('a request past its time can’t be answered; freight is dispatched, not collected; returns once', () => {
    expect(orderActions(facts(S.REQUESTED, { expiresAt: now }), SellMoreSide.SELLER, now)).toEqual(['MESSAGE']);
    const freight = { deliveryMethod: SellMoreDeliveryMethod.THIRD_PARTY_FREIGHT };
    expect(orderActions(facts(S.CONFIRMED, freight), SellMoreSide.SELLER, now)).toContain('DISPATCHED');
    expect(orderActions(facts(S.DISPATCHED, freight), SellMoreSide.SELLER, now)).toContain('DELIVERED');
    expect(orderActions(facts(S.COMPLETED, { notAcceptedUnits: 12 }), SellMoreSide.SELLER, now)).toContain('RETURNS');
    expect(orderActions(facts(S.COMPLETED, { notAcceptedUnits: 12, returnsRecordedAt: now }), SellMoreSide.SELLER, now)).not.toContain('RETURNS');
  });

  it('accepted value rounds half up and stays exact for large amounts', () => {
    expect(acceptedValue(220_000, 188 * 12, 200 * 12)).toBe(206_800);
    expect(acceptedValue(100, 1, 3)).toBe(33);
    expect(acceptedValue(5, 1, 2)).toBe(3);
    expect(acceptedValue(2_000_000_000, 9_999_999, 10_000_000)).toBe(1_999_999_800);
    expect(acceptedValue(800_000, 0, 9_600)).toBe(0);
  });
});

describe('business days', () => {
  const tz = 'Australia/Melbourne';
  it('Saturday 12 Dec 2026 + 5 → the start of 19 Dec', () => {
    expect(autoConfirmAt(new Date('2026-12-12T02:00:00Z'), tz, 5, [])).toEqual(new Date('2026-12-18T13:00:00Z'));
  });
  it('skips the Christmas holidays', () => {
    // Wed 23 Dec: 24, 29, 30, 31 Dec and 4 Jan count.
    const holidays = ['2026-12-25', '2026-12-28', '2027-01-01'];
    expect(autoConfirmAt(new Date('2026-12-23T02:00:00Z'), tz, 5, holidays)).toEqual(new Date('2027-01-04T13:00:00Z'));
  });
  it('counts days for reminders', () => {
    const delivered = new Date('2026-12-12T02:00:00Z');
    const on = (day: string) => businessDayNumber(delivered, new Date(`${day}T00:00:00Z`), tz, []);
    expect([on('2026-12-12'), on('2026-12-13'), on('2026-12-14'), on('2026-12-16'), on('2026-12-18')]).toEqual([null, null, 1, 3, 5]);
  });
});
