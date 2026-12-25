import { SellMoreDeliveryMethod, SellMoreOrderStatus, SellMoreSide } from '@prisma/client';

const S = SellMoreOrderStatus;

/** SPEC §8 R-SM-ORD-01: the only allowed changes. */
export const NEXT: Record<SellMoreOrderStatus, readonly SellMoreOrderStatus[]> = {
  REQUESTED: [S.CONFIRMED, S.DECLINED, S.EXPIRED, S.CANCELLED],
  CONFIRMED: [S.INVOICED, S.DISPATCHED, S.DELIVERED, S.CANCELLED],
  INVOICED: [S.DISPATCHED, S.DELIVERED, S.CANCELLED],
  // Cancelled only by a recall (R-SM-REC-02); nobody gets a button for it.
  DISPATCHED: [S.DELIVERED, S.CANCELLED],
  DELIVERED: [S.COMPLETED, S.REJECTED],
  COMPLETED: [],
  REJECTED: [],
  DECLINED: [],
  EXPIRED: [],
  CANCELLED: [],
};

export const canMove = (from: SellMoreOrderStatus, to: SellMoreOrderStatus): boolean => NEXT[from].includes(to);

export const ACTIVE_ORDERS: SellMoreOrderStatus[] = [S.REQUESTED, S.CONFIRMED, S.INVOICED, S.DISPATCHED, S.DELIVERED];
export const CLOSED_ORDERS: SellMoreOrderStatus[] = [S.COMPLETED, S.REJECTED, S.DECLINED, S.EXPIRED, S.CANCELLED];
/** Agreed, not settled yet. */
export const RUNNING_ORDERS: SellMoreOrderStatus[] = [S.CONFIRMED, S.INVOICED, S.DISPATCHED, S.DELIVERED];

export interface OrderFacts {
  status: SellMoreOrderStatus;
  deliveryMethod: SellMoreDeliveryMethod;
  notAcceptedUnits: number | null;
  returnsRecordedAt: Date | null;
  confirmedAt: Date | null;
  expiresAt: Date | null;
  /** There is a recall for this batch that this buyer has not confirmed yet */
  recallOpen: boolean;
}

/** What each side can do next. Buttons come from here and the services check the same rules. */
export function orderActions(o: OrderFacts, side: SellMoreSide, now: Date): string[] {
  const is = (...s: SellMoreOrderStatus[]) => s.includes(o.status);
  const collects = o.deliveryMethod === SellMoreDeliveryMethod.BUYER_COLLECTS;
  const late = o.status === S.REQUESTED && o.expiresAt !== null && o.expiresAt <= now;
  const actions =
    side === SellMoreSide.SELLER
      ? [
          is(S.REQUESTED) && !late && 'CONFIRM',
          is(S.REQUESTED) && !late && 'DECLINE',
          collects && is(S.CONFIRMED, S.INVOICED) && 'COLLECTED',
          !collects && is(S.CONFIRMED, S.INVOICED) && 'DISPATCHED',
          !collects && is(S.DISPATCHED) && 'DELIVERED',
          is(S.CONFIRMED, S.INVOICED, S.DISPATCHED, S.DELIVERED) && 'INVOICE',
          is(S.COMPLETED, S.REJECTED) && (o.notAcceptedUnits ?? 0) > 0 && !o.returnsRecordedAt && 'RETURNS',
          is(S.CONFIRMED, S.INVOICED) && 'CANCEL',
          'MESSAGE',
          o.confirmedAt !== null && !is(S.CANCELLED) && 'RECALL',
        ]
      : [
          is(S.CONFIRMED, S.INVOICED, S.DISPATCHED, S.DELIVERED) && 'RECEIVE',
          is(S.DELIVERED) && 'REJECT',
          is(S.REQUESTED, S.CONFIRMED, S.INVOICED) && 'CANCEL',
          'MESSAGE',
          o.recallOpen && 'ACKNOWLEDGE',
        ];
  return actions.filter((a): a is string => typeof a === 'string');
}

export function orderStatusLabel(status: SellMoreOrderStatus, part: boolean): string {
  if (status === S.COMPLETED) return part ? 'Part delivery' : 'Completed';
  return {
    REQUESTED: 'Awaiting seller',
    CONFIRMED: 'Confirmed',
    INVOICED: 'Invoiced',
    DISPATCHED: 'On its way',
    DELIVERED: 'Delivered',
    REJECTED: 'Rejected',
    DECLINED: 'Declined',
    EXPIRED: 'Expired',
    CANCELLED: 'Cancelled',
  }[status];
}

/** R-SM-ORD-10: goods × accepted ÷ ordered, half up. BigInt, because the product can be larger than a safe number. */
export function acceptedValue(goodsMinor: number, acceptedUnits: number, units: number): number {
  const top = BigInt(goodsMinor) * BigInt(acceptedUnits) * 2n + BigInt(units);
  return Number(top / (BigInt(units) * 2n));
}
