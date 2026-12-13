import { createHash, randomBytes } from 'crypto';
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CollectionAuthorisationStatus,
  CollectionHolderType,
  CollectionInvite,
  CollectionInviteKind,
  CollectionInviteStatus,
  Consumer,
  FoodDateType,
  FoodType,
  FulfilmentType,
  GiftState,
  OrderActorType,
  OrderRefundState,
  Prisma,
  ProductKind,
  SaversOrder,
  SaversOrderStatus,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { OutboxService } from '../../outbox/outbox.service';
import { redemptionDeadline, redemptionStateError } from '../collections/redemption.service';
import { lockOrder } from '../refunds/refund.service';
import { inviteAlreadyClaimed, inviteExpired, inviteInvalid } from '../savers.errors';
import { SaversClock } from '../savers-clock';
import { GIFT_REMINDER_BEFORE_MS, GIFT_SWEEP_BATCH, ORDER_EVENT } from './orders.constants';

type Tx = Prisma.TransactionClient;

/** Default share-link base (R-GFT-01); saveful-india-web W3 serves `/savers/{collect|gift}/{token}` there. */
export const DEFAULT_INVITE_URL_BASE = 'https://admin.saveful.app/savers';
export const INVITE_RECIPIENT_NAME_MAX = 80;
/** R-GFT-02 */
export const INVITE_MESSAGE_MAX = 150;

export interface CreateInviteInput {
  kind: CollectionInviteKind;
  recipientName?: string | null;
  message?: string | null;
}

/** CONTRACT §C C.6 create (201). */
export interface InviteCreated {
  inviteId: string;
  kind: CollectionInviteKind;
  url: string;
  expiresAt: string;
}

/** CONTRACT §C C.6 revoke / decline. */
export interface InviteStatusView {
  inviteId: string;
  status: CollectionInviteStatus;
}

/** CONTRACT §C C.6 accept. */
export interface InviteAccepted {
  orderId: string;
  role: 'NOMINEE' | 'GIFT_RECIPIENT';
}

/** CONTRACT §C C.6 resolve (C09). Never any price or money field (R-GFT-03). */
export interface InviteResolved {
  inviteId: string;
  kind: CollectionInviteKind;
  status: CollectionInviteStatus;
  senderName: string | null;
  recipientName: string | null;
  message: string | null;
  orderReference: string;
  collectionStart: string;
  collectionEnd: string;
  siteTimezone: string;
  expiresAt: string;
  site: { name: string; businessName: string; address: string | null; lat: number | null; lng: number | null; collectionInstructions: string | null };
  lines: {
    name: string;
    quantity: number;
    kind: ProductKind;
    foodType: FoodType;
    categoryKey: string;
    allergens: string[];
    mayContainAllergens: boolean;
    dietary: string[];
    foodDateType: FoodDateType;
    foodDate: string | null;
  }[];
}

/** Invites that still give (READY) or gave (ACCEPTED) someone access; at most one per order. */
const LIVE: readonly CollectionInviteStatus[] = [CollectionInviteStatus.READY, CollectionInviteStatus.ACCEPTED];
const CANCELLED: readonly SaversOrderStatus[] = [
  SaversOrderStatus.CANCELLED_BY_CONSUMER,
  SaversOrderStatus.CANCELLED_BY_BUSINESS,
  SaversOrderStatus.CANCELLED_BY_ADMIN,
];

/** SHA-256 hex of the share token; the only form stored (R-GFT-01). 32 random bytes need no pepper. */
export function hashInviteToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function newInviteToken(): string {
  return randomBytes(32).toString('base64url');
}

/** `collectionEnd` + the order's no-show grace (snapshot). */
export function inviteExpiresAt(order: Pick<SaversOrder, 'collectionEnd' | 'noShowGraceMinutes'>): Date {
  return new Date(order.collectionEnd.getTime() + order.noShowGraceMinutes * 60_000);
}

const holderTypeFor = (kind: CollectionInviteKind): CollectionHolderType =>
  kind === CollectionInviteKind.GIFT ? CollectionHolderType.GIFT_RECIPIENT : CollectionHolderType.NOMINEE;

