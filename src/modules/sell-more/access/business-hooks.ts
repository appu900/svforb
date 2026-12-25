import { Injectable } from '@nestjs/common';
import { After, Tx } from '../common/sell-more-tx';

export type BlockReason = 'SUSPENDED' | 'FEES_OVERDUE' | 'MODULE_OFF';

export interface BusinessBlockHandler {
  /** Runs in the same transaction as the change that blocks the business. */
  onBlocked(tx: Tx, after: After, e: { organisationId: number; reason: BlockReason; actorUserId: number | null }): Promise<void>;
  onUnblocked(tx: Tx, after: After, e: { organisationId: number; reason: BlockReason; actorUserId: number | null }): Promise<void>;
}

/** Suspension, overdue fees and switching the module off all pause listings; listings and offers register here. */
@Injectable()
export class SellMoreBusinessHooks {
  private readonly handlers: BusinessBlockHandler[] = [];

  register(handler: BusinessBlockHandler): void {
    this.handlers.push(handler);
  }

  async blocked(tx: Tx, after: After, e: { organisationId: number; reason: BlockReason; actorUserId: number | null }): Promise<void> {
    for (const h of this.handlers) await h.onBlocked(tx, after, e);
  }

  async unblocked(tx: Tx, after: After, e: { organisationId: number; reason: BlockReason; actorUserId: number | null }): Promise<void> {
    for (const h of this.handlers) await h.onUnblocked(tx, after, e);
  }
}
