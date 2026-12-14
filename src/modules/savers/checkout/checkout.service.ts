import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import {
  Consumer,
  FulfilmentType,
  MarketStatus,
  ModuleKey,
  OrderActorType,
  Prisma,
  SaversListing,
  SaversListingStatus,
  SaversOrder,
  SaversOrderStatus,

} from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { FeeService } from '../../marketplace-core/fees/fee.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { MarketSettings } from '../../marketplace-core/markets/market.types';
import { roundHalfUp } from '../../marketplace-core/money/round';
import { generateOrderReference } from '../../marketplace-core/orders/order-reference';
import { LIVE_ORDER_STATUSES } from '../../marketplace-core/orders/order-state-machine';
import { PAYMENT_PROVIDER, PaymentProvider } from '../../payments/payment-provider.interface';
import { remaining } from '../listings/listing.rules';
import { AfterCommit, ListingsService, runAfter } from '../listings/listings.service';
import {
  deliveryNotSupported,
  idempotencyConflict,
  incompatibleLines,
  insufficientStock,
  listingNotAvailableForCheckout,
  paymentUnavailable,
  priceChanged,
  purchaseLimit,
  reservationExpired,
  termsRequired,
} from '../savers.errors';
import { OrdersQueue } from '../orders/orders.queue';
import { SaversClock } from '../savers-clock';
import { parseSiteRef } from '../site-ref';
import { ORDER_REFERENCE_ATTEMPTS, SAVERS_CONSUMER_TERMS_VERSION } from './checkout.constants';
import { CheckoutInput, CheckoutResult } from './checkout.types';

type Tx = Prisma.TransactionClient;

interface SaleContext {
  now: Date;
  siteId: number;
  organisationId: number;
  settings: MarketSettings;
  commissionBps: number;
  taxRateBps: number;
  gstRegistered: boolean;
}

