import { Injectable } from '@nestjs/common';
import { ModuleKey, OutcomePathway, Prisma, SellMoreDeliveryMethod, SellMoreDeliveryReason, SellMoreFormatKey, SellMoreFreightPayer, SellMoreOrder, SellMoreOrderStatus, SellMoreResaleLimit, SellMoreSide, SellMoreThreadKind, Site } from '@prisma/client';
import { OutcomeService } from '../../marketplace-core/outcomes/outcome.service';
import { SaversClock } from '../../savers/savers-clock';
import { StockService } from '../../savers/stock/stock.service';
import { SellMoreLive } from '../common/live';
import { ListingRow, listingTerms } from '../common/locks';
import { batchKey, weightKg } from '../common/packaging';
import { After, Tx } from '../common/sell-more-tx';
import { DEFAULT_TIMEZONE } from '../inventory/lots.service';
import { SellMoreListingLifecycle } from '../listings/listing-lifecycle.service';
import { comparisonGoods, saving } from '../listings/listing-rules';
import { LISTING_SOURCE } from '../listings/listings.service';
import { BusinessInfo, SellMoreParties, party, partyName } from '../market/party.service';
import { sellMoreError } from '../sell-more.errors';
import { commissionOn, storedCommissionRule } from '../settings/fee-terms';
import { SellMoreMarket, SellMoreSettingsService } from '../settings/sell-more-settings.service';
import { autoConfirmAt } from './business-days';
import { acceptedValue, canMove } from './order-machine';

const S = SellMoreOrderStatus;
/** FoodOutcome.sourceType of a delivered order; sourceId = the order's public id. */
export const ORDER_OUTCOME = 'SELL_MORE_ORDER';

export interface NewOrder {
  listing: ListingRow;
  market: SellMoreMarket;
  buyerOrganisationId: number;
  buyerUserId: number;
  buyerSite: Site;
  format: SellMoreFormatKey;
  quantity: number;
  units: number;
  unitPriceMinor: number;
  deliveryMethod: SellMoreDeliveryMethod;
  freightPaidBy: SellMoreFreightPayer;
  resaleLimits: SellMoreResaleLimit[];
  resaleAcceptedAt: Date | null;
  note: string | null;
  holdId: number;
  offerId: number | null;
  /** Null: the order is confirmed at once (an accepted offer) */
  expiresAt: Date | null;
}

export interface Move {
  side: SellMoreSide | null;
  userId: number | null;
  type?: string;
  data?: Prisma.InputJsonObject;
  patch?: Prisma.SellMoreOrderUncheckedUpdateInput;
}

export interface OrderCompletedHandler {
  /** Runs in the transaction that completes the order. */
  onOrderCompleted(tx: Tx, after: After, order: SellMoreOrder): Promise<void>;
}

/**
 * The only code that creates an order or changes its status (R-SM-ORD-14). Callers hold the row locks: listing and order;
 * for `complete` also the stock balance and the lot (`lockStock`).
 */
@Injectable()
export class SellMoreOrderLifecycle {
  private readonly completedHandlers: OrderCompletedHandler[] = [];

  constructor(
    private readonly listings: SellMoreListingLifecycle,
    private readonly settings: SellMoreSettingsService,
    private readonly parties: SellMoreParties,
    private readonly stock: StockService,
    private readonly outcomes: OutcomeService,
    private readonly live: SellMoreLive,
    private readonly clock: SaversClock,
  ) {}

  registerCompletedHandler(handler: OrderCompletedHandler): void {
    this.completedHandlers.push(handler);
  }

