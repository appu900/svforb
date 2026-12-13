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

/** What services emit after a commit. S8's `/savers` gateway implements it; clients re-fetch on each event. */
export interface SaversRealtime {
  listingUpdated(event: ListingUpdatedEvent): void;
  orderCreated(event: OrderCreatedEvent): void;
}

/** Until S8 binds the gateway, emits go nowhere. */
@Injectable()
export class NoopSaversRealtime implements SaversRealtime {
  listingUpdated(): void {
    // S8: socket `listing.updated` to the site room
  }
  orderCreated(): void {
    // S8: socket `order.created` to the site room
  }
}
