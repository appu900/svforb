import { Injectable, Logger } from '@nestjs/common';
import { Consumer, OrderActorType, OrderRefundState, SaversOrderStatus } from '@prisma/client';
import { S3Service } from '../../../uploads/s3/s3.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SaversClock } from '../savers-clock';
import { SaversException } from '../savers.errors';
import { ConsumerCardsService } from './consumer-cards.service';
import { InviteService } from './invite.service';
import { cancelCutoffAt, OrderCancellationService } from './order-cancellation.service';
import { ORDER_EVENT } from './orders.constants';

/** What a deleted account's issue text becomes (the column is required). */
export const ISSUE_DETAILS_REMOVED = '[Removed: the customer deleted their account]';

/** OrderEvent actorRef of everything done because the account was deleted. */
export const ACCOUNT_DELETION_ACTOR = 'account-deletion';

/** CONTRACT §C C.9 anonymise response. */
export interface AnonymiseResult {
  anonymisedAt: string;
  cancelledOrders: number;
}

/**
 * Account deletion (SPEC §14 R-SEC-02, S10b): sv1 calls this before deleting the user. Orders, payments, flags and the
 * pseudonymous consumerRef are kept (tax retention); personal fields are cleared. Steps, each safe to repeat: links
 * nobody accepted revoked (accepted gifts / nominees keep access) and held nominee/recipient access dropped; saved cards detached; upcoming orders still before their
 * cancel cut-off cancelled with a full refund (S9 consumer cancel; later ones are collected or no-show as normal);
 * typed names, messages and cancel reasons cleared; then `displayName` null and `anonymisedAt` set. A failure leaves
 * `anonymisedAt` unset, so sv1's retry runs the remaining steps; once set, a repeat returns the same result.
 */
@Injectable()
export class AnonymiseService {
  private readonly logger = new Logger(AnonymiseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly invites: InviteService,
    private readonly cards: ConsumerCardsService,
    private readonly cancellation: OrderCancellationService,
    private readonly s3: S3Service,
  ) {}

  async anonymise(consumer: Consumer): Promise<AnonymiseResult> {
    if (consumer.anonymisedAt) return this.result(consumer.id, consumer.anonymisedAt);

    await this.invites.revokeAllForPurchaser(consumer);
    await this.invites.dropHeldAccess(consumer);
    for (const card of await this.cards.list(consumer)) await this.cards.remove(consumer, card.id);

    const now = this.clock.now();
    const upcoming = await this.prisma.saversOrder.findMany({
      where: { purchaserId: consumer.id, status: SaversOrderStatus.AWAITING_COLLECTION, refundState: { not: OrderRefundState.FULL } },
      select: { id: true, publicId: true, collectionStart: true, cancellationCutoffMinutes: true },
    });
    for (const order of upcoming.filter((o) => now <= cancelCutoffAt(o))) {
      try {
        await this.cancellation.cancel(order.id, { by: 'CONSUMER', reason: null, actor: { type: OrderActorType.SYSTEM, ref: ACCOUNT_DELETION_ACTOR } });
      } catch (err) {
        // Reached its cut-off meanwhile (or changed state): it follows the normal rules.
        if (!(err instanceof SaversException)) throw err;
        this.logger.warn(JSON.stringify({ msg: 'savers anonymise: order not cancelled', orderId: order.publicId, error: (err.getResponse() as { code: string }).code }));
      }
    }

    await this.prisma.saversOrder.updateMany({
      where: { purchaserId: consumer.id, status: SaversOrderStatus.CANCELLED_BY_CONSUMER },
      data: { cancelReason: null },
    });
    await this.redactIssues(consumer.id);
    const done = await this.prisma.consumer.update({
      where: { id: consumer.id },
      data: { displayName: null, providerCustomerId: null, anonymisedAt: now },
    });
    const result = await this.result(consumer.id, done.anonymisedAt as Date);
    this.logger.log(JSON.stringify({ msg: 'savers consumer anonymised', consumerId: consumer.id, cancelledOrders: result.cancelledOrders }));
    return result;
  }

  /**
   * Support issues (decided after S11c): reason, status, refund and the business's reply stay (accounting, R-ORD-35
   * flags); the consumer's own words and photos go. Photos are deleted from S3 first; a failed delete is logged with
   * its key for removal by hand and never blocks the account deletion. Safe to repeat.
   */
  private async redactIssues(consumerId: number): Promise<void> {
    const issues = await this.prisma.supportIssue.findMany({
      where: { consumerId, OR: [{ details: { not: ISSUE_DETAILS_REMOVED } }, { photoKeys: { isEmpty: false } }] },
      select: { id: true, photoKeys: true },
    });
    for (const issue of issues) {
      for (const key of issue.photoKeys) {
        try {
          await this.s3.deleteKey(key);
        } catch (err) {
          this.logger.error(JSON.stringify({ msg: 'savers anonymise: issue photo not deleted', issueId: issue.id, key, error: (err as Error).message }));
        }
      }
      await this.prisma.supportIssue.update({ where: { id: issue.id }, data: { details: ISSUE_DETAILS_REMOVED, photoKeys: [] } });
    }
  }

  private async result(consumerId: number, anonymisedAt: Date): Promise<AnonymiseResult> {
    const cancelledOrders = await this.prisma.orderEvent.count({
      where: { type: ORDER_EVENT.CANCELLED, actorRef: ACCOUNT_DELETION_ACTOR, order: { purchaserId: consumerId } },
    });
    return { anonymisedAt: anonymisedAt.toISOString(), cancelledOrders };
  }
}
