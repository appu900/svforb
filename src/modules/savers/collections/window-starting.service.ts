import { Inject, Injectable, Logger } from '@nestjs/common';
import { OrderRefundState, SaversOrder, SaversOrderStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SAVERS_BUSINESS_NOTIFIER, SaversBusinessNotifier } from '../notifications/savers-business-notifier';
import { WINDOW_STARTING_LEAD_MS } from '../orders/orders.constants';
import { OrdersQueue } from '../orders/orders.queue';
import { SaversClock } from '../savers-clock';

/**
 * SAVERS_WINDOW_STARTING (SPEC §9, S8c): 15 minutes before a collection window with paid orders, one push per site
 * and window start, counting the orders still awaiting collection then. Nothing is sent when none are left.
 */
@Injectable()
export class WindowStartingService {
  private readonly logger = new Logger(WindowStartingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly queue: OrdersQueue,
    @Inject(SAVERS_BUSINESS_NOTIFIER) private readonly notifier: SaversBusinessNotifier,
  ) {}

  /** After payment commits. */
  async schedule(order: Pick<SaversOrder, 'siteId' | 'collectionStart'>): Promise<void> {
    const noticeAt = new Date(order.collectionStart.getTime() - WINDOW_STARTING_LEAD_MS);
    await this.queue.scheduleWindowStarting(order.siteId, order.collectionStart, noticeAt, this.clock.now());
  }

  /** The job. Returns whether a push was sent. */
  async notify(siteId: number, windowStartIso: string): Promise<boolean> {
    const windowStart = new Date(windowStartIso);
    const orders = await this.prisma.saversOrder.findMany({
      where: {
        siteId,
        collectionStart: windowStart,
        status: SaversOrderStatus.AWAITING_COLLECTION,
        refundState: { not: OrderRefundState.FULL },
      },
      select: { organisationId: true, lines: { select: { quantity: true } } },
    });
    if (orders.length === 0) return false;
    const site = await this.prisma.site.findUnique({ where: { id: siteId }, select: { timezone: true } });
    await this.notifier.windowStarting({
      organisationId: orders[0].organisationId,
      siteId,
      windowStart,
      orders: orders.length,
      items: orders.reduce((n, o) => n + o.lines.reduce((m, l) => m + l.quantity, 0), 0),
      timezone: site?.timezone ?? 'UTC',
    });
    this.logger.log(JSON.stringify({ msg: 'savers window starting notice', siteId, windowStart: windowStartIso, orders: orders.length }));
    return true;
  }
}
