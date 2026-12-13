import { Injectable } from '@nestjs/common';

/** Injection token for the Savers socket emitter (ARCHITECTURE §7). */
export const SAVERS_REALTIME = Symbol('SAVERS_REALTIME');

export interface ListingUpdatedEvent {
  listingId: string;
  siteId: number;
  status: string;
  remaining: number;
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

/** What services emit after a commit. S8's `/savers` gateway implements it; clients re-fetch on each event. */
export interface SaversRealtime {
  listingUpdated(event: ListingUpdatedEvent): void;
  orderCreated(event: OrderCreatedEvent): void;
  orderCollected(event: OrderCollectedEvent): void;
  orderNoShow(event: OrderNoShowEvent): void;
}

/** Until S8 binds the gateway, emits go nowhere. */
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
}
