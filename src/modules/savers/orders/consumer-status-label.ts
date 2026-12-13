import { FulfilmentType, GiftState, OrderIssueState, OrderRefundState, SaversOrder, SaversOrderStatus } from '@prisma/client';

/** CONTRACT §C C.7: the twelve C12 "Order statuses", one per order (SPEC §8.1). Derived, never stored. */
export const CONSUMER_STATUS_LABELS = [
  'ISSUE_REPORTED',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
  'CANCELLED',
  'NO_SHOW',
  'COLLECTED',
  'GIFT_AWAITING_ACCEPTANCE',
  'GIFT_DECLINED',
  'GIFT_EXPIRED',
  'GIFT_ACCEPTED',
  'READY_TO_COLLECT',
  'COLLECTION_NOT_OPEN',
] as const;
export type ConsumerStatusLabel = (typeof CONSUMER_STATUS_LABELS)[number];

export type ConsumerOrderRole = 'PURCHASER' | 'NOMINEE' | 'GIFT_RECIPIENT';

export type LabelInput = Pick<SaversOrder, 'status' | 'refundState' | 'issueState' | 'fulfilmentType' | 'giftState' | 'collectionStart'>;

const CANCELLED: readonly SaversOrderStatus[] = [
  SaversOrderStatus.CANCELLED_BY_CONSUMER,
  SaversOrderStatus.CANCELLED_BY_BUSINESS,
  SaversOrderStatus.CANCELLED_BY_ADMIN,
];

/**
 * SPEC §8.1 order: Issue reported → Refunded / Partially refunded → Cancelled → No-show → Collected → gift labels →
 * Ready to collect → Collection not open. Gift labels are the purchaser's view only; the recipient and a nominee see
 * Ready to collect / Collection not open. Ready to collect runs from window start until the order is collected or
 * becomes a no-show (grace included).
 */
export function consumerStatusLabel(order: LabelInput, role: ConsumerOrderRole, now: Date): ConsumerStatusLabel {
  if (order.issueState === OrderIssueState.OPEN) return 'ISSUE_REPORTED';
  if (order.refundState === OrderRefundState.FULL) return 'REFUNDED';
  if (order.refundState === OrderRefundState.PARTIAL) return 'PARTIALLY_REFUNDED';
  if (CANCELLED.includes(order.status)) return 'CANCELLED';
  if (order.status === SaversOrderStatus.NO_SHOW) return 'NO_SHOW';
  if (order.status === SaversOrderStatus.COLLECTED) return 'COLLECTED';
  if (role === 'PURCHASER' && order.fulfilmentType === FulfilmentType.GIFT) {
    switch (order.giftState) {
      case null:
      case GiftState.UNCLAIMED:
        return 'GIFT_AWAITING_ACCEPTANCE';
      case GiftState.DECLINED:
        return 'GIFT_DECLINED';
      case GiftState.EXPIRED:
        return 'GIFT_EXPIRED';
      case GiftState.ACCEPTED:
        return 'GIFT_ACCEPTED';
      default:
        break;
    }
  }
  return now >= order.collectionStart ? 'READY_TO_COLLECT' : 'COLLECTION_NOT_OPEN';
}
