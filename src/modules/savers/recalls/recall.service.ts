import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditArea, OrderActorType, Prisma, RefundReason, SaversListingStatus, SaversOrderStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { OutboxService } from '../../outbox/outbox.service';
import { foodRecipientId } from '../collections/redemption.service';
import { isFinal } from '../listings/listing.rules';
import { ListingsService } from '../listings/listings.service';
import { OrderCancellationService } from '../orders/order-cancellation.service';
import { SaversClock } from '../savers-clock';
import { reasonRequired } from '../savers.errors';

/** Orders whose buyers are alerted: paid, waiting, collected or not collected (cancelled orders already got their money back). */
const AFFECTED: readonly SaversOrderStatus[] = [
  SaversOrderStatus.PAID,
  SaversOrderStatus.AWAITING_COLLECTION,
  SaversOrderStatus.COLLECTED,
  SaversOrderStatus.NO_SHOW,
];

export interface RecallRequest {
  organisationId: number;
  batchNumber: string;
  /** Product public id; narrows the recall to that product's listings and lines. */
  productId?: string;
  /** Only these listings and their orders (a Sell More recall names exactly the ones made from its batch). */
  listingIds?: number[];
  reason: string;
  instructions: string;
}

export interface RecallInitiator {
  by: 'BUSINESS' | 'ADMIN';
  userId: number;
  /** Sites the recall covers; null = every site of the organisation (head office, Saveful). */
  reach: number[] | null;
  actor: ModuleSwitchActor;
}

/** CONTRACT B.6 (and §E admin) response. */
export interface RecallResult {
  recallId: string;
  affectedOrders: number;
  removedListings: number;
  cancelledOrders: number;
}

/**
 * Batch recall (SPEC R-ORD-36, S11c), shared by the business (`POST /savers/recalls`) and Saveful
 * (`POST /admin/savers/recalls`):
 * 1. every listing of the batch that has not ended is REMOVED (units released), so nothing more of it sells;
 * 2. paid orders with a line of the batch are found; those still awaiting collection are cancelled with a full refund
 *    (refund reason RECALL; the business pays the fee share for its own recall, Saveful for its own);
 * 3. one transaction records the recall, the audit entry and outbox `savers.recall.issued` (sv1 alerts every purchaser
 *    and gift recipient by push and email).
 * A second recall of the same batch finds nothing left to remove and alerts again.
 */
@Injectable()
export class RecallService {
  private readonly logger = new Logger(RecallService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly listings: ListingsService,
    private readonly cancellation: OrderCancellationService,
    private readonly outbox: OutboxService,
  ) {}