/** Can still be collected: awaiting collection and not fully refunded. */
const collectable = (order: SaversOrder): boolean =>
  order.status === SaversOrderStatus.AWAITING_COLLECTION && order.refundState !== OrderRefundState.FULL;

/**
 * Nominated collectors and gifts (SPEC §8.6 R-GFT-01..08, S10a). The purchaser creates a share link; whoever opens it
 * in the app (signed in) may accept it, which gives them a collection authorisation. A new invite revokes the previous
 * one and switches the order's `fulfilmentType` (R-GFT-08); revoking with no replacement makes it self-collect again.
 * Gifts: once accepted only the recipient may collect (the purchaser's authorisation is revoked) and the recipient is
 * the food recipient (R-GFT-07). Every change runs under the order lock; `savers.gift.updated` goes out on accept,
 * decline and expiry; the 1-minute sweep expires invites and sends the unclaimed reminder (R-GFT-06).
 */
@Injectable()
export class InviteService {
  private readonly logger = new Logger(InviteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly outbox: OutboxService,
    private readonly config: ConfigService,
  ) {}

  /** C08B/C08C: purchaser only (others 404). Replaces any live invite (R-GFT-01, R-GFT-08). */
  async create(consumer: Consumer, orderPublicId: string, input: CreateInviteInput): Promise<InviteCreated> {
    const recipientName = input.recipientName?.trim() || null;
    const message = input.message?.trim() || null;
    if (input.kind === CollectionInviteKind.GIFT && !recipientName) throw new BadRequestException('recipientName is required for a gift.');

    const order = await this.prisma.saversOrder.findUnique({ where: { publicId: orderPublicId } });
    if (!order || order.purchaserId !== consumer.id) throw new NotFoundException('Order not found');
    const token = newInviteToken();
    const now = this.clock.now();

    const invite = await this.prisma.$transaction(async (tx) => {
      const locked = await lockOrder(tx, order.id);
      if (!locked) throw new NotFoundException('Order not found');
      this.assertCanChangeCollector(locked, now);
      const replaced = await this.endLiveInvites(tx, locked, now);
      await this.ensurePurchaserAuthorisation(tx, locked);
      const created = await tx.collectionInvite.create({
        data: {
          orderId: locked.id,
          kind: input.kind,
          tokenHash: hashInviteToken(token),
          recipientName,
          message,
          expiresAt: inviteExpiresAt(locked),
        },
      });
      const gift = input.kind === CollectionInviteKind.GIFT;
      await tx.saversOrder.update({
        where: { id: locked.id },
        data: {
          fulfilmentType: gift ? FulfilmentType.GIFT : FulfilmentType.NOMINATED_COLLECTOR,
          // A gift switched to a nominee is REASSIGNED; a nominee order that never was a gift keeps null.
          giftState: gift ? GiftState.UNCLAIMED : locked.giftState === null ? null : GiftState.REASSIGNED,
        },
      });
      await this.event(tx, locked.id, ORDER_EVENT.INVITE_CREATED, consumer.consumerRef, {
        inviteId: created.publicId,
        kind: input.kind,
        replacedInviteIds: replaced,
        fromFulfilmentType: locked.fulfilmentType,
      });
      return created;
    });

    this.logger.log(JSON.stringify({ msg: 'savers invite created', orderId: order.publicId, inviteId: invite.publicId, kind: invite.kind }));
    return { inviteId: invite.publicId, kind: invite.kind, url: this.shareUrl(invite.kind, token), expiresAt: invite.expiresAt.toISOString() };
  }

