import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SellMoreChargeStatus, SellMoreNoticeStatus, SellMoreOrderStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SaversClock } from '../../savers/savers-clock';
import { MINUTE_MS, SellMoreJobRegistry } from './job-registry';

const HOUR_MS = 60 * MINUTE_MS;

/**
 * Looks for things that should never be there, every 15 minutes. Changes nothing: each finding is one JSON log line with an
 * `alert` field (api/DEPLOY.md lists them). `SELL_MORE_HEALTH` is written every time, so silence means the jobs are down.
 */
@Injectable()
export class SellMoreHealthService implements OnModuleInit {
  private readonly logger = new Logger(SellMoreHealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: SellMoreJobRegistry,
    private readonly clock: SaversClock,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: 'health.check', everyMs: 15 * MINUTE_MS, run: () => this.check() });
  }

  async check(): Promise<Record<string, number>> {
    const now = this.clock.now().getTime();
    const ago = (ms: number) => new Date(now - ms);
    const [listings, lots, orders, notices, charges] = await Promise.all([
      this.listingMismatches(),
      this.lotMismatches(),
      // Timers run every minute; much later means they don't.
      this.prisma.sellMoreOrder.count({
        where: {
          OR: [
            { status: SellMoreOrderStatus.REQUESTED, expiresAt: { lt: ago(15 * MINUTE_MS) } },
            { status: SellMoreOrderStatus.DELIVERED, autoConfirmStoppedAt: null, autoConfirmAt: { lt: ago(HOUR_MS) } },
          ],
        },
      }),
      this.prisma.sellMoreNotice.count({ where: { status: SellMoreNoticeStatus.PENDING, nextTryAt: { lt: ago(30 * MINUTE_MS) } } }),
      this.prisma.sellMoreCharge.count({ where: { status: { in: [SellMoreChargeStatus.SCHEDULED, SellMoreChargeStatus.RETRYING] }, nextTryAt: { lt: ago(2 * HOUR_MS) } } }),
    ]);
    const found: Record<string, number> = {};
    const alert = (key: string, count: number, data: object = {}) => {
      if (!count) return;
      found[key] = count;
      this.logger.error(JSON.stringify({ alert: key, count, ...data }));
    };
    alert('SELL_MORE_STOCK_MISMATCH', listings.length + lots.length, { listings, lots });
    alert('SELL_MORE_ORDERS_STUCK', orders);
    alert('SELL_MORE_NOTICES_STUCK', notices);
    alert('SELL_MORE_CHARGES_STUCK', charges);
    this.logger.log(JSON.stringify({ event: 'SELL_MORE_HEALTH', problems: Object.keys(found).length }));
    return found;
  }

  /** What a listing says is held must be exactly its active holds, and never more than was listed. */
  private async listingMismatches(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT l."publicId" AS id
      FROM "sell_more_listings" l
      LEFT JOIN (SELECT "listingId", SUM("units") AS held FROM "sell_more_stock_holds" WHERE "status" = 'ACTIVE' GROUP BY 1) h ON h."listingId" = l."id"
      WHERE l."publishedAt" IS NOT NULL
        AND (l."heldUnits" <> COALESCE(h.held, 0) OR l."heldUnits" + l."soldUnits" + l."withdrawnUnits" > l."totalUnits")
      LIMIT 20`;
    return rows.map((r) => r.id);
  }

  private async lotMismatches(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "publicId" AS id FROM "stock_lots"
      WHERE "listedUnits" < 0 OR "pendingReturnUnits" < 0 OR "listedUnits" + "soldUnits" + "movedOutUnits" + "pendingReturnUnits" > "totalUnits"
      LIMIT 20`;
    return rows.map((r) => r.id);
  }
}
