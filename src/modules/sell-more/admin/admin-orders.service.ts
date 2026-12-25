import { Injectable } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Prisma, SellMoreOrderStatus, SellMoreSide } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SaversClock } from '../../savers/savers-clock';
import { orderedQuantity } from '../common/packaging';
import { SellMorePageDto, likePattern, pageOf, paged } from '../common/paging';
import { SellMoreFeesService } from '../fees/fees.service';
import { SellMoreParties } from '../market/party.service';
import { orderStatusLabel } from '../orders/order-machine';
import { Contact, ORDER_INCLUDE, commissionMinorOf, orderView } from '../orders/order-view';
import { sellMoreError } from '../sell-more.errors';
import { SellMoreSettingsService } from '../settings/sell-more-settings.service';

const S = SellMoreOrderStatus;
export type OrderCheck = 'DISPUTES' | 'STUCK_ORDERS';
const DAY_MS = 86_400_000;
/** Agreed but nothing happened for this long: someone should call them. */
const STUCK_DAYS = 14;

export class AdminOrderListDto extends SellMorePageDto {
  @ApiPropertyOptional({ description: 'Order number, product, batch or business' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ enum: SellMoreOrderStatus }) @IsOptional() @IsEnum(SellMoreOrderStatus) status?: SellMoreOrderStatus;
  @ApiPropertyOptional({ enum: ['DISPUTES', 'STUCK_ORDERS'], description: 'The orders behind a health check' }) @IsOptional() @IsIn(['DISPUTES', 'STUCK_ORDERS']) check?: OrderCheck;
}

const EVENT_TITLE: Record<string, string> = {
  CREATED: 'Order placed',
  REQUESTED: 'Order placed',
  CONFIRMED: 'Seller confirmed',
  INVOICED: 'Invoice uploaded',
  INVOICE: 'Invoice replaced',
  DISPATCHED: 'Dispatched',
  DELIVERED: 'Delivered or collected',
  COMPLETED: 'Delivery confirmed',
  REJECTED: 'Delivery rejected',
  RETURNS: 'Returned stock recorded',
  DECLINED: 'Seller declined',
  EXPIRED: 'No answer in time',
  CANCELLED: 'Cancelled',
};