  /** Copies everything that was agreed (R-SM-ORD-03) and opens the order's conversation. */
  async create(tx: Tx, after: After, n: NewOrder): Promise<SellMoreOrder> {
    const l = n.listing;
    const now = this.clock.now();
    const goodsMinor = n.quantity * n.unitPriceMinor;
    const rule = await this.settings.commission(l.organisationId, l.marketCode, now, tx);
    const shown = saving(l, l.formats, n.market.settings.savingLimitPercent)?.shown ?? false;
    const [{ ref }] = await tx.$queryRaw<{ ref: string }[]>`SELECT 'SM-' || nextval('sell_more_order_reference_seq')::text AS "ref"`;
    const status = n.expiresAt ? S.REQUESTED : S.CONFIRMED;
    const order = await tx.sellMoreOrder.create({
      data: {
        reference: ref,
        listingId: l.id,
        offerId: n.offerId,
        holdId: n.holdId,
        sellerOrganisationId: l.organisationId,
        sellerSiteId: l.siteId,
        buyerOrganisationId: n.buyerOrganisationId,
        buyerSiteId: n.buyerSite.id,
        buyerUserId: n.buyerUserId,
        snapshotGroupId: l.snapshotGroupId,
        snapshotClusterId: l.snapshotClusterId,
        snapshotTerritoryId: l.snapshotTerritoryId,
        status,
        title: l.title,
        imageUrl: l.imageUrl,
        categoryKey: l.categoryKey,
        productId: l.productId,
        lotId: l.lotId,
        batchNumber: l.batchNumber,
        batchKey: batchKey(l.batchNumber),
        foodDateType: l.foodDateType,
        foodDate: l.foodDate,
        unitsPerCarton: l.unitsPerCarton,
        cartonsPerPallet: l.cartonsPerPallet,
        netWeightKg: l.netWeightKg,
        format: n.format,
        quantity: n.quantity,
        units: n.units,
        unitPriceMinor: n.unitPriceMinor,
        goodsMinor,
        taxRateBps: n.market.taxRateBps,
        taxMinor: Math.round((goodsMinor * n.market.taxRateBps) / 10_000),
        currency: l.currency,
        comparisonGoodsMinor: shown ? comparisonGoods(l, listingTerms(l), n.units) : null,
        commissionRule: rule as unknown as Prisma.InputJsonObject,
        sellerNameHidden: l.hideSellerName,
        sellerDescription: l.hiddenDescription,
        deliveryMethod: n.deliveryMethod,
        freightPaidBy: n.freightPaidBy,
        resaleLimits: n.resaleLimits,
        resaleAcceptedAt: n.resaleAcceptedAt,
        note: n.note,
        sellerTimezone: l.site.timezone ?? n.market.timezone ?? DEFAULT_TIMEZONE,
        buyerTimezone: n.buyerSite.timezone ?? n.market.timezone ?? DEFAULT_TIMEZONE,
        expiresAt: n.expiresAt,
        confirmedAt: status === S.CONFIRMED ? now : null,
        createdAt: now,
      },
    });
    await tx.sellMoreOrderEvent.create({ data: { orderId: order.id, type: 'CREATED', toStatus: status, side: SellMoreSide.BUYER, actorUserId: n.buyerUserId, createdAt: now } });
    await tx.sellMoreThread.create({
      data: { kind: SellMoreThreadKind.ORDER, listingId: l.id, orderId: order.id, sellerOrganisationId: l.organisationId, sellerSiteId: l.siteId, buyerOrganisationId: n.buyerOrganisationId, buyerSiteId: n.buyerSite.id },
    });
    this.changed(after, order);
    return order;
  }

  async move(tx: Tx, after: After, o: SellMoreOrder, to: SellMoreOrderStatus, m: Move): Promise<SellMoreOrder> {
    if (!canMove(o.status, to)) throw sellMoreError('WRONG_STATUS', null, { status: o.status });
    const row = await tx.sellMoreOrder.update({ where: { id: o.id }, data: { ...m.patch, status: to, version: { increment: 1 } } });
    await tx.sellMoreOrderEvent.create({ data: { orderId: o.id, type: m.type ?? to, fromStatus: o.status, toStatus: to, side: m.side, actorUserId: m.userId, createdAt: this.clock.now(), ...(m.data ? { data: m.data } : {}) } });
    this.changed(after, row);
    return row;
  }

  /** A change that doesn't move the status (invoice replaced, returns recorded). */
  async note(tx: Tx, after: After, o: SellMoreOrder, type: string, m: Omit<Move, 'type'>): Promise<SellMoreOrder> {
    const row = await tx.sellMoreOrder.update({ where: { id: o.id }, data: { ...m.patch, version: { increment: 1 } } });
    await tx.sellMoreOrderEvent.create({ data: { orderId: o.id, type, side: m.side, actorUserId: m.userId, createdAt: this.clock.now(), ...(m.data ? { data: m.data } : {}) } });
    this.changed(after, row);
    return row;
  }

  /** Declined, expired or cancelled: closes the order and frees its stock. */
  async close(tx: Tx, after: After, o: SellMoreOrder, to: typeof S.DECLINED | typeof S.EXPIRED | typeof S.CANCELLED, m: Move & { reason: string | null }): Promise<SellMoreOrder> {
    const row = await this.move(tx, after, o, to, { ...m, patch: { ...m.patch, closedAt: this.clock.now(), closeReason: m.reason, closedBySide: m.side } });
    await this.listings.release(tx, after, o.listingId, o.holdId, m.userId);
    return row;
  }

  async delivered(tx: Tx, after: After, o: SellMoreOrder, m: Move): Promise<SellMoreOrder> {
    const now = this.clock.now();
    const { settings } = await this.settings.market(await this.marketCode(tx, o), now, tx);
    return this.move(tx, after, o, S.DELIVERED, { ...m, patch: { ...m.patch, deliveredAt: now, autoConfirmAt: autoConfirmAt(now, o.buyerTimezone, settings.confirmBusinessDays, settings.holidays) } });
  }

