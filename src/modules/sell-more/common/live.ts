import { Injectable } from '@nestjs/common';

/** CONTRACT §E. Ids only: the client reloads, so nothing private can leak through a socket. */
export interface SellMoreLiveEvents {
  'order.changed': { orderId: string; status: string };
  'offer.changed': { offerId: string; status: string };
  'thread.message': { threadId: string };
  'listing.changed': { listingId: string; status: string };
  'recall.created': { recallId: string };
  'setup.changed': { status: string };
  'charge.changed': Record<string, never>;
}

export type LiveSink = (organisationId: number, event: string, payload: object) => void;

/** Services emit here after a commit; the socket layer (SM10) attaches itself. Never needed for correctness. */
@Injectable()
export class SellMoreLive {
  private sink: LiveSink | null = null;

  attach(sink: LiveSink): void {
    this.sink = sink;
  }

  emit<E extends keyof SellMoreLiveEvents>(organisationIds: number | readonly number[], event: E, payload: SellMoreLiveEvents[E]): void {
    for (const id of new Set(typeof organisationIds === 'number' ? [organisationIds] : organisationIds)) this.sink?.(id, event, payload);
  }
}