  async recall(req: RecallRequest, by: RecallInitiator): Promise<RecallResult> {
    const reason = req.reason.trim();
    if (!reason) throw reasonRequired();
    const batchNumber = req.batchNumber.trim();
    const instructions = req.instructions.trim();
    if (!batchNumber || !instructions) throw new BadRequestException('A batch number and instructions for customers are required.');
    const organisation = await this.prisma.organisation.findUnique({
      where: { id: req.organisationId },
      select: { id: true, name: true, brandName: true },
    });
    if (!organisation) throw new NotFoundException('Organisation not found');
    let product: { id: number; name: string } | null = null;
    if (req.productId) {
      product = await this.prisma.product.findFirst({
        where: { publicId: req.productId, organisationId: organisation.id },
        select: { id: true, name: true },
      });
      if (!product) throw new NotFoundException('Product not found');
    }
    const only = req.listingIds;
    const siteFilter = by.reach === null ? {} : { siteId: { in: by.reach.length ? by.reach : [0] } };

    // 1. Stop selling it.
    const listings = await this.prisma.saversListing.findMany({
      where: {
        organisationId: organisation.id,
        batchNumber,
        ...(product ? { productId: product.id } : {}),
        ...(only ? { id: { in: only } } : {}),
        ...siteFilter,
        status: { not: SaversListingStatus.REMOVED },
      },
      select: { id: true, status: true, name: true },
      orderBy: { id: 'asc' },
    });
    let removedListings = 0;
    for (const l of listings) {
      if (isFinal(l.status)) continue;
      try {
        await this.listings.remove(l.id, `Recall: ${reason}`, by.userId);
        removedListings++;
      } catch (err) {
        // Ended meanwhile: nothing left to sell.
        this.logger.warn(`Recall of ${batchNumber}: listing ${l.id} not removed: ${(err as Error).message}`);
      }
    }

    // 2. Who bought it (after the listings stopped selling, so a sale in between is included).
    const orders = await this.prisma.saversOrder.findMany({
      where: {
        organisationId: organisation.id,
        ...siteFilter,
        status: { in: [...AFFECTED] },
        lines: { some: { batchNumber, ...(product ? { productId: product.id } : {}), ...(only ? { listingId: { in: only } } : {}) } },
      },
      include: {
        authorisations: true,
        purchaser: { select: { consumerRef: true } },
        lines: { where: { batchNumber }, select: { name: true }, orderBy: { id: 'asc' }, take: 1 },
      },
      orderBy: { id: 'asc' },
    });
    const purchaserRefs = new Set<string>();
    const recipientIds = new Set<number>();
    for (const o of orders) {
      purchaserRefs.add(o.purchaser.consumerRef);
      const recipient = foodRecipientId(o, o.authorisations);
      if (recipient !== o.purchaserId) recipientIds.add(recipient);
    }
    if (recipientIds.size) {
      const recipients = await this.prisma.consumer.findMany({ where: { id: { in: [...recipientIds] } }, select: { consumerRef: true } });
      for (const r of recipients) purchaserRefs.add(r.consumerRef);
    }

    let cancelledOrders = 0;
    for (const o of orders) {
      if (o.status !== SaversOrderStatus.AWAITING_COLLECTION) continue;
      try {
        const done = await this.cancellation.cancel(o.id, {
          by: by.by,
          reason: `Recall: ${reason}`,
          actor: { type: by.by === 'ADMIN' ? OrderActorType.ADMIN : OrderActorType.BUSINESS_USER, ref: String(by.userId) },
          refundReason: RefundReason.RECALL,
        });
        if (done.refund) cancelledOrders++;
      } catch (err) {
        // Collected or cancelled meanwhile: still alerted.
        this.logger.warn(`Recall of ${batchNumber}: order ${o.id} not cancelled: ${(err as Error).message}`);
      }
    }

    // 3. Record and alert.
    const now = this.clock.now();
    const productName = product?.name ?? orders[0]?.lines[0]?.name ?? listings[0]?.name ?? batchNumber;
    const businessName = organisation.brandName || organisation.name;
    const recall = await this.prisma.$transaction(async (tx) => {
      const row = await tx.saversRecall.create({
        data: {
          organisationId: organisation.id,
          batchNumber,
          productId: product?.id ?? null,
          reason,
          instructions,
          initiatedBy: by.by,
          createdByUserId: by.userId,
          siteIds: by.reach ?? [],
          removedListingCount: removedListings,
          affectedOrderCount: orders.length,
          cancelledOrderCount: cancelledOrders,
          createdAt: now,
        },
      });
      if (orders.length) {
        await this.outbox.add(tx, {
          type: 'savers.recall.issued',
          aggregateType: 'SaversRecall',
          aggregateId: row.publicId,
          data: {
            recallId: row.publicId,
            orderIds: orders.map((o) => o.publicId),
            purchaserRefs: [...purchaserRefs],
            productName,
            reason,
            instructions,
            businessName,
          },
          occurredAt: now,
        });
      }
      await tx.auditLog.create({
        data: {
          organisationId: organisation.id,
          actorUserId: by.actor.userId,
          actorName: by.actor.name,
          actorEmail: by.actor.email,
          area: AuditArea.SAVERS,
          action: by.by === 'ADMIN' ? 'SAVERS_RECALL_ISSUED_BY_SAVEFUL' : 'SAVERS_RECALL_ISSUED',
          entityType: 'SaversRecall',
          entityId: row.id,
          entityLabel: batchNumber,
          previousValue: Prisma.JsonNull,
          newValue: {
            batchNumber,
            productId: req.productId ?? null,
            reason,
            instructions,
            siteIds: by.reach,
            removedListings,
            affectedOrders: orders.length,
            cancelledOrders,
          } as Prisma.InputJsonValue,
          summary: `Recalled batch ${batchNumber}: ${removedListings} listings removed, ${orders.length} orders alerted, ${cancelledOrders} refunded`,
          ipAddress: by.actor.ipAddress ?? null,
          userAgent: by.actor.userAgent ?? null,
        },
      });
      return row;
    });
    this.logger.log(
      JSON.stringify({ msg: 'savers recall issued', recallId: recall.publicId, by: by.by, removedListings, affectedOrders: orders.length, cancelledOrders }),
    );
    return { recallId: recall.publicId, affectedOrders: orders.length, removedListings, cancelledOrders };
  }
}