  /**
   * The buyer's answer, or the automatic one: settles the stock, the food record and the commission in one go. Accepting
   * nothing is a rejection. The lot, the listing and the order are locked.
   */
  async complete(
    tx: Tx,
    after: After,
    o: SellMoreOrder,
    a: { acceptedUnits: number; reason: SellMoreDeliveryReason | null; details: string | null; userId: number | null; automatic?: boolean },
  ): Promise<SellMoreOrder> {
    const now = this.clock.now();
    const refused = o.units - a.acceptedUnits;
    const side = a.automatic ? null : SellMoreSide.BUYER;
    // A buyer may confirm before the seller marks the delivery (R-SM-ORD-06): the order still passes through DELIVERED.
    const at = o.status === S.DELIVERED ? o : await this.delivered(tx, after, o, { side, userId: a.userId, type: 'DELIVERED_BY_BUYER' });
    const acceptedMinor = acceptedValue(o.goodsMinor, a.acceptedUnits, o.units);
    const row = await this.move(tx, after, at, a.acceptedUnits > 0 ? S.COMPLETED : S.REJECTED, {
      side,
      userId: a.userId,
      data: { acceptedUnits: a.acceptedUnits, notAcceptedUnits: refused, automatic: a.automatic ?? false },
      patch: {
        acceptedUnits: a.acceptedUnits,
        notAcceptedUnits: refused,
        acceptedMinor,
        commissionMinor: commissionOn(storedCommissionRule(o.commissionRule), acceptedMinor),
        deliveryReason: a.reason,
        deliveryDetails: a.details,
        receivedByUserId: a.userId,
        autoConfirmed: a.automatic ?? false,
        completedAt: a.acceptedUnits > 0 ? now : null,
        closedAt: now,
      },
    });

    await this.listings.settle(tx, after, o.listingId, o.holdId, a.acceptedUnits, a.userId);
    await tx.stockLot.update({
      where: { id: o.lotId },
      data: { listedUnits: { decrement: o.units }, soldUnits: { increment: a.acceptedUnits }, pendingReturnUnits: { increment: refused }, version: { increment: 1 } },
    });
    const { publicId } = await tx.sellMoreListing.findUniqueOrThrow({ where: { id: o.listingId }, select: { publicId: true } });
    const source = { type: LISTING_SOURCE, id: publicId };
    if (a.acceptedUnits > 0) await this.stock.consumeFromSource(source, a.acceptedUnits, { actorUserId: a.userId, ref: { type: ORDER_OUTCOME, id: o.publicId } }, tx);
    // Still the seller's stock, but no longer promised to anyone.
    if (refused > 0) await this.stock.releaseFromSource(source, refused, { actorUserId: a.userId }, tx);
    if (a.acceptedUnits > 0) {
      await this.outcomes.record(tx, {
        module: ModuleKey.SELL_MORE,
        pathway: OutcomePathway.SOLD_TO_BUSINESS,
        siteId: o.sellerSiteId,
        organisationId: o.sellerOrganisationId,
        source: { type: ORDER_OUTCOME, id: o.publicId },
        listingId: null,
        units: a.acceptedUnits,
        weightKg: weightKg(a.acceptedUnits, o.netWeightKg),
        valueMinor: acceptedMinor,
        recipientOrganisationId: o.buyerOrganisationId,
        occurredAt: now,
      });
      for (const h of this.completedHandlers) await h.onOrderCompleted(tx, after, row);
    }
    return row;
  }

  /** Names for a notice about this order, as each side may know the other. */
  async names(tx: Tx, o: SellMoreOrder): Promise<{ seller: string; buyer: string }> {
    const info = await this.parties.load([o.sellerOrganisationId, o.buyerOrganisationId], tx);
    return { seller: partyName(sellerPartyOf(o, info.get(o.sellerOrganisationId), null)), buyer: info.get(o.buyerOrganisationId)?.name ?? 'The buyer' };
  }

  private async marketCode(tx: Tx, o: SellMoreOrder): Promise<string> {
    return (await tx.sellMoreListing.findUniqueOrThrow({ where: { id: o.listingId }, select: { marketCode: true } })).marketCode;
  }

  private changed(after: After, o: SellMoreOrder): void {
    after(() => this.live.emit([o.sellerOrganisationId, o.buyerOrganisationId], 'order.changed', { orderId: o.publicId, status: o.status }));
  }
}

/** The seller as this order's buyer may see it: hidden until the order has been confirmed (R-SM-MKT-05). */
export function sellerPartyOf(o: Pick<SellMoreOrder, 'sellerNameHidden' | 'sellerDescription' | 'confirmedAt'>, info: BusinessInfo | undefined, site: { address: string | null; state: string | null } | null) {
  return party(info, site, { hidden: o.sellerNameHidden && o.confirmedAt === null, description: o.sellerDescription });
}
