import { ModuleKey, SaversOrderStatus as S } from '@prisma/client';
import { generateOrderReference, ORDER_REFERENCE, shortRef } from './order-reference';
import { FINAL_ORDER_STATUSES, ORDER_EVENTS, nextStatus, transition } from './order-state-machine';

describe('order state machine (SPEC §8.1)', () => {
  const at = (status: S) => ({ module: ModuleKey.SAVERS, status });

  it('happy path: pending → paid → awaiting collection → collected', () => {
    expect(transition(at(S.PENDING_PAYMENT), 'PAYMENT_SUCCEEDED')).toBe(S.PAID);
    expect(transition(at(S.PAID), 'CONFIRMED')).toBe(S.AWAITING_COLLECTION);
    expect(transition(at(S.AWAITING_COLLECTION), 'REDEEMED')).toBe(S.COLLECTED);
  });

  it('late success after expiry can revive a failed payment; nothing else can', () => {
    expect(transition(at(S.PAYMENT_FAILED), 'LATE_PAYMENT_SUCCEEDED')).toBe(S.PAID);
    expect(() => transition(at(S.PAYMENT_FAILED), 'PAYMENT_SUCCEEDED')).toThrow(/cannot go/);
  });

  it('final statuses accept no event except the late-success revival', () => {
    for (const status of FINAL_ORDER_STATUSES) {
      for (const event of ORDER_EVENTS) {
        const to = nextStatus(ModuleKey.SAVERS, status, event);
        if (status === S.PAYMENT_FAILED && event === 'LATE_PAYMENT_SUCCEEDED') expect(to).toBe(S.PAID);
        else expect(to).toBeNull();
      }
    }
  });

  it('a consumer cannot cancel an unpaid order; modules without a table move nowhere', () => {
    expect(nextStatus(ModuleKey.SAVERS, S.PENDING_PAYMENT, 'CONSUMER_CANCELLED')).toBeNull();
    expect(nextStatus(ModuleKey.SELL_MORE, S.PENDING_PAYMENT, 'PAYMENT_SUCCEEDED')).toBeNull();
  });
});

describe('order reference (R-ORD-11)', () => {
  it('SV- + 6 Crockford chars; short ref is # + last 4', () => {
    for (let i = 0; i < 500; i++) expect(generateOrderReference()).toMatch(ORDER_REFERENCE);
    expect(shortRef('SV-7K4D2Q')).toBe('#4D2Q');
  });

  it('uses all 30 random bits: all-zero and all-one inputs give the alphabet ends', () => {
    expect(generateOrderReference(() => Buffer.alloc(4, 0))).toBe('SV-000000');
    expect(generateOrderReference(() => Buffer.alloc(4, 0xff))).toBe('SV-ZZZZZZ');
  });
});
