import { Injectable } from '@nestjs/common';

/** Injection token for the Savers socket emitter (ARCHITECTURE §7). */
export const SAVERS_REALTIME = Symbol('SAVERS_REALTIME');

/** CONTRACT §J `listing.updated` (every stock change, via ListingsService.onRemainingChanged). */
export interface ListingUpdatedEvent {
  siteId: number;
  listingId: string;
  sold: number;
  reserved: number;
  remaining: number;
  status: string;
}

/** CONTRACT §J `order.created` (S7b): a paid order for the site room; clients re-fetch the order. */
export interface OrderCreatedEvent {
  orderId: string;
  siteId: number;
  shortRef: string;
}

/** CONTRACT §J `order.collected` (S8): `{ orderId, shortRef, lines, collectedAt, method }` to the site room. */
export interface OrderCollectedEvent {
  orderId: string;
  siteId: number;
  shortRef: string;
  lines: { name: string; quantity: number }[];
  collectedAt: string;
  method: string;
}

/** CONTRACT §J `order.no_show` (S8b): the order left "awaiting" for the no-show list; clients re-fetch. */
export interface OrderNoShowEvent {
  orderId: string;
  siteId: number;
  shortRef: string;
  lines: { name: string; quantity: number }[];
}

/** Socket event names (CONTRACT §J). Every payload carries `siteId`, the room it was sent to. */
export const SAVERS_SOCKET_EVENT = {
  ORDER_CREATED: 'order.created',
  ORDER_COLLECTED: 'order.collected',
  ORDER_NO_SHOW: 'order.no_show',
  LISTING_UPDATED: 'listing.updated',
  ORDER_CANCELLED: 'order.cancelled',
} as const;

/** CONTRACT §J.1 `order.cancelled` (S9): by the consumer, the business (closure) or Saveful. */
export interface OrderCancelledEvent {
  siteId: number;
  orderId: string;
  shortRef: string;
  by: 'CONSUMER' | 'BUSINESS' | 'ADMIN';
}

/** What services emit after a commit (S8c: RedisSaversRealtime → SaversGateway). Clients re-fetch on each event. */
export interface SaversRealtime {
  listingUpdated(event: ListingUpdatedEvent): void;
  orderCreated(event: OrderCreatedEvent): void;
  orderCollected(event: OrderCollectedEvent): void;
  orderNoShow(event: OrderNoShowEvent): void;
  orderCancelled(event: OrderCancelledEvent): void;
}

/** Emits that go nowhere (apps or specs without the socket). */
@Injectable()
export class NoopSaversRealtime implements SaversRealtime {
  listingUpdated(): void {
    // S8: socket `listing.updated` to the site room
  }
  orderCreated(): void {
    // S8c: socket `order.created` to the site room
  }
  orderCollected(): void {
    // S8c: socket `order.collected` to the site room
  }
  orderNoShow(): void {
    // S8c: socket `order.no_show` to the site room
  }
  orderCancelled(): void {
    // S9: socket `order.cancelled` to the site room
  }
}