  /**
   * Purchaser only (others 404). Revokes the holder's access; with no replacement the order is self-collect again (a
   * gift becomes CANCELLED). Also "Collect it myself" after a decline (the order's latest invite). A repeat, or an
   * invite already ended, returns its current status.
   */
  async revoke(consumer: Consumer, invitePublicId: string): Promise<InviteStatusView> {
    const found = await this.prisma.collectionInvite.findUnique({ where: { publicId: invitePublicId }, include: { order: true } });
    if (!found || found.order.purchaserId !== consumer.id) throw new NotFoundException('Invite not found');
    const now = this.clock.now();

    const status = await this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, found.orderId);
      const invite = await tx.collectionInvite.findUniqueOrThrow({ where: { id: found.id } });
      if (!order) throw new NotFoundException('Invite not found');
      const latest = await tx.collectionInvite.findFirst({ where: { orderId: order.id }, orderBy: { id: 'desc' }, select: { id: true } });
      const declinedLatest = invite.status === CollectionInviteStatus.DECLINED && latest?.id === invite.id;
      if (!LIVE.includes(invite.status) && !declinedLatest) return invite.status;
      if (!collectable(order)) throw redemptionStateError(order);

      await tx.collectionInvite.update({ where: { id: invite.id }, data: { status: CollectionInviteStatus.REVOKED, revokedAt: now } });
      await this.revokeHolders(tx, order.id, now);
      await this.ensurePurchaserAuthorisation(tx, order);
      await tx.saversOrder.update({
        where: { id: order.id },
        data: {
          fulfilmentType: FulfilmentType.SELF_COLLECT,
          giftState: invite.kind === CollectionInviteKind.GIFT ? GiftState.CANCELLED : order.giftState,
        },
      });
      await this.event(tx, order.id, ORDER_EVENT.INVITE_REVOKED, consumer.consumerRef, { inviteId: invite.publicId, kind: invite.kind, from: invite.status });
      return CollectionInviteStatus.REVOKED;
    });
    return { inviteId: found.publicId, status };
  }

  /** C09 landing. Signed-in consumers only; never a price (R-GFT-03). */
  async resolve(consumer: Consumer, token: string): Promise<InviteResolved> {
    const invite = await this.prisma.collectionInvite.findUnique({
      where: { tokenHash: hashInviteToken(token) },
      include: {
        order: {
          include: {
            purchaser: { select: { displayName: true } },
            organisation: { select: { name: true, brandName: true } },
            site: {
              select: { name: true, organisationName: true, address: true, latitude: true, longitude: true, timezone: true, marketCode: true, collectionInstructions: true },
            },
            lines: { orderBy: { id: 'asc' }, include: { listing: { select: { allergens: true, mayContainAllergens: true, dietary: true } } } },
          },
        },
      },
    });
    if (!invite) throw inviteInvalid();
    const mine = invite.status === CollectionInviteStatus.ACCEPTED && invite.acceptedByConsumerId === consumer.id;
    if (!mine) this.assertOpen(invite, invite.order, consumer, this.clock.now());

    const { order } = invite;
    // Same names and zone as discovery (S6): site name, else its organisation name; brand, else legal name.
    const businessName = order.organisation.brandName ?? order.organisation.name;
    const market = order.site.timezone || !order.site.marketCode
      ? null
      : await this.prisma.market.findUnique({ where: { code: order.site.marketCode }, select: { timezoneDefault: true } });
    return {
      inviteId: invite.publicId,
      kind: invite.kind,
      status: invite.status,
      senderName: order.purchaser.displayName,
      recipientName: invite.recipientName,
      message: invite.message,
      orderReference: order.reference,
      collectionStart: order.collectionStart.toISOString(),
      collectionEnd: order.collectionEnd.toISOString(),
      siteTimezone: order.site.timezone ?? market?.timezoneDefault ?? 'UTC',
      expiresAt: invite.expiresAt.toISOString(),
      site: {
        name: order.site.name ?? order.site.organisationName ?? businessName,
        businessName,
        address: order.site.address ?? null,
        lat: order.site.latitude ?? null,
        lng: order.site.longitude ?? null,
        collectionInstructions: order.site.collectionInstructions ?? null,
      },
      lines: order.lines.map((l) => ({
        name: l.name,
        quantity: l.quantity,
        kind: l.kind,
        foodType: l.foodType,
        categoryKey: l.categoryKey,
        allergens: l.listing.allergens,
        mayContainAllergens: l.listing.mayContainAllergens,
        dietary: l.listing.dietary,
        foodDateType: l.foodDateType,
        foodDate: l.foodDate ? l.foodDate.toISOString().slice(0, 10) : null,
      })),
    };
  }

  /** C09.1 claim (once). The same consumer again → the same 200. */
  async accept(consumer: Consumer, token: string): Promise<InviteAccepted> {
    const found = await this.prisma.collectionInvite.findUnique({ where: { tokenHash: hashInviteToken(token) }, select: { id: true, orderId: true } });
    if (!found) throw inviteInvalid();
    const now = this.clock.now();

    return this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, found.orderId);
      if (!order) throw inviteInvalid();
      const invite = await tx.collectionInvite.findUniqueOrThrow({ where: { id: found.id } });
      const role = holderTypeFor(invite.kind) as InviteAccepted['role'];
      if (invite.status === CollectionInviteStatus.ACCEPTED && invite.acceptedByConsumerId === consumer.id) return { orderId: order.publicId, role };
      this.assertOpen(invite, order, consumer, now);

      await tx.collectionInvite.update({
        where: { id: invite.id },
        data: { status: CollectionInviteStatus.ACCEPTED, acceptedByConsumerId: consumer.id, acceptedAt: now },
      });
      await tx.collectionAuthorisation.create({ data: { orderId: order.id, holderType: holderTypeFor(invite.kind), consumerId: consumer.id } });
      if (invite.kind === CollectionInviteKind.GIFT) {
        // Only the recipient may collect an accepted gift.
        await tx.collectionAuthorisation.updateMany({
          where: { orderId: order.id, holderType: CollectionHolderType.PURCHASER, status: CollectionAuthorisationStatus.ACTIVE },
          data: { status: CollectionAuthorisationStatus.REVOKED, revokedAt: now },
        });
        await tx.saversOrder.update({ where: { id: order.id }, data: { giftState: GiftState.ACCEPTED } });
        await this.giftUpdated(tx, order, GiftState.ACCEPTED, consumer.consumerRef, now);
      }
      await this.event(tx, order.id, ORDER_EVENT.INVITE_ACCEPTED, consumer.consumerRef, { inviteId: invite.publicId, kind: invite.kind });
      this.logger.log(JSON.stringify({ msg: 'savers invite accepted', orderId: order.publicId, inviteId: invite.publicId, kind: invite.kind }));
      return { orderId: order.publicId, role };
    });
  }

  /** C09.2 "No thanks", before acceptance only. A repeat returns the same 200. */
  async decline(consumer: Consumer, token: string): Promise<InviteStatusView> {
    const found = await this.prisma.collectionInvite.findUnique({ where: { tokenHash: hashInviteToken(token) }, select: { id: true, orderId: true } });
    if (!found) throw inviteInvalid();
    const now = this.clock.now();

    return this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, found.orderId);
      if (!order) throw inviteInvalid();
      const invite = await tx.collectionInvite.findUniqueOrThrow({ where: { id: found.id } });
      if (invite.status === CollectionInviteStatus.DECLINED) {
        if (order.purchaserId === consumer.id) throw inviteInvalid();
        return { inviteId: invite.publicId, status: invite.status };
      }
      this.assertOpen(invite, order, consumer, now);

      await tx.collectionInvite.update({ where: { id: invite.id }, data: { status: CollectionInviteStatus.DECLINED, declinedAt: now } });
      if (invite.kind === CollectionInviteKind.GIFT) {
        await tx.saversOrder.update({ where: { id: order.id }, data: { giftState: GiftState.DECLINED } });
        await this.giftUpdated(tx, order, GiftState.DECLINED, consumer.consumerRef, now);
      }
      await this.event(tx, order.id, ORDER_EVENT.INVITE_DECLINED, consumer.consumerRef, { inviteId: invite.publicId, kind: invite.kind });
      return { inviteId: invite.publicId, status: CollectionInviteStatus.DECLINED };
    });
  }

  /**
   * Account deletion (R-SEC-02, S10b): revokes the links on the consumer's own orders that nobody has accepted yet (as
   * {@link revoke}; an order no longer collectable is skipped), then clears the names and messages they typed on all
   * their invites. Accepted gifts and nominees keep their access, so an order past its cancel cut-off can still be
   * collected; orders before the cut-off are cancelled by the caller anyway.
   */
  async revokeAllForPurchaser(consumer: Consumer): Promise<void> {
    const open = await this.prisma.collectionInvite.findMany({
      where: { order: { purchaserId: consumer.id }, status: CollectionInviteStatus.READY },
      select: { publicId: true },
    });
    for (const { publicId } of open) {
      try {
        await this.revoke(consumer, publicId);
      } catch (err) {
        // Collected, no-show or cancelled meanwhile: nothing left to revoke.
        this.logger.warn(`Anonymise: invite ${publicId} not revoked: ${(err as Error).message}`);
      }
    }
    await this.prisma.collectionInvite.updateMany({ where: { order: { purchaserId: consumer.id } }, data: { recipientName: null, message: null } });
  }

  /**
   * Account deletion (R-SEC-02, S10b): ends the consumer's active nominee / gift-recipient access on other people's
   * orders. A gift they accepted goes back to its purchaser (self-collect, `giftState` CANCELLED). No event.
   */
  async dropHeldAccess(consumer: Consumer): Promise<void> {
    const held = await this.prisma.collectionAuthorisation.findMany({
      where: { consumerId: consumer.id, holderType: { in: [CollectionHolderType.NOMINEE, CollectionHolderType.GIFT_RECIPIENT] }, status: CollectionAuthorisationStatus.ACTIVE },
      select: { orderId: true },
      distinct: ['orderId'],
    });
    const now = this.clock.now();
    for (const { orderId } of held) {
      await this.prisma.$transaction(async (tx) => {
        const order = await lockOrder(tx, orderId);
        if (!order || order.purchaserId === consumer.id) return;
        const auths = await tx.collectionAuthorisation.findMany({
          where: { orderId, consumerId: consumer.id, holderType: { in: [CollectionHolderType.NOMINEE, CollectionHolderType.GIFT_RECIPIENT] }, status: CollectionAuthorisationStatus.ACTIVE },
        });
        if (!auths.length) return;
        await tx.collectionAuthorisation.updateMany({
          where: { id: { in: auths.map((a) => a.id) } },
          data: { status: CollectionAuthorisationStatus.REVOKED, revokedAt: now },
        });
        const invite = await tx.collectionInvite.findFirst({ where: { orderId, acceptedByConsumerId: consumer.id, status: CollectionInviteStatus.ACCEPTED } });
        if (invite) await tx.collectionInvite.update({ where: { id: invite.id }, data: { status: CollectionInviteStatus.REVOKED, revokedAt: now } });
        const wasRecipient = auths.some((a) => a.holderType === CollectionHolderType.GIFT_RECIPIENT);
        if (wasRecipient && collectable(order)) {
          await this.ensurePurchaserAuthorisation(tx, order);
          await tx.saversOrder.update({ where: { id: order.id }, data: { fulfilmentType: FulfilmentType.SELF_COLLECT, giftState: GiftState.CANCELLED } });
        }
        await tx.orderEvent.create({
          data: {
            orderId,
            type: ORDER_EVENT.INVITE_REVOKED,
            actorType: OrderActorType.SYSTEM,
            actorRef: 'account-deletion',
            data: { inviteId: invite?.publicId ?? null, holderAnonymised: true },
          },
        });
      });
    }
  }

  /** Repeatable (1 min): expire READY invites past `expiresAt`, then send due unclaimed-gift reminders. */
  async sweep(): Promise<{ expired: number; reminded: number }> {
    const now = this.clock.now();
    let expired = 0;
    const due = await this.prisma.collectionInvite.findMany({
      where: { status: CollectionInviteStatus.READY, expiresAt: { lte: now } },
      orderBy: { expiresAt: 'asc' },
      take: GIFT_SWEEP_BATCH,
      select: { id: true },
    });
    for (const { id } of due) {
      try {
        if (await this.expire(id, now)) expired++;
      } catch (err) {
        this.logger.warn(`Gift sweep: invite ${id} expiry failed: ${(err as Error).message}`);
      }
    }

    let reminded = 0;
    for (const { id } of await this.reminderCandidates(now)) {
      try {
        if (await this.remind(id, now)) reminded++;
      } catch (err) {
        this.logger.warn(`Gift sweep: order ${id} reminder failed: ${(err as Error).message}`);
      }
    }
    return { expired, reminded };
  }

  private async expire(inviteId: number, now: Date): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const head = await tx.collectionInvite.findUniqueOrThrow({ where: { id: inviteId }, select: { orderId: true } });
      const order = await lockOrder(tx, head.orderId);
      const invite = await tx.collectionInvite.findUniqueOrThrow({ where: { id: inviteId } });
      if (!order || invite.status !== CollectionInviteStatus.READY || invite.expiresAt > now) return false;
      await tx.collectionInvite.update({ where: { id: invite.id }, data: { status: CollectionInviteStatus.EXPIRED } });
      if (invite.kind === CollectionInviteKind.GIFT && order.giftState === GiftState.UNCLAIMED) {
        await tx.saversOrder.update({ where: { id: order.id }, data: { giftState: GiftState.EXPIRED } });
        // A cancelled order already told the purchaser; no second push for its unused link.
        if (!CANCELLED.includes(order.status)) await this.giftUpdated(tx, order, GiftState.EXPIRED, null, now);
      }
      await tx.orderEvent.create({
        data: { orderId: order.id, type: ORDER_EVENT.INVITE_EXPIRED, actorType: OrderActorType.SYSTEM, data: { inviteId: invite.publicId, kind: invite.kind } },
      });
      return true;
    });
  }

  /**
   * R-GFT-06: GIFT orders still unclaimed (no invite accepted yet, including gifts never sent) once the window is
   * within 60 min, if the order existed at that mark (a gift bought 10 min before the window is not nagged). One per
   * order, marked by a GIFT_REMINDER_SENT order event.
   */
  private reminderCandidates(now: Date): Promise<{ id: number }[]> {
    const horizon = new Date(now.getTime() + GIFT_REMINDER_BEFORE_MS);
    return this.prisma.$queryRaw<{ id: number }[]>`
      SELECT o."id" FROM "savers_orders" o
      WHERE o."fulfilmentType" = 'GIFT'
        AND o."status" = 'AWAITING_COLLECTION'
        AND o."collectionStart" > ${now}
        AND o."collectionStart" <= ${horizon}
        AND o."refundState" <> 'FULL'
        AND (o."giftState" IS NULL OR o."giftState" = 'UNCLAIMED')
        AND o."createdAt" <= o."collectionStart" - make_interval(secs => ${GIFT_REMINDER_BEFORE_MS / 1000})
        AND NOT EXISTS (SELECT 1 FROM "order_events" e WHERE e."orderId" = o."id" AND e."type" = ${ORDER_EVENT.GIFT_REMINDER_SENT})
      ORDER BY o."collectionStart" ASC
      LIMIT ${GIFT_SWEEP_BATCH}`;
  }

  private async remind(orderId: number, now: Date): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, orderId);
      if (!order || order.fulfilmentType !== FulfilmentType.GIFT || !collectable(order)) return false;
      if (order.giftState !== null && order.giftState !== GiftState.UNCLAIMED) return false;
      const sent = await tx.orderEvent.findFirst({ where: { orderId, type: ORDER_EVENT.GIFT_REMINDER_SENT }, select: { id: true } });
      if (sent) return false;
      await tx.orderEvent.create({ data: { orderId, type: ORDER_EVENT.GIFT_REMINDER_SENT, actorType: OrderActorType.SYSTEM, data: {} } });
      const purchaser = await tx.consumer.findUniqueOrThrow({ where: { id: order.purchaserId }, select: { consumerRef: true } });
      await this.outbox.add(tx, {
        type: 'savers.gift.reminder_due',
        aggregateType: 'SaversOrder',
        aggregateId: order.publicId,
        data: { orderId: order.publicId, purchaserRef: purchaser.consumerRef },
        occurredAt: now,
      });
      return true;
    });
  }

  /** Accept / decline / resolve: READY, not past expiry, order still collectable, caller not the purchaser. */
  private assertOpen(invite: CollectionInvite, order: SaversOrder, consumer: Consumer, now: Date): void {
    if (order.purchaserId === consumer.id) throw inviteInvalid();
    if (invite.status === CollectionInviteStatus.ACCEPTED) throw inviteAlreadyClaimed();
    if (invite.status === CollectionInviteStatus.EXPIRED) throw inviteExpired();
    if (invite.status !== CollectionInviteStatus.READY) throw inviteInvalid();
    if (now > invite.expiresAt) throw inviteExpired();
    if (!collectable(order)) throw inviteInvalid();
  }

  /** R-GFT-08: before collection only (awaiting, not fully refunded, deadline not passed). */
  private assertCanChangeCollector(order: SaversOrder, now: Date): void {
    if (!collectable(order)) throw redemptionStateError(order);
    if (now > redemptionDeadline(order)) throw redemptionStateError(order);
  }

  /** Revokes READY/ACCEPTED invites and their holders' access. Returns the revoked invite ids. */
  private async endLiveInvites(tx: Tx, order: SaversOrder, now: Date): Promise<string[]> {
    const live = await tx.collectionInvite.findMany({ where: { orderId: order.id, status: { in: [...LIVE] } }, select: { id: true, publicId: true } });
    if (live.length) {
      await tx.collectionInvite.updateMany({ where: { id: { in: live.map((i) => i.id) } }, data: { status: CollectionInviteStatus.REVOKED, revokedAt: now } });
    }
    await this.revokeHolders(tx, order.id, now);
    return live.map((i) => i.publicId);
  }

  /** Every nominee / gift-recipient authorisation still active on the order. */
  private async revokeHolders(tx: Tx, orderId: number, now: Date): Promise<void> {
    await tx.collectionAuthorisation.updateMany({
      where: {
        orderId,
        holderType: { in: [CollectionHolderType.NOMINEE, CollectionHolderType.GIFT_RECIPIENT] },
        status: CollectionAuthorisationStatus.ACTIVE,
      },
      data: { status: CollectionAuthorisationStatus.REVOKED, revokedAt: now },
    });
  }

  /** The purchaser gets their swipe back when an accepted gift ends (R-GFT-08). */
  private async ensurePurchaserAuthorisation(tx: Tx, order: SaversOrder): Promise<void> {
    const active = await tx.collectionAuthorisation.findFirst({
      where: { orderId: order.id, holderType: CollectionHolderType.PURCHASER, status: CollectionAuthorisationStatus.ACTIVE },
      select: { id: true },
    });
    if (!active) {
      await tx.collectionAuthorisation.create({ data: { orderId: order.id, holderType: CollectionHolderType.PURCHASER, consumerId: order.purchaserId } });
    }
  }

  private async giftUpdated(tx: Tx, order: SaversOrder, state: GiftState, recipientRef: string | null, now: Date): Promise<void> {
    const purchaser = await tx.consumer.findUniqueOrThrow({ where: { id: order.purchaserId }, select: { consumerRef: true } });
    await this.outbox.add(tx, {
      type: 'savers.gift.updated',
      aggregateType: 'SaversOrder',
      aggregateId: order.publicId,
      data: { orderId: order.publicId, purchaserRef: purchaser.consumerRef, ...(recipientRef ? { recipientRef } : {}), state },
      occurredAt: now,
    });
  }

  private async event(tx: Tx, orderId: number, type: string, actorRef: string, data: Record<string, unknown>): Promise<void> {
    await tx.orderEvent.create({ data: { orderId, type, actorType: OrderActorType.CONSUMER, actorRef, data: data as Prisma.InputJsonValue } });
  }

  private shareUrl(kind: CollectionInviteKind, token: string): string {
    const base = (this.config.get<string>('SAVERS_INVITE_URL_BASE')?.trim() || DEFAULT_INVITE_URL_BASE).replace(/\/+$/, '');
    return `${base}/${kind === CollectionInviteKind.GIFT ? 'gift' : 'collect'}/${token}`;
  }
}
