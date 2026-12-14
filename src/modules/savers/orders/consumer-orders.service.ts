import { Injectable, NotFoundException } from '@nestjs/common';
import {
  CollectionAuthorisation,
  CollectionAuthorisationStatus,
  CollectionHolderType,
  CollectionInviteKind,
  Consumer,
  FoodType,
  FulfilmentType,
  GiftState,
  OrderIssueState,
  OrderRefundState,
  Prisma,
  ProductKind,
  ReceiptAckState,
  SaversOrderStatus,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { foodRecipientId, inRedemptionWindow } from '../collections/redemption.service';
import { SaversClock } from '../savers-clock';
import { CollectionCodeCrypto } from './collection-code.crypto';
import { ConsumerOrderRole, ConsumerStatusLabel, consumerStatusLabel } from './consumer-status-label';
import { cancelCutoffAt } from './order-cancellation.service';

export type OrderScope = 'ACTIVE' | 'PAST' | 'GIFTS';

const HOLDER_TYPES: CollectionHolderType[] = [CollectionHolderType.NOMINEE, CollectionHolderType.GIFT_RECIPIENT];
/** Never shown in My Orders: nothing was bought. */
const UNPAID: SaversOrderStatus[] = [SaversOrderStatus.PENDING_PAYMENT, SaversOrderStatus.PAYMENT_FAILED];

const INCLUDE = {
  lines: { orderBy: { id: 'asc' } },
  authorisations: true,
  site: { select: { name: true, organisationName: true, address: true, latitude: true, longitude: true, timezone: true, marketCode: true } },
  organisation: { select: { name: true, brandName: true } },
  invites: { where: { kind: CollectionInviteKind.GIFT }, orderBy: { id: 'desc' }, take: 1, select: { recipientName: true, message: true } },
} satisfies Prisma.SaversOrderInclude;
type LoadedOrder = Prisma.SaversOrderGetPayload<{ include: typeof INCLUDE }>;

/** CONTRACT §C C.7 list row. Money is left out entirely for a gift recipient (R-GFT-03). */
export interface ConsumerOrderRow {
  orderId: string;
  reference: string;
  status: SaversOrderStatus;
  consumerStatusLabel: ConsumerStatusLabel;
  role: ConsumerOrderRole;
  fulfilmentType: FulfilmentType;
  siteName: string;
  siteTimezone: string;
  collectionStart: string;
  collectionEnd: string;
  lines: { name: string; quantity: number }[];
  totalMinor?: number;
  currency?: string;
  gift: { state: GiftState; recipientName: string | null } | null;
  receiptAckState: ReceiptAckState;
}

/** CONTRACT §C order detail (C.7). */
export interface ConsumerOrderDetail {
  orderId: string;
  reference: string;
  status: SaversOrderStatus;
  consumerStatusLabel: ConsumerStatusLabel;
  fulfilmentType: FulfilmentType;
  role: ConsumerOrderRole;
  site: { name: string; address: string | null; lat: number | null; lng: number | null; siteTimezone: string };
  lines: {
    lineId: string;
    name: string;
    quantity: number;
    kind: ProductKind;
    foodType: FoodType;
    categoryKey: string;
    unitPriceMinor?: number;
    rating: number | null;
  }[];
  totalMinor?: number;
  currency?: string;
  savingMinor?: number;
  collectionStart: string;
  collectionEnd: string;
  canSwipeNow: boolean;
  canCancel: boolean;
  cancelCutoffAt: string | null;
  code: string | null;
  gift: { state: GiftState; recipientName: string | null; message: string | null } | null;
  refund: { state: OrderRefundState; refundedMinor: number } | null;
  issue: { state: OrderIssueState };
  receiptAckState: ReceiptAckState;
  rating: { allowed: boolean };
  receiptUrl: string | null;
}

export interface Paged<T> {
  rows: T[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

/** Orders a consumer may see: bought, or held as nominee / gift recipient without the access being revoked. */
function visibleTo(consumerId: number): Prisma.SaversOrderWhereInput {
  return {
    status: { notIn: UNPAID },
    OR: [
      { purchaserId: consumerId },
      { authorisations: { some: { consumerId, holderType: { in: HOLDER_TYPES }, status: { not: CollectionAuthorisationStatus.REVOKED } } } },
    ],
  };
}

const ACTIVE_WHERE: Prisma.SaversOrderWhereInput = {
  status: { in: [SaversOrderStatus.PAID, SaversOrderStatus.AWAITING_COLLECTION] },
  refundState: { not: OrderRefundState.FULL },
};

function scopeWhere(scope: OrderScope, consumerId: number): Prisma.SaversOrderWhereInput {
  if (scope === 'ACTIVE') return ACTIVE_WHERE;
  if (scope === 'PAST') return { NOT: ACTIVE_WHERE };
  // GIFTS: sent (any order that is or was a gift) and received.
  return {
    OR: [
      { purchaserId: consumerId, OR: [{ fulfilmentType: FulfilmentType.GIFT }, { giftState: { not: null } }] },
      {
        authorisations: {
          some: { consumerId, holderType: CollectionHolderType.GIFT_RECIPIENT, status: { not: CollectionAuthorisationStatus.REVOKED } },
        },
      },
    ],
  };
}

const ORDER_BY: Record<OrderScope, Prisma.SaversOrderOrderByWithRelationInput[]> = {
  ACTIVE: [{ collectionStart: 'asc' }, { id: 'asc' }],
  PAST: [{ collectionStart: 'desc' }, { id: 'desc' }],
  GIFTS: [{ createdAt: 'desc' }, { id: 'desc' }],
};

function roleOf(order: { purchaserId: number }, auths: CollectionAuthorisation[], consumerId: number): ConsumerOrderRole | null {
  if (order.purchaserId === consumerId) return 'PURCHASER';
  const mine = auths.filter((a) => a.consumerId === consumerId && a.status !== CollectionAuthorisationStatus.REVOKED);
  if (mine.some((a) => a.holderType === CollectionHolderType.GIFT_RECIPIENT)) return 'GIFT_RECIPIENT';
  if (mine.some((a) => a.holderType === CollectionHolderType.NOMINEE)) return 'NOMINEE';
  return null;
}

/**
 * My Orders (C12) and order detail for sv1 (CONTRACT §C C.7, S10b). Role-aware: a gift recipient never gets a price
 * or money field (R-GFT-03); savings and cancel are the purchaser's; the collection code only for a caller with an
 * ACTIVE authorisation while the order awaits collection; rating only for the food recipient of a collected order.
 */
@Injectable()
export class ConsumerOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly codes: CollectionCodeCrypto,
  ) {}

  async list(consumer: Consumer, scope: OrderScope, page: number, pageSize: number): Promise<Paged<ConsumerOrderRow>> {
    const where: Prisma.SaversOrderWhereInput = { AND: [visibleTo(consumer.id), scopeWhere(scope, consumer.id)] };
    const total = await this.prisma.saversOrder.count({ where });
    const orders = await this.prisma.saversOrder.findMany({ where, include: INCLUDE, orderBy: ORDER_BY[scope], skip: (page - 1) * pageSize, take: pageSize });
    const zones = await this.marketZones(orders);
    const now = this.clock.now();
    const rows = orders.map((o) => {
      const role = roleOf(o, o.authorisations, consumer.id) as ConsumerOrderRole;
      const recipient = role === 'GIFT_RECIPIENT';
      return {
        orderId: o.publicId,
        reference: o.reference,
        status: o.status,
        consumerStatusLabel: consumerStatusLabel(o, role, now),
        role,
        fulfilmentType: o.fulfilmentType,
        siteName: this.siteName(o),
        siteTimezone: this.zone(o, zones),
        collectionStart: o.collectionStart.toISOString(),
        collectionEnd: o.collectionEnd.toISOString(),
        lines: o.lines.map((l) => ({ name: l.name, quantity: l.quantity })),
        ...(recipient ? {} : { totalMinor: o.grossMinor, currency: o.currency }),
        gift: this.showsGift(o, role) ? { state: o.giftState ?? GiftState.UNCLAIMED, recipientName: o.invites[0]?.recipientName ?? null } : null,
        receiptAckState: o.receiptAckState,
      };
    });
    return { rows, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
  }

  async detail(consumer: Consumer, publicId: string): Promise<ConsumerOrderDetail> {
    const o = await this.prisma.saversOrder.findFirst({ where: { publicId, ...visibleTo(consumer.id) }, include: { ...INCLUDE, code: true } });
    if (!o) throw new NotFoundException('Order not found');
    const role = roleOf(o, o.authorisations, consumer.id) as ConsumerOrderRole;
    const purchaser = role === 'PURCHASER';
    const recipient = role === 'GIFT_RECIPIENT';
    const now = this.clock.now();
    const zones = await this.marketZones([o]);
    const ratings = await this.prisma.itemRating.findMany({
      where: { consumerId: consumer.id, orderLineId: { in: o.lines.map((l) => l.id) } },
      select: { orderLineId: true, score: true },
    });
    const score = new Map(ratings.map((r) => [r.orderLineId, r.score]));

    const open = o.status === SaversOrderStatus.AWAITING_COLLECTION && o.refundState !== OrderRefundState.FULL;
    const active = o.authorisations.some((a) => a.consumerId === consumer.id && a.status === CollectionAuthorisationStatus.ACTIVE);
    const cutoff = cancelCutoffAt(o);
    const code = open && active && o.code?.status === 'ACTIVE' ? this.codes.decrypt(o.code.codeCipher) : null;

    return {
      orderId: o.publicId,
      reference: o.reference,
      status: o.status,
      consumerStatusLabel: consumerStatusLabel(o, role, now),
      fulfilmentType: o.fulfilmentType,
      role,
      site: {
        name: this.siteName(o),
        address: o.site.address ?? null,
        lat: o.site.latitude ?? null,
        lng: o.site.longitude ?? null,
        siteTimezone: this.zone(o, zones),
      },
      lines: o.lines.map((l) => ({
        lineId: l.publicId,
        name: l.name,
        quantity: l.quantity,
        kind: l.kind,
        foodType: l.foodType,
        categoryKey: l.categoryKey,
        ...(recipient ? {} : { unitPriceMinor: l.unitPriceMinor }),
        rating: score.get(l.id) ?? null,
      })),
      ...(recipient ? {} : { totalMinor: o.grossMinor, currency: o.currency }),
      ...(purchaser ? { savingMinor: o.savingMinor } : {}),
      collectionStart: o.collectionStart.toISOString(),
      collectionEnd: o.collectionEnd.toISOString(),
      canSwipeNow: open && active && inRedemptionWindow(o, now),
      canCancel: purchaser && open && now <= cutoff,
      cancelCutoffAt: purchaser ? cutoff.toISOString() : null,
      code,
      gift: this.showsGift(o, role)
        ? { state: o.giftState ?? GiftState.UNCLAIMED, recipientName: o.invites[0]?.recipientName ?? null, message: o.invites[0]?.message ?? null }
        : null,
      refund: recipient ? null : { state: o.refundState, refundedMinor: o.refundedMinor },
      issue: { state: o.issueState },
      receiptAckState: o.receiptAckState,
      rating: { allowed: o.status === SaversOrderStatus.COLLECTED && foodRecipientId(o, o.authorisations) === consumer.id },
      receiptUrl: null,
    };
  }

  /** The order is or was a gift; a nominee never sees the purchaser's gift note. */
  private showsGift(o: LoadedOrder, role: ConsumerOrderRole): boolean {
    return role !== 'NOMINEE' && (o.fulfilmentType === FulfilmentType.GIFT || o.giftState !== null);
  }

  /** Same names as discovery (S6): site name, else its organisation name; brand, else legal name. */
  private siteName(o: LoadedOrder): string {
    return o.site.name ?? o.site.organisationName ?? o.organisation.brandName ?? o.organisation.name;
  }

  private zone(o: LoadedOrder, zones: Map<string, string>): string {
    return o.site.timezone ?? (o.site.marketCode ? zones.get(o.site.marketCode) : undefined) ?? 'UTC';
  }

  /** Market default zones for sites without their own (one query per page). */
  private async marketZones(orders: LoadedOrder[]): Promise<Map<string, string>> {
    const codes = [...new Set(orders.filter((o) => !o.site.timezone && o.site.marketCode).map((o) => o.site.marketCode as string))];
    if (!codes.length) return new Map();
    const markets = await this.prisma.market.findMany({ where: { code: { in: codes } }, select: { code: true, timezoneDefault: true } });
    return new Map(markets.map((m) => [m.code, m.timezoneDefault]));
  }
}
