import { Inject, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import {
  CollectionHolderType,
  Consumer,
  FulfilmentType,
  GiftState,
  OrderActorType,
  OrderRefundState,
  PaymentFailureReason,
  PaymentRecordStatus,
  RefundReason,
  Prisma,
  SaversListing,
  SaversListingStatus,
  SaversOrder,
  SaversOrderStatus,
  StockReservationStatus,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { RefundService } from '../refunds/refund.service';
import { OrderEventName, transition } from '../../marketplace-core/orders/order-state-machine';
import { OutboxService } from '../../outbox/outbox.service';
import { PAYMENT_PROVIDER, PaymentInfo, PaymentProvider, PaymentSettlement } from '../../payments/payment-provider.interface';
import { PaymentEventHandler, PaymentEventsHub, PaymentSignal } from '../../payments/webhooks/payment-events.hub';
import { remaining } from '../listings/listing.rules';
import { AfterCommit, ListingsService, runAfter } from '../listings/listings.service';
import { NoShowService } from '../collections/no-show.service';
import { WindowStartingService } from '../collections/window-starting.service';
import { SAVERS_BUSINESS_NOTIFIER, SaversBusinessNotifier } from '../notifications/savers-business-notifier';
import { SAVERS_REALTIME, SaversRealtime } from '../realtime/savers-realtime';
import { SaversClock } from '../savers-clock';
import { CollectionCodeCrypto } from './collection-code.crypto';
import { orderEventLines } from './order-event-data';
import { COLLECTION_CODE_ATTEMPTS, ORDER_EVENT, ORDER_EXPIRY_SWEEP_BATCH } from './orders.constants';

type Tx = Prisma.TransactionClient;

/** CONTRACT §C payment-status (C.3). */
export interface PaymentStatusView {
  orderId: string;
  reference: string;
  status: SaversOrderStatus;
  failureReason: PaymentFailureReason | null;
}

/** What a provider status means for an unpaid order. */
const PROVIDER_SUCCEEDED = 'succeeded';
const PROVIDER_CANCELED = 'canceled';

/**
 * The paid path of an order (S7b; SPEC §7 payment flow, R-ORD-07/08, R-INV-05; ARCHITECTURE §6 "Purchase").
 *
 * Every entry point (webhook, the app's payment-status check, reservation expiry) re-reads the PaymentIntent and
 * then changes the order under its row lock, so they can run in any order, any number of times (E3): an order is
 * confirmed once, gets one code, one authorisation and one `savers.order.paid`. Stock moves under the listing row
 * locks, always in listing id order (R-INV-03).
 */
@Injectable()
export class OrderPaymentService implements OnModuleInit, PaymentEventHandler {
  private readonly logger = new Logger(OrderPaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly listings: ListingsService,
    private readonly outbox: OutboxService,
    private readonly codes: CollectionCodeCrypto,
    private readonly hub: PaymentEventsHub,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(SAVERS_BUSINESS_NOTIFIER) private readonly notifier: SaversBusinessNotifier,
    @Inject(SAVERS_REALTIME) private readonly realtime: SaversRealtime,
    private readonly noShows: NoShowService,
    private readonly windowStarting: WindowStartingService,
    private readonly refunds: RefundService,
  ) {}

  onModuleInit(): void {
    this.hub.register(this);
  }

  // ─── entry points ───────────────────────────────────────────────────────────

  /** Stripe webhook (`payment_intent.succeeded|payment_failed|canceled`), via the payments queue. */
  async onPaymentSignal(paymentId: string, signal: PaymentSignal): Promise<void> {
    const order = await this.prisma.saversOrder.findUnique({ where: { paymentIntentId: paymentId }, select: { id: true } });
    if (!order) {
      this.logger.warn(JSON.stringify({ msg: 'savers payment event for no order', paymentId, signal }));
      return;
    }
    await this.sync(order.id, signal);
  }

  /** `POST /internal/savers/orders/:publicId/payment-status`: the purchaser's own order, checked with the provider. */
  async paymentStatus(consumer: Consumer, publicId: string): Promise<PaymentStatusView> {
    const order = await this.prisma.saversOrder.findUnique({ where: { publicId } });
    if (!order || order.purchaserId !== consumer.id) throw new NotFoundException('Order not found');
    if (order.status === SaversOrderStatus.PENDING_PAYMENT || order.status === SaversOrderStatus.PAYMENT_FAILED) {
      try {
        await this.sync(order.id);
        const now = this.clock.now();
        const fresh = await this.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } });
        if (fresh.status === SaversOrderStatus.PENDING_PAYMENT && fresh.reservationExpiresAt <= now) await this.expire(order.id);
      } catch (err) {
        // The app polls again; it must see the stored state rather than an error.
        this.logger.warn(JSON.stringify({ msg: 'savers payment-status check failed', orderId: publicId, error: (err as Error).message }));
      }
    }
    const fresh = await this.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } });
    return { orderId: fresh.publicId, reference: fresh.reference, status: fresh.status, failureReason: fresh.paymentFailureReason };
  }

  /** Delayed job at `reservationExpiresAt` and the 1-minute sweep (R-INV-05, E2). */
  async expire(orderId: number): Promise<void> {
    const order = await this.prisma.saversOrder.findUnique({ where: { id: orderId } });
    if (!order || order.status !== SaversOrderStatus.PENDING_PAYMENT || order.reservationExpiresAt > this.clock.now()) return;
    if (order.paymentIntentId) {
      // Cancel first, so the consumer can no longer pay for units about to be released.
      try {
        await this.provider.cancelPayment(order.paymentIntentId);
      } catch (err) {
        const payment = await this.provider.getPayment(order.paymentIntentId).catch(() => null);
        if (payment?.status === PROVIDER_SUCCEEDED) return this.confirm(order.id, payment);
        if (payment?.status !== PROVIDER_CANCELED) throw err;
      }
    }
    await this.fail(order.id, PaymentFailureReason.EXPIRED);
  }

  /** Orders whose expiry job was missed (Redis down, deploy). */
  async sweepExpired(): Promise<number> {
    const due = await this.prisma.saversOrder.findMany({
      where: { status: SaversOrderStatus.PENDING_PAYMENT, reservationExpiresAt: { lte: this.clock.now() } },
      select: { id: true },
      orderBy: { reservationExpiresAt: 'asc' },
      take: ORDER_EXPIRY_SWEEP_BATCH,
    });
    for (const { id } of due) {
      try {
        await this.expire(id);
      } catch (err) {
        this.logger.warn(JSON.stringify({ msg: 'savers reservation expiry failed', id, error: (err as Error).message }));
      }
    }
    return due.length;
  }

  // ─── provider state → order ─────────────────────────────────────────────────

  private async sync(orderId: number, signal?: PaymentSignal): Promise<void> {
    const order = await this.prisma.saversOrder.findUniqueOrThrow({ where: { id: orderId } });
    if (!order.paymentIntentId) return;
    // R-ORD-07: only the provider's own state confirms an order, never the event body or the client.
    const payment = await this.provider.getPayment(order.paymentIntentId);
    if (payment.status === PROVIDER_SUCCEEDED) return this.confirm(order.id, payment);
    if (signal === 'CANCELED' || payment.status === PROVIDER_CANCELED) return this.fail(order.id, PaymentFailureReason.CANCELLED);
    if (signal === 'FAILED') return this.fail(order.id, PaymentFailureReason.DECLINED);
    // requires_payment_method / requires_action / processing: still waiting for the consumer or the bank.
  }

  private async confirm(orderId: number, payment: PaymentInfo): Promise<void> {
    const settlement = await this.provider.getPaymentSettlement(payment.id);
    const effects: AfterCommit = [];
    const refund = await this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, orderId);
      if (order.status === SaversOrderStatus.PENDING_PAYMENT) {
        await this.convertReservations(tx, order);
        await this.markPaid(tx, order, 'PAYMENT_SUCCEEDED', payment, settlement, effects);
        return false;
      }
      if (order.status !== SaversOrderStatus.PAYMENT_FAILED) return false; // already confirmed (E3) or later states
      if (order.paymentFailureReason === PaymentFailureReason.STOCK_GONE) return order.refundState !== OrderRefundState.FULL;
      // Paid after the reservation was released (R-ORD-08 late success): confirm only if it is still buyable.
      if (await this.reserveAgain(tx, order, effects)) {
        await this.orderEvent(tx, order.id, ORDER_EVENT.LATE_PAYMENT_CONFIRMED, payment.id, { previousFailureReason: order.paymentFailureReason });
        await this.markPaid(tx, order, 'LATE_PAYMENT_SUCCEEDED', payment, settlement, effects);
        return false;
      }
      await tx.saversOrder.update({ where: { id: order.id }, data: { paymentFailureReason: PaymentFailureReason.STOCK_GONE } });
      await this.recordPayment(tx, payment.id, PaymentRecordStatus.SUCCEEDED, settlement);
      return true;
    });
    await runAfter(effects, this.logger);
    if (refund) await this.refundStockGone(orderId);
  }

  private async fail(orderId: number, reason: PaymentFailureReason): Promise<void> {
    const effects: AfterCommit = [];
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, orderId);
      if (order.status !== SaversOrderStatus.PENDING_PAYMENT) return;
      await this.releaseReservations(tx, order, effects);
      await tx.saversOrder.update({
        where: { id: order.id },
        data: { status: transition(order, 'PAYMENT_FAILED'), paymentFailureReason: reason },
      });
      if (order.paymentIntentId) {
        const status = reason === PaymentFailureReason.DECLINED ? PaymentRecordStatus.FAILED : PaymentRecordStatus.CANCELLED;
        await this.recordPayment(tx, order.paymentIntentId, status, null);
      }
      const type = reason === PaymentFailureReason.EXPIRED ? ORDER_EVENT.RESERVATION_EXPIRED : ORDER_EVENT.PAYMENT_FAILED;
      await this.orderEvent(tx, order.id, type, order.paymentIntentId, { reason });
    });
    await runAfter(effects, this.logger);
    this.logger.log(JSON.stringify({ msg: 'savers order payment failed', orderId, reason }));
  }

  /**
   * Full refund of a late payment whose stock is gone, through RefundService (S9b): a Refund row, counted at once,
   * ledger CHARGE / FEE / REFUND when the provider confirms it. A provider failure is retried by the refund job and sweep.
   */
  private async refundStockGone(orderId: number): Promise<void> {
    const idempotencyKey = `stock-gone:${orderId}`;
    const refund = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, orderId);
      const existing = await tx.refund.findUnique({ where: { idempotencyKey } });
      if (existing) return existing;
      if (locked.refundState === OrderRefundState.FULL || !locked.paymentIntentId) return null;
      const created = await this.refunds.create(tx, locked, {
        reason: RefundReason.STOCK_GONE,
        businessCaused: false,
        actor: { type: OrderActorType.SYSTEM, ref: null },
        idempotencyKey,
      });
      await this.orderEvent(tx, orderId, ORDER_EVENT.REFUNDED_STOCK_GONE, locked.paymentIntentId, { refundId: created.id, amountMinor: created.amountMinor });
      return created;
    });
    if (!refund) return;
    await this.refunds.executeSafely(refund.id);
    this.logger.log(JSON.stringify({ msg: 'savers late payment refunded, stock gone', orderId, refundId: refund.id }));
  }

  // ─── inside the transaction ─────────────────────────────────────────────────

  private async lockOrder(tx: Tx, orderId: number): Promise<SaversOrder> {
    await tx.$queryRaw`SELECT "id" FROM "savers_orders" WHERE "id" = ${orderId} FOR UPDATE`;
    return tx.saversOrder.findUniqueOrThrow({ where: { id: orderId } });
  }

  /** Paid in time: the held units become sold (remaining unchanged). */
  private async convertReservations(tx: Tx, order: SaversOrder): Promise<void> {
    const held = await tx.stockReservation.findMany({
      where: { orderId: order.id, status: StockReservationStatus.HELD },
      orderBy: { listingId: 'asc' },
    });
    for (const r of held) {
      await this.listings.lock(tx, r.listingId);
      await tx.saversListing.update({
        where: { id: r.listingId },
        data: { quantityReserved: { decrement: r.units }, quantitySold: { increment: r.units } },
      });
      await tx.stockReservation.update({ where: { id: r.id }, data: { status: StockReservationStatus.CONVERTED } });
    }
  }

  /** Unpaid: the held units go back on sale (restock event when the listing was sold out, E22). */
  private async releaseReservations(tx: Tx, order: SaversOrder, effects: AfterCommit): Promise<void> {
    const held = await tx.stockReservation.findMany({
      where: { orderId: order.id, status: StockReservationStatus.HELD },
      orderBy: { listingId: 'asc' },
    });
    for (const r of held) {
      const listing = await this.listings.lock(tx, r.listingId);
      const before = remaining(listing);
      const updated = await tx.saversListing.update({ where: { id: r.listingId }, data: { quantityReserved: { decrement: r.units } } });
      await tx.stockReservation.update({ where: { id: r.id }, data: { status: StockReservationStatus.RELEASED } });
      await this.listings.onRemainingChanged(tx, updated, before, remaining(updated), effects);
    }
  }

  /** Late success: sells the units again if every line is still buyable now; otherwise changes nothing. */
  private async reserveAgain(tx: Tx, order: SaversOrder, effects: AfterCommit): Promise<boolean> {
    const now = this.clock.now();
    const lines = await tx.saversOrderLine.findMany({ where: { orderId: order.id }, orderBy: { listingId: 'asc' } });
    const locked: SaversListing[] = [];
    for (const line of lines) {
      const l = await this.listings.lock(tx, line.listingId);
      if (l.status !== SaversListingStatus.LIVE || l.collectionEnd <= now || remaining(l) < line.quantity) return false;
      locked.push(l);
    }
    for (const [i, line] of lines.entries()) {
      const before = remaining(locked[i]);
      const updated = await tx.saversListing.update({ where: { id: line.listingId }, data: { quantitySold: { increment: line.quantity } } });
      await tx.stockReservation.create({
        data: { listingId: line.listingId, orderId: order.id, units: line.quantity, expiresAt: now, status: StockReservationStatus.CONVERTED },
      });
      await this.listings.onRemainingChanged(tx, updated, before, remaining(updated), effects);
    }
    return true;
  }

  private async markPaid(
    tx: Tx,
    order: SaversOrder,
    event: Extract<OrderEventName, 'PAYMENT_SUCCEEDED' | 'LATE_PAYMENT_SUCCEEDED'>,
    payment: PaymentInfo,
    settlement: PaymentSettlement,
    effects: AfterCommit,
  ): Promise<void> {
    const now = this.clock.now();
    const paid = transition(order, event);
    const awaiting = transition({ module: order.module, status: paid }, 'CONFIRMED');
    await tx.saversOrder.update({
      where: { id: order.id },
      data: {
        status: awaiting,
        feeMinor: settlement.feeMinor,
        paymentFailureReason: null,
        // S10a (R-GFT-02): a gift bought at checkout is unclaimed until its recipient accepts.
        ...(order.fulfilmentType === FulfilmentType.GIFT ? { giftState: GiftState.UNCLAIMED } : {}),
      },
    });
    await this.recordPayment(tx, payment.id, PaymentRecordStatus.SUCCEEDED, settlement);
    await this.orderEvent(tx, order.id, ORDER_EVENT.PAID, payment.id, { amountMinor: payment.amountMinor, feeMinor: settlement.feeMinor });
    await this.orderEvent(tx, order.id, ORDER_EVENT.CONFIRMED, null, {});
    await this.createCode(tx, order);
    await tx.collectionAuthorisation.create({ data: { orderId: order.id, holderType: CollectionHolderType.PURCHASER, consumerId: order.purchaserId } });

    const ctx = await this.paidEventContext(tx, order);
    await this.outbox.add(tx, {
      type: 'savers.order.paid',
      aggregateType: 'SaversOrder',
      aggregateId: order.publicId,
      data: ctx.data,
      occurredAt: now,
    });
    effects.push(
      () =>
        this.notifier.newOrder({
          organisationId: order.organisationId,
          siteId: order.siteId,
          orderId: order.publicId,
          reference: order.reference,
          units: ctx.units,
          collectionStart: order.collectionStart,
          timezone: ctx.timezone,
        }),
      () => this.realtime.orderCreated({ orderId: order.publicId, siteId: order.siteId, shortRef: `#${order.reference.slice(-4)}` }),
      () => this.noShows.schedule(order),
      () => this.windowStarting.schedule(order),
    );
    this.logger.log(JSON.stringify({ msg: 'savers order paid', orderId: order.publicId, reference: order.reference, event }));
  }

  /** R-COL-02: unique among the site's ACTIVE codes (also enforced by a partial unique index). */
  private async createCode(tx: Tx, order: SaversOrder): Promise<void> {
    for (let i = 0; i < COLLECTION_CODE_ATTEMPTS; i++) {
      const code = this.codes.generate();
      const codeHash = this.codes.hash(code);
      const clash = await tx.collectionCode.findFirst({ where: { siteId: order.siteId, codeHash, status: 'ACTIVE' }, select: { id: true } });
      if (clash) continue;
      await tx.collectionCode.create({ data: { orderId: order.id, siteId: order.siteId, codeHash, codeCipher: this.codes.encrypt(code) } });
      return;
    }
    throw new Error(`No free collection code for site ${order.siteId}`);
  }

  /** CONTRACT §F `savers.order.paid` data (receipt R-ORD-10). */
  private async paidEventContext(tx: Tx, order: SaversOrder): Promise<{ data: Record<string, unknown>; units: number; timezone: string }> {
    // One after the other: a transaction client runs one query at a time (pg).
    const { lines, view } = await orderEventLines(tx, order.id);
    const site = await tx.site.findUniqueOrThrow({ where: { id: order.siteId }, select: { name: true, organisationName: true, timezone: true } });
    const org = await tx.organisation.findUniqueOrThrow({ where: { id: order.organisationId }, select: { name: true, brandName: true } });
    const purchaser = await tx.consumer.findUniqueOrThrow({ where: { id: order.purchaserId }, select: { consumerRef: true } });
    const verification = await tx.organisationVerification.findUnique({ where: { organisationId: order.organisationId }, select: { abn: true } });
    const timezone = site.timezone ?? 'UTC';
    const data = {
      orderId: order.publicId,
      reference: order.reference,
      purchaserRef: purchaser.consumerRef,
      fulfilmentType: order.fulfilmentType,
      // The names the consumer saw in discovery (CONTRACT C.1).
      siteName: site.name ?? site.organisationName,
      lines: view,
      totalMinor: order.grossMinor,
      savingMinor: order.savingMinor,
      currency: order.currency,
      collectionStart: order.collectionStart.toISOString(),
      collectionEnd: order.collectionEnd.toISOString(),
      siteTimezone: site.timezone,
      receipt: {
        businessName: org.brandName ?? org.name,
        abn: verification?.abn ?? null,
        gstMinor: order.taxMinor,
        gstRegistered: order.gstRegistered,
      },
    };
    return { data, units: lines.reduce((n, l) => n + l.quantity, 0), timezone };
  }

  private async recordPayment(tx: Tx, paymentId: string, status: PaymentRecordStatus, settlement: PaymentSettlement | null): Promise<void> {
    await tx.paymentRecord.updateMany({
      where: { providerPaymentId: paymentId },
      data: {
        status,
        ...(settlement ? { feeMinor: settlement.feeMinor, chargeId: settlement.chargeId, balanceTxnId: settlement.balanceTxnId } : {}),
      },
    });
  }

  private async orderEvent(tx: Tx, orderId: number, type: string, actorRef: string | null, data: Record<string, unknown>): Promise<void> {
    await tx.orderEvent.create({
      data: { orderId, type, actorType: OrderActorType.PROVIDER, actorRef, data: data as Prisma.InputJsonValue },
    });
  }
}