/** R-ORD-05: the request as a stable string, so a retry with the same body hashes the same. */
export function checkoutBodyHash(input: CheckoutInput): string {
  const canonical = JSON.stringify({
    siteRef: input.siteRef,
    lines: input.lines.map((l) => ({ listingId: l.listingId, quantity: l.quantity })),
    fulfilmentType: input.fulfilmentType,
    termsAccepted: input.termsAccepted,
    saveCard: input.saveCard,
    expectedTotalMinor: input.expectedTotalMinor,
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function isUniqueViolation(err: unknown, field: string): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false;
  const target = (err.meta?.target ?? '') as string | string[];
  const fields = Array.isArray(target) ? target.join(',') : String(target);
  // The pg adapter does not always name the columns; the message does.
  return fields.includes(field) || err.message.includes(field);
}

/**
 * `POST /internal/savers/checkout` (S7a; SPEC §7, R-ORD-01..07, R-INV-03, R-MKT-02; ARCHITECTURE §6 "Purchase").
 *
 * One transaction locks the listings `FOR UPDATE` in id order (deadlock-safe), re-checks everything, reserves the
 * units and creates the order `PENDING_PAYMENT` with every snapshot. The PaymentIntent is created after the commit
 * (no network call inside a row lock), with an idempotency key per order, and its id stored on the order (one
 * charge only, R-ORD-07). A retry with the same Idempotency-Key and body returns the same order and payment; if the
 * provider failed the first time, the retry creates the payment then.
 */
@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly markets: MarketSettingsService,
    private readonly fees: FeeService,
    private readonly listings: ListingsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly ordersQueue: OrdersQueue,
  ) {}

  async checkout(consumer: Consumer, idempotencyKey: string, input: CheckoutInput): Promise<CheckoutResult> {
    const bodyHash = checkoutBodyHash(input);
    const existing = await this.prisma.saversOrder.findUnique({
      where: { purchaserId_idempotencyKey: { purchaserId: consumer.id, idempotencyKey } },
    });
    if (existing) return this.replay(existing, bodyHash, consumer, input.saveCard);

    if (input.fulfilmentType === FulfilmentType.DELIVERY) throw deliveryNotSupported();
    if (input.termsAccepted !== true) throw termsRequired({ termsVersion: SAVERS_CONSUMER_TERMS_VERSION });
    const siteId = parseSiteRef(input.siteRef);
    if (siteId === null) throw incompatibleLines({ siteRef: input.siteRef });
    const ids = input.lines.map((l) => l.listingId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Each listing may appear only once in lines.');

    // Read before the transaction: none of it needs the row locks, and the transaction must use only its own
    // connection (FeeService / MarketSettingsService query outside it; inside, 20 waiting checkouts would starve the pool).
    const ctx = await this.saleContext(siteId, input.lines[0].listingId);

    let order: SaversOrder | null = null;
    const effects: AfterCommit = [];
    for (let attempt = 1; !order; attempt++) {
      try {
        order = await this.prisma.$transaction((tx) => this.reserve(tx, consumer, idempotencyKey, bodyHash, ctx, input, effects));
      } catch (err) {
        // A double submit with the same key: the first one won; answer with its order.
        if (isUniqueViolation(err, 'idempotencyKey')) {
          const winner = await this.prisma.saversOrder.findUniqueOrThrow({
            where: { purchaserId_idempotencyKey: { purchaserId: consumer.id, idempotencyKey } },
          });
          return this.replay(winner, bodyHash, consumer, input.saveCard);
        }
        if (isUniqueViolation(err, 'reference') && attempt < ORDER_REFERENCE_ATTEMPTS) continue;
        throw err;
      }
    }
    const created = order;
    effects.push(() => this.ordersQueue.scheduleExpiry(created.id, created.reservationExpiresAt, this.clock.now()));
    await runAfter(effects, this.logger);
    this.logger.log(JSON.stringify({ msg: 'savers order created', orderId: order.publicId, reference: order.reference, grossMinor: order.grossMinor }));
    return this.withPayment(order, consumer, input.saveCard);
  }

  /** The site, the market settings and commission in force now, and GST registration (R-MKT-02 snapshot sources). */
  private async saleContext(siteId: number, listingId: string): Promise<SaleContext> {
    const now = this.clock.now();
    const site = await this.prisma.site.findUnique({
      where: { id: siteId },
      select: { isActive: true, marketCode: true, organisationId: true, market: { select: { status: true, taxRateBps: true } } },
    });
    if (!site || !site.isActive || !site.marketCode || !site.market || site.market.status !== MarketStatus.LIVE) {
      throw listingNotAvailableForCheckout({ listingId });
    }
    const { settings } = await this.markets.resolve(site.marketCode, now);
    const { commissionBps } = await this.fees.resolveCommissionBps(site.organisationId, ModuleKey.SAVERS, site.marketCode, now);
    const verification = await this.prisma.organisationVerification.findUnique({
      where: { organisationId: site.organisationId },
      select: { gstRegistered: true },
    });
    return {
      now,
      siteId,
      organisationId: site.organisationId,
      settings,
      commissionBps,
      taxRateBps: site.market.taxRateBps,
      gstRegistered: verification?.gstRegistered === true,
    };
  }

  // ─── inside the transaction ─────────────────────────────────────────────────

  private async reserve(
    tx: Tx,
    consumer: Consumer,
    idempotencyKey: string,
    bodyHash: string,
    ctx: SaleContext,
    input: CheckoutInput,
    effects: AfterCommit,
  ): Promise<SaversOrder> {
    const { now, siteId, settings, commissionBps, taxRateBps, gstRegistered } = ctx;
    const listings = await this.lockListings(tx, input.lines.map((l) => l.listingId));
    const byPublicId = new Map(listings.map((l) => [l.publicId, l]));

    // R-ORD-01: one site, overlapping windows.
    if (listings.some((l) => l.siteId !== siteId)) throw incompatibleLines({ siteRef: input.siteRef });
    const collectionStart = new Date(Math.max(...listings.map((l) => l.collectionStart.getTime())));
    const collectionEnd = new Date(Math.min(...listings.map((l) => l.collectionEnd.getTime())));
    if (collectionEnd <= collectionStart) throw incompatibleLines({ reason: 'COLLECTION_WINDOWS_DO_NOT_OVERLAP' });

    // Buyable now, enough left, under the limit (R-DSC-04, R-INV-05, R-ORD-04).
    for (const line of input.lines) {
      const l = byPublicId.get(line.listingId) as SaversListing;
      const available = remaining(l);
      if (l.status === SaversListingStatus.SOLD_OUT || (l.status === SaversListingStatus.LIVE && available < line.quantity)) {
        throw insufficientStock({ listingId: l.publicId, available });
      }
      if (l.status !== SaversListingStatus.LIVE || l.availableFrom > now || l.collectionEnd <= now) {
        throw listingNotAvailableForCheckout({ listingId: l.publicId });
      }
      const limit = l.maxPerCustomer ?? (settings.purchaseLimitsEnabled ? settings.defaultMaxPerCustomer : null);
      if (limit !== null) {
        const bought = await tx.saversOrderLine.aggregate({
          _sum: { quantity: true },
          where: { listingId: l.id, order: { purchaserId: consumer.id, status: { in: [...LIVE_ORDER_STATUSES] } } },
        });
        const already = bought._sum.quantity ?? 0;
        if (already + line.quantity > limit) throw purchaseLimit({ listingId: l.publicId, limit, alreadyBought: already });
      }
    }

    // R-ORD-06: price shown = price charged.
    const currency = listings[0].currency;
    const totalMinor = input.lines.reduce((sum, line) => sum + (byPublicId.get(line.listingId) as SaversListing).saverPriceMinor * line.quantity, 0);
    if (totalMinor !== input.expectedTotalMinor) throw priceChanged({ totalMinor });
    const savingMinor = input.lines.reduce((sum, line) => {
      const l = byPublicId.get(line.listingId) as SaversListing;
      return sum + (l.referencePriceMinor - l.saverPriceMinor) * line.quantity;
    }, 0);

    // R-MKT-02 snapshots (commission with the org override first, market settings, GST) come from ctx.
    const taxMinor = gstRegistered ? roundHalfUp(totalMinor * taxRateBps, 10_000 + taxRateBps) : 0;
    const reservationExpiresAt = new Date(now.getTime() + settings.reservationTtlSeconds * 1000);
    const first = listings[0];

    const order = await tx.saversOrder.create({
      data: {
        reference: await this.freeReference(tx),
        organisationId: ctx.organisationId,
        siteId,
        purchaserId: consumer.id,
        fulfilmentType: input.fulfilmentType,
        currency,
        grossMinor: totalMinor,
        taxMinor,
        savingMinor,
        commissionBps,
        donationEnabled: settings.donationEnabled,
        donationShareBps: settings.donationShareBps,
        donationRecipientName: settings.donationRecipientName,
        cancellationCutoffMinutes: settings.cancellationCutoffMinutes,
        noShowGraceMinutes: settings.noShowGraceMinutes,
        taxRateBps,
        gstRegistered,
        termsVersion: SAVERS_CONSUMER_TERMS_VERSION,
        snapshotGroupId: first.snapshotGroupId,
        snapshotClusterId: first.snapshotClusterId,
        snapshotTerritoryId: first.snapshotTerritoryId,
        collectionStart,
        collectionEnd,
        idempotencyKey,
        idempotencyBodyHash: bodyHash,
        reservationExpiresAt,
      },
    });

    for (const line of input.lines) {
      const l = byPublicId.get(line.listingId) as SaversListing;
      const product = l.productId ? await tx.product.findUnique({ where: { id: l.productId }, select: { netWeightKg: true } }) : null;
      await tx.saversOrderLine.create({
        data: {
          orderId: order.id,
          listingId: l.id,
          productId: l.productId,
          name: l.name,
          kind: l.kind,
          foodType: l.foodType,
          categoryKey: l.categoryKey,
          quantity: line.quantity,
          unitPriceMinor: l.saverPriceMinor,
          referencePriceMinor: l.referencePriceMinor,
          netWeightKg: product?.netWeightKg ?? null,
          batchNumber: l.batchNumber,
          foodDateType: l.foodDateType,
          foodDate: l.foodDate,
        },
      });
      await tx.stockReservation.create({ data: { listingId: l.id, orderId: order.id, units: line.quantity, expiresAt: reservationExpiresAt } });
      const before = remaining(l);
      const updated = await tx.saversListing.update({ where: { id: l.id }, data: { quantityReserved: { increment: line.quantity } } });
      await this.listings.onRemainingChanged(tx, updated, before, remaining(updated), effects);
    }

    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        type: 'CREATED',
        actorType: OrderActorType.CONSUMER,
        actorRef: consumer.consumerRef,
        data: { lines: input.lines.map((l) => ({ listingId: l.listingId, quantity: l.quantity })), grossMinor: totalMinor, reservationExpiresAt: reservationExpiresAt.toISOString() },
      },
    });
    return order;
  }

  /** Locks every listing row in id order (R-INV-03; the same order everywhere, so two checkouts never deadlock). */
  private async lockListings(tx: Tx, publicIds: string[]): Promise<SaversListing[]> {
    const rows = await tx.$queryRaw<{ id: number }[]>`
      SELECT "id" FROM "savers_listings" WHERE "publicId" = ANY(${publicIds}::text[]) ORDER BY "id" FOR UPDATE`;
    if (rows.length !== publicIds.length) {
      const found = await tx.saversListing.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: { publicId: true } });
      const known = new Set(found.map((f) => f.publicId));
      throw listingNotAvailableForCheckout({ listingId: publicIds.find((id) => !known.has(id)) });
    }
    return tx.saversListing.findMany({ where: { id: { in: rows.map((r) => r.id) } }, orderBy: { id: 'asc' } });
  }

  /** A reference not in use yet; the unique index still guards the race (caller retries). */
  private async freeReference(tx: Tx): Promise<string> {
    for (let i = 0; i < ORDER_REFERENCE_ATTEMPTS; i++) {
      const reference = generateOrderReference();
      if (!(await tx.saversOrder.findUnique({ where: { reference }, select: { id: true } }))) return reference;
    }
    return generateOrderReference();
  }

  // ─── after the commit ───────────────────────────────────────────────────────

  private async replay(order: SaversOrder, bodyHash: string, consumer: Consumer, saveCard: boolean): Promise<CheckoutResult> {
    if (order.idempotencyBodyHash !== bodyHash) throw idempotencyConflict();
    // S7b: an order that can no longer be paid is not replayed; the app goes back to the offer with a new key.
    const unpaid = order.status === SaversOrderStatus.PENDING_PAYMENT && order.reservationExpiresAt <= this.clock.now();
    if (order.status === SaversOrderStatus.PAYMENT_FAILED || unpaid) throw reservationExpired({ orderId: order.publicId });
    return this.withPayment(order, consumer, saveCard);
  }

  /** Creates (or finds) the PaymentIntent and builds the CONTRACT response. */
  private async withPayment(order: SaversOrder, consumer: Consumer, saveCard: boolean): Promise<CheckoutResult> {
    try {
      const customerId = await this.customerFor(consumer);
      const payment = order.paymentIntentId
        ? await this.provider.getPayment(order.paymentIntentId)
        : await this.provider.createPayment({
            amountMinor: order.grossMinor,
            currency: order.currency,
            customerId,
            orderId: order.publicId,
            reference: order.reference,
            saveCard,
            idempotencyKey: `savers-order:${order.publicId}`,
          });
      if (!order.paymentIntentId) {
        // Concurrent retries get the same intent from the provider (same idempotency key); only the first stores it.
        const stored = await this.prisma.saversOrder.updateMany({ where: { id: order.id, paymentIntentId: null }, data: { paymentIntentId: payment.id } });
        if (stored.count === 1) {
          await this.prisma.paymentRecord.create({
            data: { orderId: order.id, provider: this.provider.key, providerPaymentId: payment.id, amountMinor: payment.amountMinor, currency: order.currency },
          });
        }
      }
      const ephemeralKeySecret = await this.provider.createEphemeralKey(customerId);
      const site = await this.prisma.site.findUniqueOrThrow({ where: { id: order.siteId }, select: { marketCode: true } });
      return {
        orderId: order.publicId,
        reference: order.reference,
        totalMinor: order.grossMinor,
        currency: order.currency,
        savingMinor: order.savingMinor,
        reservationExpiresAt: order.reservationExpiresAt.toISOString(),
        payment: {
          provider: this.provider.key,
          clientSecret: payment.clientSecret,
          customerId,
          ephemeralKeySecret,
          merchantCountry: site.marketCode ?? '',
        },
      };
    } catch (err) {
      if ((err as { status?: number }).status && (err as { status: number }).status < 500) throw err;
      this.logger.error(JSON.stringify({ msg: 'savers payment could not be created', orderId: order.publicId, error: (err as Error).message }));
      throw paymentUnavailable();
    }
  }

  /** R-ORD-09: one provider customer per consumer, created on first checkout. */
  private async customerFor(consumer: Consumer): Promise<string> {
    if (consumer.providerCustomerId) return consumer.providerCustomerId;
    const fresh = await this.prisma.consumer.findUniqueOrThrow({ where: { id: consumer.id } });
    if (fresh.providerCustomerId) return fresh.providerCustomerId;
    const customerId = await this.provider.createConsumerCustomer({ consumerRef: fresh.consumerRef, idempotencyKey: `savers-consumer:${fresh.id}` });
    await this.prisma.consumer.updateMany({ where: { id: fresh.id, providerCustomerId: null }, data: { providerCustomerId: customerId } });
    return (await this.prisma.consumer.findUniqueOrThrow({ where: { id: fresh.id } })).providerCustomerId ?? customerId;
  }
}

