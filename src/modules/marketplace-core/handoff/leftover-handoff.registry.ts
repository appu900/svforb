import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Sell More leftovers that go to Savers (Sell More SM9, R-SM-LEFT-03). Savers never imports Sell More: it calls these two
 * hooks, and nothing happens for a listing that did not come from there.
 */
export interface LeftoverHandoff {
  /** A Savers draft was made with this prefill token. */
  linkDraft(tx: Tx, x: { token: string; organisationId: number; siteId: number; saversListingId: number }): Promise<void>;
  /** The draft is being published: its units leave the Sell More lot now, in the same transaction. */
  publishing(tx: Tx, x: { saversListingId: number; productId: number | null; siteId: number; quantity: number; userId: number }): Promise<void>;
}

@Injectable()
export class LeftoverHandoffRegistry implements LeftoverHandoff {
  private handler: LeftoverHandoff | null = null;

  register(handler: LeftoverHandoff): void {
    this.handler = handler;
  }

  async linkDraft(tx: Tx, x: Parameters<LeftoverHandoff['linkDraft']>[1]): Promise<void> {
    await this.handler?.linkDraft(tx, x);
  }

  async publishing(tx: Tx, x: Parameters<LeftoverHandoff['publishing']>[1]): Promise<void> {
    await this.handler?.publishing(tx, x);
  }
}
