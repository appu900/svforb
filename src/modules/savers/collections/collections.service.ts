import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { OrderActorType, OrderRefundState, Prisma, ProductKind, SaversOrder, SaversOrderLine, SaversOrderStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { RedisService } from '../../../infra/redis/redis.service';
import { zonedMidnight } from '../../marketplace-core/modules/fee-preview';
import { CollectionCodeCrypto } from '../orders/collection-code.crypto';
import { ProductAccessPolicy, ProductCaller } from '../products/product-access';
import { codeInvalid, codeLocked, codeWrongSite, forbiddenSite } from '../savers.errors';
import { SaversClock } from '../savers-clock';
import {
  CODE_ATTEMPTS_MAX,
  CODE_ATTEMPTS_WINDOW_S,
  CODE_LOCK_S,
  COLLECTION_EVENT,
  JUST_COLLECTED_MS,
  shortRef,
} from './collections.constants';
import { NoShowService } from './no-show.service';
import { inRedemptionWindow, redemptionDeadline, redemptionStateError, RedemptionResult, RedemptionService } from './redemption.service';

type OrderWithLines = SaversOrder & { lines: (SaversOrderLine & { listing: { publicId: string; imageUrl: string | null } })[] };
const LINES = { lines: { orderBy: { id: 'asc' as const }, include: { listing: { select: { publicId: true, imageUrl: true } } } } };

interface LineView {
  name: string;
  quantity: number;
  /** SG1 (B12, B14, B15): the listing's picture, and BAG or ITEM for the chip */
  kind: ProductKind;
  imageUrl: string | null;
}

/** CONTRACT B.5 order row (B11 awaiting, B13 verify). No consumer PII anywhere (R-COL-11). */
export interface CollectionOrderRow {
  orderId: string;
  shortRef: string;
  lines: LineView[];
  paymentStatus: 'PAID';
  giftOrNominee: boolean;
}

export interface VerifiedOrder extends CollectionOrderRow {
  collectionStart: string;
  collectionEnd: string;
  lateUntil: string | null;
}

export interface CollectionsView {
  siteTimezone: string;
  justCollected: { orderId: string; shortRef: string; lines: LineView[]; collectedAt: string; method: string }[];
  awaiting: { windowStart: string; windowEnd: string; orders: CollectionOrderRow[] }[];
  afterWindow: {
    inGrace: { orderId: string; shortRef: string; lines: LineView[]; graceEndsAt: string; windowStart: string; windowEnd: string }[];
    /** `listingId` opens Remaining Food (B16) for the first line */
    noShows: { orderId: string; shortRef: string; lines: LineView[]; windowStart: string; windowEnd: string; listingId: string | null }[];
  };
  counts: { awaitingOrders: number; itemsToPrepare: number };
}

export interface PreparationView {
  orders: number;
  items: number;
  windows: { windowStart: string; windowEnd: string; items: number; products: LineView[] }[];
}

const lineView = (o: OrderWithLines): LineView[] => o.lines.map((l) => ({ name: l.name, quantity: l.quantity, kind: l.kind, imageUrl: l.listing.imageUrl }));
const windowOf = (o: SaversOrder) => ({ windowStart: o.collectionStart.toISOString(), windowEnd: o.collectionEnd.toISOString() });
const units = (o: OrderWithLines): number => o.lines.reduce((n, l) => n + l.quantity, 0);
const row = (o: OrderWithLines): CollectionOrderRow => ({
  orderId: o.publicId,
  shortRef: shortRef(o.reference),
  lines: lineView(o),
  paymentStatus: 'PAID',
  giftOrNominee: o.fulfilmentType !== 'SELF_COLLECT',
});
const attemptsKey = (siteId: number) => `savers:code-attempts:site:${siteId}`;
const lockKey = (siteId: number) => `savers:code-lock:site:${siteId}`;

/**
 * Business collections (S8; CONTRACT B.5, SPEC §8.3, R-COL-03/04, R-ORD-31). Site access as for listings: anyone
 * who may list at the site may verify and hand over; view-only roles read only; drivers and charities never see it.
 */
@Injectable()
export class CollectionsService {
  private readonly logger = new Logger(CollectionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly access: ProductAccessPolicy,
    private readonly codes: CollectionCodeCrypto,
    private readonly redis: RedisService,
    private readonly redemption: RedemptionService,
    private readonly noShows: NoShowService,
  ) {}

  /** B11 for one site and local date (default today in the site's timezone). */
  async view(caller: ProductCaller, siteId: number, date?: string): Promise<CollectionsView> {
    await this.access.assertSiteInReach(caller, siteId);
    const { timezone, orders } = await this.dayOrders(siteId, date);
    const now = this.clock.now();
    const awaiting = orders.filter((o) => o.status === SaversOrderStatus.AWAITING_COLLECTION && o.refundState !== OrderRefundState.FULL);
    const inWindow = awaiting.filter((o) => now <= redemptionDeadline(o));
    const afterWindow = awaiting.filter((o) => now > redemptionDeadline(o));

    const groups = new Map<string, { windowStart: string; windowEnd: string; orders: CollectionOrderRow[] }>();
    for (const o of inWindow) {
      const k = `${o.collectionStart.toISOString()}|${o.collectionEnd.toISOString()}`;
      const g = groups.get(k) ?? { windowStart: o.collectionStart.toISOString(), windowEnd: o.collectionEnd.toISOString(), orders: [] };
      g.orders.push(row(o));
      groups.set(k, g);
    }
    // Just collected: by collectedAt, whatever day the window was on.
    const recent = await this.prisma.saversOrder.findMany({
      where: { siteId, status: SaversOrderStatus.COLLECTED, collectedAt: { gte: new Date(now.getTime() - JUST_COLLECTED_MS), lte: now } },
      include: LINES,
      orderBy: { collectedAt: 'desc' },
    });

    return {
      siteTimezone: timezone,
      justCollected: recent.map((o) => ({
        orderId: o.publicId,
        shortRef: shortRef(o.reference),
        lines: lineView(o),
        collectedAt: (o.collectedAt as Date).toISOString(),
        method: o.redemptionMethod as string,
      })),
      awaiting: [...groups.values()].sort((a, b) => a.windowStart.localeCompare(b.windowStart) || a.windowEnd.localeCompare(b.windowEnd)),
      afterWindow: {
        inGrace: afterWindow.map((o) => ({
          orderId: o.publicId,
          shortRef: shortRef(o.reference),
          lines: lineView(o),
          graceEndsAt: new Date(redemptionDeadline(o).getTime() + o.noShowGraceMinutes * 60_000).toISOString(),
          ...windowOf(o),
        })),
        noShows: orders
          .filter((o) => o.status === SaversOrderStatus.NO_SHOW)
          .map((o) => ({ orderId: o.publicId, shortRef: shortRef(o.reference), lines: lineView(o), ...windowOf(o), listingId: o.lines[0]?.listing.publicId ?? null })),
      },
      counts: { awaitingOrders: awaiting.length, itemsToPrepare: awaiting.reduce((n, o) => n + units(o), 0) },
    };
  }

  /** B12: outstanding paid quantities by window, then product. */
  async preparation(caller: ProductCaller, siteId: number, date?: string): Promise<PreparationView> {
    await this.access.assertSiteInReach(caller, siteId);
    const { orders } = await this.dayOrders(siteId, date);
    const awaiting = orders.filter((o) => o.status === SaversOrderStatus.AWAITING_COLLECTION && o.refundState !== OrderRefundState.FULL);
    const windows = new Map<string, { windowStart: string; windowEnd: string; items: number; products: Map<string, LineView> }>();
    for (const o of awaiting) {
      const k = `${o.collectionStart.toISOString()}|${o.collectionEnd.toISOString()}`;
      const w = windows.get(k) ?? { windowStart: o.collectionStart.toISOString(), windowEnd: o.collectionEnd.toISOString(), items: 0, products: new Map() };
      for (const l of o.lines) {
        w.items += l.quantity;
        const p = w.products.get(l.name);
        if (p) {
          p.quantity += l.quantity;
          p.imageUrl ??= l.listing.imageUrl;
        } else w.products.set(l.name, { name: l.name, quantity: l.quantity, kind: l.kind, imageUrl: l.listing.imageUrl });
      }
      windows.set(k, w);
    }
    return {
      orders: awaiting.length,
      items: awaiting.reduce((n, o) => n + units(o), 0),
      windows: [...windows.values()]
        .sort((a, b) => a.windowStart.localeCompare(b.windowStart) || a.windowEnd.localeCompare(b.windowEnd))
        .map((w) => ({
          windowStart: w.windowStart,
          windowEnd: w.windowEnd,
          items: w.items,
          products: [...w.products.values()].sort((a, b) => a.name.localeCompare(b.name)),
        })),
    };
  }

  /**
   * B13 (R-COL-03). Verifying never redeems. Matching order: an ACTIVE code at this site (then the window check);
   * the latest used/void code at this site (its order's state error); an ACTIVE code at another site of the same
   * organisation (WRONG_SITE); else INVALID. INVALID and WRONG_SITE count toward the per-site lock.
   */
  async verifyCode(caller: ProductCaller, siteId: number, code: string): Promise<VerifiedOrder> {
    await this.access.assertCanWriteSite(caller, siteId);
    const redis = this.redis.getClient();
    const lockTtl = await redis.ttl(lockKey(siteId));
    if (lockTtl > 0) throw codeLocked({ lockedUntil: new Date(this.clock.now().getTime() + lockTtl * 1000).toISOString() });

    const codeHash = this.codes.hash(code);
    const here = await this.prisma.collectionCode.findMany({ where: { siteId, codeHash }, orderBy: { id: 'desc' }, take: 5 });
    const active = here.find((c) => c.status === 'ACTIVE');
    const match = active ?? here[0];
    if (match) {
      const order = await this.prisma.saversOrder.findUniqueOrThrow({ where: { id: match.orderId }, include: LINES });
      const ok =
        active !== undefined &&
        order.status === SaversOrderStatus.AWAITING_COLLECTION &&
        order.refundState !== OrderRefundState.FULL &&
        inRedemptionWindow(order, this.clock.now());
      if (!ok) throw redemptionStateError(order);
      return {
        ...row(order),
        collectionStart: order.collectionStart.toISOString(),
        collectionEnd: order.collectionEnd.toISOString(),
        lateUntil: order.lateUntil?.toISOString() ?? null,
      };
    }
    const elsewhere = await this.prisma.collectionCode.findFirst({
      where: { codeHash, status: 'ACTIVE', siteId: { not: siteId }, order: { organisationId: caller.organisationId } },
      select: { id: true },
    });
    await this.failedAttempt(siteId);
    throw elsewhere ? codeWrongSite() : codeInvalid();
  }

  /** B14 "Hand over food": redeem as RETAILER_CODE (R-COL-04). */
  async handover(caller: ProductCaller, publicId: string, siteId: number, idempotencyKey: string): Promise<RedemptionResult> {
    await this.access.assertCanWriteSite(caller, siteId);
    return this.redemption.redeem(publicId, { type: 'BUSINESS_USER', userId: caller.userId, siteId }, idempotencyKey);
  }

  /** B11.1 "Allow late collection" (R-ORD-31): lateUntil = max(now, collectionEnd) + minutes; extends only. */
  async allowLate(caller: ProductCaller, publicId: string, minutes: number): Promise<{ orderId: string; lateUntil: string }> {
    const order = await this.prisma.saversOrder.findUnique({ where: { publicId } });
    if (!order || !(await this.access.isSiteInReach(caller, order.siteId))) throw forbiddenSite();
    await this.access.assertCanWriteSite(caller, order.siteId);
    const now = this.clock.now();
    const base = now > order.collectionEnd ? now : order.collectionEnd;
    const lateUntil = new Date(base.getTime() + minutes * 60_000);

    const updated = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ lateUntil: Date }[]>`
        UPDATE "savers_orders" SET "lateUntil" = ${lateUntil}, "updatedAt" = ${now}
        WHERE "id" = ${order.id} AND "status" = 'AWAITING_COLLECTION' AND "refundState" <> 'FULL'
          AND ("lateUntil" IS NULL OR "lateUntil" < ${lateUntil})
        RETURNING "lateUntil"`;
      if (rows.length === 0) return null;
      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: COLLECTION_EVENT.LATE_ALLOWED,
          actorType: OrderActorType.BUSINESS_USER,
          actorRef: String(caller.userId),
          data: { minutes, previousLateUntil: order.lateUntil?.toISOString() ?? null, lateUntil: lateUntil.toISOString() } as Prisma.InputJsonValue,
        },
      });
      return rows[0].lateUntil;
    });
    if (updated) {
      // R-ORD-31: the no-show check moves with the new deadline.
      await this.noShows.schedule({ id: order.id, collectionEnd: order.collectionEnd, lateUntil: updated, noShowGraceMinutes: order.noShowGraceMinutes });
      return { orderId: order.publicId, lateUntil: updated.toISOString() };
    }
    const actual = await this.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } });
    if (actual.status === SaversOrderStatus.AWAITING_COLLECTION && actual.refundState !== OrderRefundState.FULL && actual.lateUntil) {
      // Already allowed at least this late: nothing to extend.
      return { orderId: actual.publicId, lateUntil: actual.lateUntil.toISOString() };
    }
    throw redemptionStateError(actual);
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  /** Paid orders whose window starts on the local date at the site (today when no date). */
  private async dayOrders(siteId: number, date?: string): Promise<{ timezone: string; orders: OrderWithLines[] }> {
    const site = await this.prisma.site.findUnique({ where: { id: siteId }, select: { timezone: true } });
    const timezone = site?.timezone ?? 'UTC';
    const day = date ?? localDate(this.clock.now(), timezone);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!m) throw new BadRequestException('date must be YYYY-MM-DD');
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const from = zonedMidnight(y, mo, d, timezone);
    const next = new Date(Date.UTC(y, mo - 1, d + 1));
    const to = zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), timezone);
    const orders = await this.prisma.saversOrder.findMany({
      where: {
        siteId,
        status: { in: [SaversOrderStatus.AWAITING_COLLECTION, SaversOrderStatus.COLLECTED, SaversOrderStatus.NO_SHOW] },
        collectionStart: { gte: from, lt: to },
      },
      include: LINES,
      orderBy: [{ collectionStart: 'asc' }, { id: 'asc' }],
    });
    return { timezone, orders };
  }

  private async failedAttempt(siteId: number): Promise<void> {
    const redis = this.redis.getClient();
    const n = await redis.incr(attemptsKey(siteId));
    if (n === 1) await redis.expire(attemptsKey(siteId), CODE_ATTEMPTS_WINDOW_S);
    if (n >= CODE_ATTEMPTS_MAX) {
      await redis.set(lockKey(siteId), '1', 'EX', CODE_LOCK_S);
      await redis.del(attemptsKey(siteId));
      this.logger.warn(JSON.stringify({ msg: 'savers code entry locked', siteId }));
    }
  }
}

/** YYYY-MM-DD of `at` in `timeZone`. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}
