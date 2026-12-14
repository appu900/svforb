import { ConflictException } from '@nestjs/common';
import { ModuleKey, SaversOrderStatus as S } from '@prisma/client';

/**
 * Order transitions per module (foundation #4, SPEC §8.1). Every status change goes through `transition()`, so an
 * illegal move fails loudly instead of corrupting an order. Sell More adds its own table under its module key;
 * it never adds columns to this one.
 */
export const ORDER_EVENTS = [
  'PAYMENT_SUCCEEDED',
  /** Provider success after the reservation had already been released (S7b late success, stock re-reserved). */
  'LATE_PAYMENT_SUCCEEDED',
  'PAYMENT_FAILED',
  'CONFIRMED',
  'REDEEMED',
  'NO_SHOW',
  'CONSUMER_CANCELLED',
  'BUSINESS_CANCELLED',
  'ADMIN_CANCELLED',
] as const;
export type OrderEventName = (typeof ORDER_EVENTS)[number];

type Table = Partial<Record<S, Partial<Record<OrderEventName, S>>>>;

const SAVERS: Table = {
  [S.PENDING_PAYMENT]: {
    PAYMENT_SUCCEEDED: S.PAID,
    PAYMENT_FAILED: S.PAYMENT_FAILED,
    BUSINESS_CANCELLED: S.CANCELLED_BY_BUSINESS,
    ADMIN_CANCELLED: S.CANCELLED_BY_ADMIN,
  },
  [S.PAYMENT_FAILED]: { LATE_PAYMENT_SUCCEEDED: S.PAID },
  [S.PAID]: { CONFIRMED: S.AWAITING_COLLECTION, ADMIN_CANCELLED: S.CANCELLED_BY_ADMIN },
  [S.AWAITING_COLLECTION]: {
    REDEEMED: S.COLLECTED,
    NO_SHOW: S.NO_SHOW,
    CONSUMER_CANCELLED: S.CANCELLED_BY_CONSUMER,
    BUSINESS_CANCELLED: S.CANCELLED_BY_BUSINESS,
    ADMIN_CANCELLED: S.CANCELLED_BY_ADMIN,
  },
};

export const ORDER_TRANSITIONS: Readonly<Partial<Record<ModuleKey, Table>>> = { [ModuleKey.SAVERS]: SAVERS };

/** Statuses an order can no longer leave (refund/issue sub-states still move). */
export const FINAL_ORDER_STATUSES: readonly S[] = [
  S.PAYMENT_FAILED,
  S.COLLECTED,
  S.NO_SHOW,
  S.CANCELLED_BY_CONSUMER,
  S.CANCELLED_BY_BUSINESS,
  S.CANCELLED_BY_ADMIN,
];

/** Orders that still hold or used stock (count towards purchase limits, R-ORD-04). */
export const LIVE_ORDER_STATUSES: readonly S[] = [S.PENDING_PAYMENT, S.PAID, S.AWAITING_COLLECTION, S.COLLECTED, S.NO_SHOW];

export function nextStatus(module: ModuleKey, from: S, event: OrderEventName): S | null {
  return ORDER_TRANSITIONS[module]?.[from]?.[event] ?? null;
}

/** The status after `event`, or 409 when the move is not allowed from the order's current status. */
export function transition(order: { module: ModuleKey; status: S }, event: OrderEventName): S {
  const to = nextStatus(order.module, order.status, event);
  if (!to) throw new ConflictException(`Order cannot go from ${order.status} on ${event}.`);
  return to;
}
