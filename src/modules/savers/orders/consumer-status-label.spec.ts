import { FulfilmentType, GiftState, OrderIssueState, OrderRefundState, SaversOrderStatus } from '@prisma/client';
import { CONSUMER_STATUS_LABELS, ConsumerOrderRole, ConsumerStatusLabel, consumerStatusLabel, LabelInput } from './consumer-status-label';

const START = new Date('2026-11-30T04:00:00Z');
const BEFORE = new Date('2026-11-30T03:59:59Z');
const DURING = new Date('2026-11-30T04:30:00Z');
const AFTER_END = new Date('2026-11-30T06:20:00Z'); // past window end, inside the no-show grace

const base: LabelInput = {
  status: SaversOrderStatus.AWAITING_COLLECTION,
  refundState: OrderRefundState.NONE,
  issueState: OrderIssueState.NONE,
  fulfilmentType: FulfilmentType.SELF_COLLECT,
  giftState: null,
  collectionStart: START,
};
const gift = (giftState: GiftState | null): Partial<LabelInput> => ({ fulfilmentType: FulfilmentType.GIFT, giftState });

type Row = [string, Partial<LabelInput>, ConsumerOrderRole, Date, ConsumerStatusLabel];

/** SPEC §8.1 derivation, one row per rule and precedence (C12 "Order statuses"). */
const TABLE: Row[] = [
  ['open issue beats everything', { issueState: OrderIssueState.OPEN, refundState: OrderRefundState.FULL, status: SaversOrderStatus.CANCELLED_BY_BUSINESS }, 'PURCHASER', DURING, 'ISSUE_REPORTED'],
  ['resolved issue falls through', { issueState: OrderIssueState.RESOLVED, status: SaversOrderStatus.COLLECTED }, 'PURCHASER', DURING, 'COLLECTED'],
  ['full refund beats cancelled', { refundState: OrderRefundState.FULL, status: SaversOrderStatus.CANCELLED_BY_CONSUMER }, 'PURCHASER', DURING, 'REFUNDED'],
  ['partial refund on a collected order', { refundState: OrderRefundState.PARTIAL, status: SaversOrderStatus.COLLECTED }, 'PURCHASER', DURING, 'PARTIALLY_REFUNDED'],
  ['cancelled by consumer, refund not started', { status: SaversOrderStatus.CANCELLED_BY_CONSUMER }, 'PURCHASER', DURING, 'CANCELLED'],
  ['cancelled by business', { status: SaversOrderStatus.CANCELLED_BY_BUSINESS }, 'NOMINEE', DURING, 'CANCELLED'],
  ['cancelled by admin', { status: SaversOrderStatus.CANCELLED_BY_ADMIN }, 'GIFT_RECIPIENT', BEFORE, 'CANCELLED'],
  ['no-show beats gift state', { status: SaversOrderStatus.NO_SHOW, ...gift(GiftState.EXPIRED) }, 'PURCHASER', AFTER_END, 'NO_SHOW'],
  ['collected', { status: SaversOrderStatus.COLLECTED }, 'PURCHASER', DURING, 'COLLECTED'],
  ['collected gift (purchaser)', { status: SaversOrderStatus.COLLECTED, ...gift(GiftState.COLLECTED) }, 'PURCHASER', DURING, 'COLLECTED'],
  ['gift paid, never sent', gift(null), 'PURCHASER', BEFORE, 'GIFT_AWAITING_ACCEPTANCE'],
  ['gift unclaimed, inside the window', gift(GiftState.UNCLAIMED), 'PURCHASER', DURING, 'GIFT_AWAITING_ACCEPTANCE'],
  ['gift declined', gift(GiftState.DECLINED), 'PURCHASER', BEFORE, 'GIFT_DECLINED'],
  ['gift expired (before no-show runs)', gift(GiftState.EXPIRED), 'PURCHASER', AFTER_END, 'GIFT_EXPIRED'],
  ['gift accepted (purchaser)', gift(GiftState.ACCEPTED), 'PURCHASER', DURING, 'GIFT_ACCEPTED'],
  ['gift accepted (recipient, before window)', gift(GiftState.ACCEPTED), 'GIFT_RECIPIENT', BEFORE, 'COLLECTION_NOT_OPEN'],
  ['gift accepted (recipient, in window)', gift(GiftState.ACCEPTED), 'GIFT_RECIPIENT', DURING, 'READY_TO_COLLECT'],
  ['gift taken back by the purchaser', { fulfilmentType: FulfilmentType.SELF_COLLECT, giftState: GiftState.CANCELLED }, 'PURCHASER', DURING, 'READY_TO_COLLECT'],
  ['gift reassigned to a nominee', { fulfilmentType: FulfilmentType.NOMINATED_COLLECTOR, giftState: GiftState.REASSIGNED }, 'PURCHASER', BEFORE, 'COLLECTION_NOT_OPEN'],
  ['nominee order, in window', { fulfilmentType: FulfilmentType.NOMINATED_COLLECTOR }, 'NOMINEE', DURING, 'READY_TO_COLLECT'],
  ['window start instant is ready', {}, 'PURCHASER', START, 'READY_TO_COLLECT'],
  ['1 s before the window', {}, 'PURCHASER', BEFORE, 'COLLECTION_NOT_OPEN'],
  ['after window end, inside grace', {}, 'PURCHASER', AFTER_END, 'READY_TO_COLLECT'],
];

describe('consumerStatusLabel (SPEC §8.1, C12)', () => {
  it.each(TABLE)('%s', (_name, over, role, now, expected) => {
    expect(consumerStatusLabel({ ...base, ...over }, role, now)).toBe(expected);
  });

  it('the table covers all 12 C12 labels', () => {
    expect(new Set(TABLE.map((r) => r[4]))).toEqual(new Set(CONSUMER_STATUS_LABELS));
    expect(CONSUMER_STATUS_LABELS).toHaveLength(12);
  });
});