/** D11 "Orders": every order with both names, its history, the delivery report and what Saveful charged. Read only. */
@Injectable()
export class SellMoreAdminOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly parties: SellMoreParties,
    private readonly settings: SellMoreSettingsService,
    private readonly fees: SellMoreFeesService,
    private readonly clock: SaversClock,
  ) {}

  private checkWhere(check: OrderCheck): Prisma.SellMoreOrderWhereInput {
    // Refused goods that nobody has cleared up yet.
    if (check === 'DISPUTES') return { status: { in: [S.REJECTED, S.COMPLETED] }, notAcceptedUnits: { gt: 0 }, returnsRecordedAt: null };
    const now = this.clock.now();
    const before = new Date(now.getTime() - STUCK_DAYS * DAY_MS);
    // An hour of slack for the timer that expires and confirms orders.
    const late = new Date(now.getTime() - 3_600_000);
    return {
      OR: [
        { status: S.REQUESTED, expiresAt: { lt: late } },
        { status: { in: [S.CONFIRMED, S.INVOICED] }, confirmedAt: { lt: before }, OR: [{ agreedFor: null }, { agreedFor: { lt: before } }] },
        { status: S.DISPATCHED, dispatchedAt: { lt: before } },
        { status: S.DELIVERED, OR: [{ autoConfirmAt: { lt: late }, autoConfirmStoppedAt: null }, { autoConfirmStoppedAt: { not: null }, deliveredAt: { lt: before } }] },
      ],
    };
  }

  countCheck(check: OrderCheck): Promise<number> {
    return this.prisma.sellMoreOrder.count({ where: this.checkWhere(check) });
  }

  async list(q: AdminOrderListDto) {
    const p = pageOf(q);
    const text = q.q?.trim();
    const like = text ? { contains: likePattern(text).slice(1, -1), mode: 'insensitive' as const } : null;
    const where: Prisma.SellMoreOrderWhereInput = {
      AND: [
        q.status ? { status: q.status } : {},
        q.check ? this.checkWhere(q.check) : {},
        like ? { OR: [{ reference: like }, { title: like }, { batchNumber: like }, { sellerOrganisation: { name: like } }, { buyerOrganisation: { name: like } }] } : {},
      ],
    };
    const [total, rows] = await Promise.all([
      this.prisma.sellMoreOrder.count({ where }),
      this.prisma.sellMoreOrder.findMany({ where, include: { sellerOrganisation: { select: { name: true } }, buyerOrganisation: { select: { name: true } } }, orderBy: { id: 'desc' }, skip: p.skip, take: p.take }),
    ]);
    return paged(
      rows.map((o) => ({
        id: o.publicId,
        reference: o.reference,
        title: o.title,
        batchNumber: o.batchNumber,
        sellerOrganisationId: o.sellerOrganisationId,
        sellerName: o.sellerOrganisation.name,
        buyerOrganisationId: o.buyerOrganisationId,
        buyerName: o.buyerOrganisation.name,
        quantity: orderedQuantity(o.format, o.quantity, o.units, o),
        goodsMinor: o.status === S.COMPLETED ? (o.acceptedMinor ?? 0) : o.goodsMinor,
        commissionMinor: commissionMinorOf(o),
        currency: o.currency,
        status: o.status,
        statusLabel: orderStatusLabel(o.status, o.status === S.COMPLETED && (o.notAcceptedUnits ?? 0) > 0),
        createdAt: o.createdAt.toISOString(),
        completedAt: o.completedAt?.toISOString() ?? null,
      })),
      total,
      p,
    );
  }

  async get(publicId: string) {
    const o = await this.prisma.sellMoreOrder.findUnique({ where: { publicId }, include: ORDER_INCLUDE });
    if (!o) throw sellMoreError('NOT_FOUND');
    const now = this.clock.now();
    const names = await this.parties.load([o.sellerOrganisationId, o.buyerOrganisationId]);
    const market = await this.settings.market(o.listing.marketCode, now);
    const view = orderView(o, {
      side: SellMoreSide.SELLER,
      mayAct: false,
      mayRecall: false,
      other: names.get(o.buyerOrganisationId),
      contact: await this.contact(o.buyerOrganisationId),
      now,
      confirmBusinessDays: market.settings.confirmBusinessDays,
      invoicedMonthly: await this.settings.invoicedMonthly(o.sellerOrganisationId, now),
    });
    return {
      ...view,
      sellerOrganisationId: o.sellerOrganisationId,
      sellerName: names.get(o.sellerOrganisationId)?.name ?? '',
      sellerContact: await this.contact(o.sellerOrganisationId),
      buyerOrganisationId: o.buyerOrganisationId,
      buyerName: names.get(o.buyerOrganisationId)?.name ?? '',
      buyerContact: await this.contact(o.buyerOrganisationId),
      timeline: await this.timeline(o.id),
      charges: await this.fees.adminForOrder(o.id),
    };
  }

  private async contact(organisationId: number): Promise<Contact | null> {
    const p = await this.prisma.sellMoreProfile.findUnique({ where: { organisationId }, select: { contactName: true, contactPhone: true, contactEmail: true } });
    return p ? { name: p.contactName, phone: p.contactPhone, email: p.contactEmail } : null;
  }

  private async timeline(orderId: number) {
    const events = await this.prisma.sellMoreOrderEvent.findMany({ where: { orderId }, orderBy: { id: 'asc' } });
    const ids = [...new Set(events.flatMap((e) => (e.actorUserId ? [e.actorUserId] : [])))];
    const users = new Map((await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim()]));
    return events.map((e) => {
      const data = (e.data ?? {}) as Record<string, unknown>;
      const side = e.side === SellMoreSide.SELLER ? 'Seller' : e.side === SellMoreSide.BUYER ? 'Buyer' : null;
      const person = e.actorUserId ? users.get(e.actorUserId) : null;
      return {
        at: e.createdAt.toISOString(),
        type: e.type,
        title: EVENT_TITLE[e.type] ?? EVENT_TITLE[e.toStatus ?? ''] ?? e.type,
        actor: side ? [person, side].filter(Boolean).join(' · ') : (person ?? 'Automatic'),
        detail: typeof data.reason === 'string' ? data.reason : null,
      };
    });
  }
}
