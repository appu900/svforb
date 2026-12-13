import { Inject, Injectable, Logger } from '@nestjs/common';
import { CollectionAuthorisationStatus, OrderActorType, OutcomePathway, Prisma, SaversOrder } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { OutboxService } from '../../outbox/outbox.service';
import { SAVERS_BUSINESS_NOTIFIER, SaversBusinessNotifier } from '../notifications/savers-business-notifier';
import { orderEventLines } from '../orders/order-event-data';
import { NO_SHOW_SWEEP_BATCH, ORDER_EVENT } from '../orders/orders.constants';
import { OrdersQueue } from '../orders/orders.queue';
import { PayoutsQueue } from '../payouts/payouts.queue';
import { SAVERS_REALTIME, SaversRealtime } from '../realtime/savers-realtime';
import { SaversClock } from '../savers-clock';
import { shortRef } from './collections.constants';
import { recordNoShowFlag } from './consumer-flags';
import { writeLineOutcomes } from './food-outcomes';
import { foodRecipientId, redemptionDeadline } from './redemption.service';

type Tx = Prisma.TransactionClient;
type FlagSettings = { noShowFlagThreshold: number; flagWindowDays: number };

/** When the order becomes a no-show: its redemption deadline (window end or late time) + the snapshot grace. */
export function noShowDueAt(order: Pick<SaversOrder, 'collectionEnd' | 'lateUntil' | 'noShowGraceMinutes'>): Date {
  return new Date(redemptionDeadline(order).getTime() + order.noShowGraceMinutes * 60_000);
}

/**
 * No-show (SPEC R-ORD-30, S8b). A delayed job per order at {@link noShowDueAt} plus a 5-minute sweep. One conditional
 * UPDATE decides, so the job, the sweep and a late swipe never both win (E8). The same transaction voids the
 * authorisations and code, records the event and the NO_SHOW food outcome (commercial only, R-ORD-32), the outbox
 * `savers.order.no_show`, the consumer flag (R-ORD-35), and marks the payout due (the business is still paid).
 */
@Injectable()
export class NoShowService {
  private readonly logger = new Logger(NoShowService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly outbox: OutboxService,
    private readonly markets: MarketSettingsService,
    private readonly ordersQueue: OrdersQueue,
    private readonly payouts: PayoutsQueue,
    @Inject(SAVERS_BUSINESS_NOTIFIER) private readonly notifier: SaversBusinessNotifier,
    @Inject(SAVERS_REALTIME) private readonly realtime: SaversRealtime,
  ) {}

  /** After payment or "allow late" commits. */
  async schedule(order: Pick<SaversOrder, 'id' | 'collectionEnd' | 'lateUntil' | 'noShowGraceMinutes'>): Promise<void> {
    await this.ordersQueue.scheduleNoShow(order.id, noShowDueAt(order), this.clock.now());
  }

  /** True when this call made the order NO_SHOW; false when it is not due, or already final some other way. */
  async markNoShow(orderId: number): Promise<boolean> {
    const now = this.clock.now();
    const order = await this.prisma.saversOrder.findUnique({ where: { id: orderId }, select: { site: { select: { marketCode: true } } } });
    if (!order) return false;
    const settings = await this.flagSettings(order.site.marketCode, now);

    const done = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: number }[]>`
        UPDATE "savers_orders" SET "status" = 'NO_SHOW', "noShowAt" = ${now}, "payoutState" = 'PENDING', "updatedAt" = ${now}
        WHERE "id" = ${orderId}
          AND "status" = 'AWAITING_COLLECTION'
          AND "refundState" <> 'FULL'
          AND GREATEST("collectionEnd", COALESCE("lateUntil", "collectionEnd")) + make_interval(mins => "noShowGraceMinutes") <= ${now}
        RETURNING "id"`;
      if (rows.length === 0) return null;
      return this.afterNoShow(tx, orderId, settings, now);
    });
    if (!done) return false;

    this.realtime.orderNoShow(done.socket);
    await this.notifier.noShow(done.notice);
    await this.payouts.enqueue(orderId);
    this.logger.log(JSON.stringify({ msg: 'savers order no-show', orderId: done.notice.orderId }));
    return true;
  }

  /** Repairs missed jobs (R-ORD-30). Returns how many orders it made NO_SHOW. */
  async sweep(): Promise<number> {
    const now = this.clock.now();
    const due = await this.prisma.$queryRaw<{ id: number }[]>`
      SELECT "id" FROM "savers_orders"
      WHERE "status" = 'AWAITING_COLLECTION'
        AND "refundState" <> 'FULL'
        AND "collectionEnd" <= ${now}
        AND GREATEST("collectionEnd", COALESCE("lateUntil", "collectionEnd")) + make_interval(mins => "noShowGraceMinutes") <= ${now}
      ORDER BY "collectionEnd" ASC
      LIMIT ${NO_SHOW_SWEEP_BATCH}`;
    let marked = 0;
    for (const { id } of due) {
      try {
        if (await this.markNoShow(id)) marked++;
      } catch (err) {
        this.logger.warn(`No-show sweep: order ${id} failed: ${(err as Error).message}`);
      }
    }
    return marked;
  }

  /** R-ORD-35 thresholds; null (no flag, the no-show still happens) when the market has no settings. */
  private async flagSettings(marketCode: string | null, now: Date): Promise<FlagSettings | null> {
    if (marketCode) {
      try {
        return (await this.markets.resolve(marketCode, now)).settings;
      } catch {
        // fall through
      }
    }
    this.logger.warn(`No market settings for ${marketCode ?? 'a site without a market'}: no-show not counted for consumer flags`);
    return null;
  }

  private async afterNoShow(tx: Tx, orderId: number, settings: FlagSettings | null, now: Date) {
    const order = await tx.saversOrder.findUniqueOrThrow({ where: { id: orderId }, include: { authorisations: true } });
    const recipientId = foodRecipientId(order, order.authorisations);
    await tx.saversOrder.update({ where: { id: orderId }, data: { noShowConsumerId: recipientId } });
    await tx.collectionAuthorisation.updateMany({
      where: { orderId, status: CollectionAuthorisationStatus.ACTIVE },
      data: { status: CollectionAuthorisationStatus.VOID },
    });
    await tx.collectionCode.updateMany({ where: { orderId, status: 'ACTIVE' }, data: { status: 'VOID' } });
    await tx.orderEvent.create({
      data: { orderId, type: ORDER_EVENT.NO_SHOW, actorType: OrderActorType.SYSTEM, data: { noShowAt: now.toISOString() } },
    });
    const { lines } = await orderEventLines(tx, orderId);
    await writeLineOutcomes(tx, order, lines, OutcomePathway.NO_SHOW, now);

    const purchaser = await tx.consumer.findUniqueOrThrow({ where: { id: order.purchaserId }, select: { consumerRef: true } });
    await this.outbox.add(tx, {
      type: 'savers.order.no_show',
      aggregateType: 'SaversOrder',
      aggregateId: order.publicId,
      data: { orderId: order.publicId, purchaserRef: purchaser.consumerRef },
      occurredAt: now,
    });
    if (settings) await recordNoShowFlag(tx, recipientId, settings, now);
    return {
      socket: {
        orderId: order.publicId,
        siteId: order.siteId,
        shortRef: shortRef(order.reference),
        lines: lines.map((l) => ({ name: l.name, quantity: l.quantity })),
      },
      notice: { organisationId: order.organisationId, siteId: order.siteId, orderId: order.publicId, reference: order.reference },
    };
  }
}
