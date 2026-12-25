import { LOCKED_NOTICE_TYPES, NOTICE_KINDS, NOTICE_LABELS, SELL_MORE_NOTICE_TYPES, SellMoreNoticeType } from './notice-copy';
import { Channel, channels } from './notice-sender.service';

const people = [
  { userId: 1, email: 'A@x.test' },
  { userId: 2, email: 'b@x.test' },
  { userId: 3, email: null },
];

/** SPEC §12, row by row. */
const TABLE: Record<SellMoreNoticeType, ['HEAD_OFFICE' | 'SELLER' | 'BUYER', boolean]> = {
  SELL_MORE_APPROVED: ['HEAD_OFFICE', true],
  SELL_MORE_REJECTED: ['HEAD_OFFICE', true],
  SELL_MORE_SUSPENDED: ['HEAD_OFFICE', true],
  SELL_MORE_ORDER_REQUESTED: ['SELLER', false],
  SELL_MORE_ORDER_CONFIRMED: ['BUYER', false],
  SELL_MORE_ORDER_DECLINED: ['BUYER', false],
  SELL_MORE_ORDER_EXPIRED: ['BUYER', false],
  SELL_MORE_ORDER_CANCELLED: ['BUYER', false],
  SELL_MORE_OFFER_RECEIVED: ['SELLER', false],
  SELL_MORE_OFFER_COUNTERED: ['BUYER', false],
  SELL_MORE_OFFER_ACCEPTED: ['BUYER', false],
  SELL_MORE_OFFER_DECLINED: ['BUYER', false],
  SELL_MORE_OFFER_EXPIRED: ['BUYER', false],
  SELL_MORE_MESSAGE: ['BUYER', false],
  SELL_MORE_INVOICE_ADDED: ['BUYER', false],
  SELL_MORE_DISPATCHED: ['BUYER', false],
  SELL_MORE_DELIVERED: ['BUYER', false],
  SELL_MORE_CONFIRM_REMINDER: ['BUYER', false],
  SELL_MORE_DELIVERY_OVERDUE: ['BUYER', false],
  SELL_MORE_ORDER_COMPLETED: ['SELLER', false],
  SELL_MORE_REJECTED_DELIVERY: ['SELLER', false],
  SELL_MORE_WHOLE_LOT_PRICE_NEEDED: ['SELLER', false],
  SELL_MORE_LISTING_ENDED: ['SELLER', false],
  SELL_MORE_CHARGE_FAILED: ['HEAD_OFFICE', true],
  SELL_MORE_LISTINGS_PAUSED: ['HEAD_OFFICE', true],
  SELL_MORE_RECALL: ['BUYER', true],
  SELL_MORE_SAVED_SEARCH: ['BUYER', false],
};

describe('Sell More notices (SPEC §12)', () => {
  it.each(SELL_MORE_NOTICE_TYPES)('%s: people, lock and channels', (type) => {
    const [audience, locked] = TABLE[type];
    expect(NOTICE_KINDS[type].audience).toBe(audience);
    expect(LOCKED_NOTICE_TYPES.includes(type)).toBe(locked);
    expect(NOTICE_LABELS[type]).toBeTruthy();
    // Nothing chosen: push and email; an address is written once and only when there is one.
    expect(channels(type, people, new Map())).toEqual({ push: [1, 2, 3], email: ['a@x.test', 'b@x.test'] });
    const off = channels(type, people, new Map<number, Channel>([[1, 'OFF'], [2, 'EMAIL'], [3, 'PUSH']]));
    expect(off).toEqual(locked ? { push: [1, 2, 3], email: ['a@x.test', 'b@x.test'] } : { push: [3], email: ['b@x.test'] });
  });
});
