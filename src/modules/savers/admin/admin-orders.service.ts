import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AuditArea,
  ConsumerFlagStatus,
  OrderActorType,
  OrderIssueState,
  Prisma,
  RefundReason,
  SaversOrder,
  SaversOrderStatus,
  SupportIssueStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { S3Service } from '../../../uploads/s3/s3.service';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { shortRef } from '../collections/collections.constants';
import { IssuesService, ISSUE_PHOTO_LINK_SECONDS } from '../issues/issues.service';
import { AfterCommit, runAfter } from '../listings/listings.service';
import { OrderCancellationService } from '../orders/order-cancellation.service';
import { lockOrder, RefundService } from '../refunds/refund.service';
import { SaversClock } from '../savers-clock';
import { refundExceedsRemaining } from '../savers.errors';
import { pagination } from './admin-businesses.service';
import { adminAudit, platformAuditLog, redactEventData } from './admin-write';
import { SaversAdminFlagsQueryDto, SaversAdminIssuesQueryDto, SaversAdminOrdersQueryDto, SaversAdminResolveDto } from './admin.dto';

const PAID: SaversOrderStatus[] = [
  SaversOrderStatus.AWAITING_COLLECTION,
  SaversOrderStatus.COLLECTED,
  SaversOrderStatus.NO_SHOW,
  SaversOrderStatus.CANCELLED_BY_CONSUMER,
  SaversOrderStatus.CANCELLED_BY_BUSINESS,
  SaversOrderStatus.CANCELLED_BY_ADMIN,
];
const REFERENCE = /^SV-[A-Z0-9]{6}$/i;
const SHORT = /^#?[A-Z0-9]{4}$/i;
const CUID = /^c[a-z0-9]{20,30}$/;

const ORDER_INCLUDE = {
  site: { select: { name: true, organisationName: true } },
  organisation: { select: { name: true } },
} as const;
type OrderWithNames = Prisma.SaversOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

function orderRow(o: OrderWithNames) {
  return {
    orderId: o.publicId,
    reference: o.reference,
    shortRef: shortRef(o.reference),
    status: o.status,
    organisationId: o.organisationId,
    organisationName: o.organisation.name,
    siteId: o.siteId,
    siteName: o.site.name ?? o.site.organisationName ?? '',
    currency: o.currency,
    grossMinor: o.grossMinor,
    refundedMinor: o.refundedMinor,
    refundState: o.refundState,
    payoutState: o.payoutState,
    issueState: o.issueState,
    fulfilmentType: o.fulfilmentType,
    collectionStart: o.collectionStart.toISOString(),
    collectionEnd: o.collectionEnd.toISOString(),
    createdAt: o.createdAt.toISOString(),
  };
}

/**
 * PB2c (CONTRACT §E): orders (search, detail with timeline and outbox, cancel, refund), customer issues (propose,
 * resolve) and consumer flags (review). No consumer contact details anywhere: orders show the business side only,
 * event data is redacted, and flags carry the opaque consumerRef only. Writes have a reason and an audit row in the
 * same transaction as the change (area SAVERS); refunds go to the provider after the commit.
 */
@Injectable()
export class AdminOrdersService {
  private readonly logger = new Logger(AdminOrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly cancellations: OrderCancellationService,
    private readonly refunds: RefundService,
    private readonly issues: IssuesService,
    private readonly s3: S3Service,
  ) {}

  // ─── Orders ────────────────────────────────────────────────────────────────

  async search(q: SaversAdminOrdersQueryDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const text = q.q?.trim() ?? '';
    let where: Prisma.SaversOrderWhereInput = {};
    if (text) {
      if (REFERENCE.test(text)) where = { reference: text.toUpperCase() };
      else if (SHORT.test(text)) where = { reference: { endsWith: text.replace('#', '').toUpperCase() } };
      else if (CUID.test(text)) where = { publicId: text };
      else return { rows: [], pagination: pagination(page, pageSize, 0) };
    }
    const [total, rows] = await Promise.all([
      this.prisma.saversOrder.count({ where }),
      this.prisma.saversOrder.findMany({ where, include: ORDER_INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return { rows: rows.map(orderRow), pagination: pagination(page, pageSize, total) };
  }

  async detail(publicId: string) {
    const o = await this.prisma.saversOrder.findUnique({
      where: { publicId },
      include: {
        ...ORDER_INCLUDE,
        lines: { orderBy: { id: 'asc' }, select: { name: true, kind: true, quantity: true, unitPriceMinor: true, referencePriceMinor: true } },
        refunds: { orderBy: { id: 'asc' } },
        events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!o) throw new NotFoundException('Order not found');
    const outbox = await this.prisma.outboxEvent.findMany({
      where: { aggregateType: 'SaversOrder', aggregateId: o.publicId },
      orderBy: { id: 'asc' },
      select: { eventId: true, type: true, status: true, attempts: true, lastError: true },
    });
    return {
      ...orderRow(o),
      cancelledAt: o.cancelledAt?.toISOString() ?? null,
      collectedAt: o.collectedAt?.toISOString() ?? null,
      noShowAt: o.noShowAt?.toISOString() ?? null,
      lines: o.lines,
      refunds: o.refunds.map((r) => ({
        id: r.id,
        amountMinor: r.amountMinor,
        status: r.status,
        reason: r.reason,
        businessCaused: r.businessCaused,
        createdAt: r.createdAt.toISOString(),
      })),
      timeline: o.events.map((e) => ({ type: e.type, actorType: e.actorType, at: e.createdAt.toISOString(), data: redactEventData(e.data) })),
      outbox: outbox.map((e) => ({ id: e.eventId, type: e.type, status: e.status, attempts: e.attempts, lastError: e.lastError })),
    };
  }

  /** Cancel by Saveful (R-ORD-20/21): full refund of what is left; fees charged to the business only if it caused it. */
  async cancel(publicId: string, reason: string, businessCaused: boolean, actor: ModuleSwitchActor) {
    const id = await this.orderId(publicId);
    const effects: AfterCommit = [];
    const opts = { by: 'ADMIN' as const, reason, businessCaused, actor: { type: OrderActorType.ADMIN, ref: String(actor.userId ?? '') } };
    const result = await this.prisma.$transaction(async (tx) => {
      const r = await this.cancellations.cancelInTx(tx, id, opts, effects);
      if (!r.fresh) throw new ConflictException('This order is already cancelled.');
      await adminAudit(tx, actor, {
        organisationId: r.order.organisationId,
        area: AuditArea.SAVERS,
        action: 'savers.order.cancelled',
        entityType: 'SaversOrder',
        entityId: r.order.id,
        entityLabel: r.order.reference,
        before: { status: SaversOrderStatus.AWAITING_COLLECTION },
        after: { status: r.order.status, refundMinor: r.refund?.amountMinor ?? 0, businessCaused },
        reason,
        summary: `Order ${r.order.reference} cancelled by Saveful (${reason})`,
      });
      return r;
    });
    await runAfter(effects, this.logger);
    await this.cancellations.afterCancel(result.order, result.refund, 'ADMIN', 'now');
    return this.detail(publicId);
  }

  /** Partial or full refund (R-PAY-03/04): at most what is left, else 400 SAVERS_REFUND_EXCEEDS_REMAINING. */
  async refund(publicId: string, amountMinor: number, businessCaused: boolean, reason: string, actor: ModuleSwitchActor, key: string | null) {
    const id = await this.orderId(publicId);
    const refund = await this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      if (!order || !PAID.includes(order.status) || !order.paymentIntentId) throw new ConflictException('Only a paid order can be refunded.');
      const r = await this.refunds.create(tx, order, {
        amountMinor,
        reason: RefundReason.ADMIN,
        businessCaused,
        actor: { type: OrderActorType.ADMIN, ref: String(actor.userId ?? '') },
        idempotencyKey: `admin-refund:${order.id}:${key ?? randomUUID()}`,
      });
      await adminAudit(tx, actor, {
        organisationId: order.organisationId,
        area: AuditArea.SAVERS,
        action: 'savers.order.refunded',
        entityType: 'SaversOrder',
        entityId: order.id,
        entityLabel: order.reference,
        before: { refundedMinor: order.refundedMinor, refundState: order.refundState },
        after: { refundId: r.id, amountMinor: r.amountMinor, businessCaused },
        reason,
        summary: `Refund of ${r.amountMinor} ${order.currency} on ${order.reference} by Saveful (${reason})`,
      });
      return r;
    });
    await this.refunds.executeSafely(refund.id);
    return this.detail(publicId);
  }

  // ─── Issues ────────────────────────────────────────────────────────────────

  async issueList(q: SaversAdminIssuesQueryDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where: Prisma.SupportIssueWhereInput = q.status ? { status: q.status } : {};
    const [total, rows] = await Promise.all([
      this.prisma.supportIssue.count({ where }),
      this.prisma.supportIssue.findMany({
        where,
        include: { order: { select: { publicId: true, reference: true, currency: true, grossMinor: true, refundedMinor: true, organisation: { select: { name: true } }, site: { select: { name: true, organisationName: true } } } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const out: ReturnType<AdminOrdersService["issueView"]>[] = [];
    for (const i of rows) {
      const photoUrls: string[] = [];
      for (const key of i.photoKeys) photoUrls.push(await this.s3.createPresignedGet(key, ISSUE_PHOTO_LINK_SECONDS));
      out.push(this.issueView(i, photoUrls));
    }
    return { rows: out, pagination: pagination(page, pageSize, total) };
  }

  /** Saveful suggests a refund; the business sees it in B24 and can accept it (AWAITING_BUSINESS). */
  async propose(publicId: string, refundMinor: number, reason: string, actor: ModuleSwitchActor) {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const issue = await this.lockIssue(tx, publicId);
      if (issue.status === SupportIssueStatus.RESOLVED) throw new ConflictException('This issue is already resolved.');
      const order = await tx.saversOrder.findUniqueOrThrow({ where: { id: issue.orderId } });
      const left = order.grossMinor - order.refundedMinor;
      if (refundMinor > left) throw refundExceedsRemaining({ remainingMinor: left });
      await tx.supportIssue.update({
        where: { id: issue.id },
        data: { status: SupportIssueStatus.AWAITING_BUSINESS, proposedRefundMinor: refundMinor, proposedAt: now, businessAcceptedAt: null, businessAcceptedUserId: null },
      });
      await adminAudit(tx, actor, {
        organisationId: issue.organisationId,
        area: AuditArea.SAVERS,
        action: 'savers.issue.refund_proposed',
        entityType: 'SupportIssue',
        entityId: issue.id,
        entityLabel: order.reference,
        before: { status: issue.status, proposedRefundMinor: issue.proposedRefundMinor },
        after: { status: SupportIssueStatus.AWAITING_BUSINESS, proposedRefundMinor: refundMinor },
        reason,
        summary: `Refund of ${refundMinor} suggested on ${order.reference} (${reason})`,
      });
      await this.issues.emitUpdated(tx, await this.withOrder(tx, issue.id), now);
    });
    return this.issueById(publicId);
  }

  /** Resolve: REFUND (refund sent after the commit) or NO_REFUND; outbox `savers.issue.updated` tells sv1 to notify the customer. */
  async resolve(publicId: string, dto: SaversAdminResolveDto, reason: string, actor: ModuleSwitchActor) {
    const now = this.clock.now();
    if (dto.resolution === 'REFUND' && !dto.refundMinor) throw new ConflictException('refundMinor is required to resolve with a refund.');
    const refundId = await this.prisma.$transaction(async (tx) => {
      const issue = await this.lockIssue(tx, publicId);
      if (issue.status === SupportIssueStatus.RESOLVED) throw new ConflictException('This issue is already resolved.');
      let refund: { id: number; amountMinor: number } | null = null;
      const order = (await lockOrder(tx, issue.orderId)) as SaversOrder;
      if (dto.resolution === 'REFUND') {
        if (!PAID.includes(order.status) || !order.paymentIntentId) throw new ConflictException('Only a paid order can be refunded.');
        refund = await this.refunds.create(tx, order, {
          amountMinor: dto.refundMinor,
          reason: RefundReason.ISSUE_RESOLUTION,
          businessCaused: dto.businessCaused,
          actor: { type: OrderActorType.ADMIN, ref: String(actor.userId ?? '') },
          idempotencyKey: `issue-refund:${issue.id}`,
        });
      }
      await tx.supportIssue.update({
        where: { id: issue.id },
        data: {
          status: SupportIssueStatus.RESOLVED,
          resolution: dto.resolution,
          refundMinor: refund?.amountMinor ?? null,
          businessCaused: dto.businessCaused,
          resolvedAt: now,
          resolvedByUserId: actor.userId,
        },
      });
      await tx.saversOrder.update({ where: { id: order.id }, data: { issueState: OrderIssueState.RESOLVED } });
      await adminAudit(tx, actor, {
        organisationId: issue.organisationId,
        area: AuditArea.SAVERS,
        action: 'savers.issue.resolved',
        entityType: 'SupportIssue',
        entityId: issue.id,
        entityLabel: order.reference,
        before: { status: issue.status },
        after: { status: SupportIssueStatus.RESOLVED, resolution: dto.resolution, refundMinor: refund?.amountMinor ?? null, businessCaused: dto.businessCaused },
        reason,
        summary: `Issue on ${order.reference} resolved: ${dto.resolution} (${reason})`,
      });
      await this.issues.emitUpdated(tx, await this.withOrder(tx, issue.id), now);
      return refund?.id ?? null;
    });
    if (refundId !== null) await this.refunds.executeSafely(refundId);
    return this.issueById(publicId);
  }

  // ─── Flags ─────────────────────────────────────────────────────────────────

  async flagList(q: SaversAdminFlagsQueryDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where: Prisma.ConsumerFlagWhereInput = { status: q.status ?? ConsumerFlagStatus.OPEN };
    const [total, rows] = await Promise.all([
      this.prisma.consumerFlag.count({ where }),
      this.prisma.consumerFlag.findMany({
        where,
        include: { consumer: { select: { consumerRef: true, anonymisedAt: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { rows: rows.map((f) => this.flagView(f)), pagination: pagination(page, pageSize, total) };
  }

  async reviewFlag(id: number, note: string, actor: ModuleSwitchActor) {
    const now = this.clock.now();
    const res = await this.prisma.consumerFlag.updateMany({
      where: { id, status: ConsumerFlagStatus.OPEN },
      data: { status: ConsumerFlagStatus.REVIEWED, note, reviewedAt: now, reviewedByUserId: actor.userId },
    });
    const flag = await this.prisma.consumerFlag.findUnique({ where: { id }, include: { consumer: { select: { consumerRef: true, anonymisedAt: true } } } });
    if (!flag) throw new NotFoundException('Flag not found');
    if (res.count === 0) throw new ConflictException('This flag has already been reviewed.');
    platformAuditLog(this.logger, actor, 'consumer_flag.reviewed', `ConsumerFlag ${id}`, note, { reason: flag.reason, count: flag.count });
    return this.flagView(flag);
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  private async orderId(publicId: string): Promise<number> {
    const o = await this.prisma.saversOrder.findUnique({ where: { publicId }, select: { id: true } });
    if (!o) throw new NotFoundException('Order not found');
    return o.id;
  }

  private async lockIssue(tx: Prisma.TransactionClient, publicId: string) {
    const rows = await tx.$queryRaw<{ id: number }[]>`SELECT "id" FROM "support_issues" WHERE "publicId" = ${publicId} FOR UPDATE`;
    if (!rows[0]) throw new NotFoundException('Issue not found');
    return tx.supportIssue.findUniqueOrThrow({ where: { id: rows[0].id } });
  }

  private withOrder(tx: Prisma.TransactionClient, id: number) {
    return tx.supportIssue.findUniqueOrThrow({
      where: { id },
      include: { order: { select: { publicId: true, reference: true, currency: true, grossMinor: true, lines: { select: { name: true, quantity: true }, orderBy: { id: 'asc' } } } } },
    });
  }

  private async issueById(publicId: string) {
    const i = await this.prisma.supportIssue.findUniqueOrThrow({
      where: { publicId },
      include: { order: { select: { publicId: true, reference: true, currency: true, grossMinor: true, refundedMinor: true, organisation: { select: { name: true } }, site: { select: { name: true, organisationName: true } } } } },
    });
    const photoUrls: string[] = [];
    for (const key of i.photoKeys) photoUrls.push(await this.s3.createPresignedGet(key, ISSUE_PHOTO_LINK_SECONDS));
    return this.issueView(i, photoUrls);
  }

  private issueView(
    i: Prisma.SupportIssueGetPayload<{
      include: { order: { select: { publicId: true; reference: true; currency: true; grossMinor: true; refundedMinor: true; organisation: { select: { name: true } }; site: { select: { name: true; organisationName: true } } } } };
    }>,
    photoUrls: string[],
  ) {
    return {
      id: i.publicId,
      orderId: i.order.publicId,
      orderReference: i.order.reference,
      organisationId: i.organisationId,
      organisationName: i.order.organisation.name,
      siteId: i.siteId,
      siteName: i.order.site.name ?? i.order.site.organisationName ?? '',
      reason: i.reason,
      details: i.details,
      photoUrls,
      status: i.status,
      currency: i.order.currency,
      refundableMinor: i.order.grossMinor - i.order.refundedMinor,
      proposedRefundMinor: i.proposedRefundMinor,
      proposedAt: i.proposedAt?.toISOString() ?? null,
      businessReply: i.businessReply,
      businessRepliedAt: i.businessRepliedAt?.toISOString() ?? null,
      businessAcceptedAt: i.businessAcceptedAt?.toISOString() ?? null,
      resolution: i.resolution,
      refundMinor: i.refundMinor,
      businessCaused: i.businessCaused,
      resolvedAt: i.resolvedAt?.toISOString() ?? null,
      reportedAt: i.createdAt.toISOString(),
    };
  }

  private flagView(f: Prisma.ConsumerFlagGetPayload<{ include: { consumer: { select: { consumerRef: true; anonymisedAt: true } } } }>) {
    return {
      id: f.id,
      consumerRef: f.consumer.anonymisedAt ? null : f.consumer.consumerRef,
      reason: f.reason,
      count: f.count,
      status: f.status,
      note: f.note,
      reviewedAt: f.reviewedAt?.toISOString() ?? null,
      createdAt: f.createdAt.toISOString(),
    };
  }
}
