import { createHash } from 'crypto';
import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  Consumer,
  OrderIssueState,
  Prisma,
  SaversOrderStatus,
  SupportIssue,
  SupportIssueReason,
  SupportIssueStatus,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { S3Service } from '../../../uploads/s3/s3.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { OutboxService } from '../../outbox/outbox.service';
import { recordIssueFlag } from '../collections/consumer-flags';
import { shortRef } from '../collections/collections.constants';
import { SAVERS_BUSINESS_NOTIFIER, SaversBusinessNotifier } from '../notifications/savers-business-notifier';
import { ProductAccessPolicy, ProductCaller } from '../products/product-access';
import { SiteAdminScope } from './site-admin-scope';
import { SaversClock } from '../savers-clock';
import { issueNotActionable, issueWindowClosed, viewOnly } from '../savers.errors';

type Tx = Prisma.TransactionClient;

const HOUR_MS = 60 * 60 * 1000;
/** Issue photos: JPEG, PNG, WebP, HEIC (as product photos). */
const PHOTO_TYPES: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
};
export const ISSUE_PHOTO_FOLDER = 'savers/issues';
/** Read links for issue photos last 15 minutes. */
export const ISSUE_PHOTO_LINK_SECONDS = 900;
/** Orders that were never paid have no issues (404, as in My Orders). */
const UNPAID: readonly SaversOrderStatus[] = [SaversOrderStatus.PENDING_PAYMENT, SaversOrderStatus.PAYMENT_FAILED];

/** Business list filter: OPEN = anything not yet resolved (CONTRACT B.6). */
export type IssueListStatus = 'OPEN' | 'RESOLVED';

export interface IssueCreateInput {
  reason: SupportIssueReason;
  details: string;
  photoUploadIds?: string[];
}

/** CONTRACT §C C12.2 response (S11c). */
export interface ConsumerIssueView {
  id: string;
  orderId: string;
  status: SupportIssueStatus;
  reason: SupportIssueReason;
  reportedAt: string;
}

/** CONTRACT B.6 row (B24). Never the consumer's contact details. */
export interface BusinessIssueView {
  id: string;
  orderId: string;
  orderShortRef: string;
  siteId: number;
  lines: { name: string; quantity: number }[];
  reason: SupportIssueReason;
  details: string;
  photoUrls: string[];
  reportedAt: string;
  proposedRefundMinor: number | null;
  /** SG1: the suggested refund as a whole percent of what the customer paid ("a 50% partial refund") */
  proposedRefundPercent: number | null;
  currency: string;
  status: SupportIssueStatus;
  businessReply: string | null;
  businessRepliedAt: string | null;
  businessAcceptedAt: string | null;
  /** SG1, once RESOLVED: how it ended, what was refunded and when */
  outcome: IssueOutcome | null;
  refundMinor: number | null;
  resolvedAt: string | null;
}

export type IssueOutcome = 'FULL_REFUND' | 'PARTIAL_REFUND' | 'NO_REFUND';

type IssueWithOrder = SupportIssue & {
  order: { publicId: string; reference: string; currency: string; grossMinor: number; lines: { name: string; quantity: number }[] };
};

const ORDER_SELECT = {
  select: {
    publicId: true,
    reference: true,
    currency: true,
    grossMinor: true,
    lines: { select: { name: true, quantity: true }, orderBy: { id: 'asc' as const } },
  },
} as const;

/**
 * Customer issues (SPEC R-ORD-33/34, S11c). The purchaser reports a problem from payment until
 * `collectionEnd + issueReportWindowHours`; one unresolved issue per order (a repeat returns it). The business sees
 * the issues of its sites (B24), replies, or accepts Saveful's proposed refund; Saveful admins propose and resolve
 * (PB2c, which pays the refund). Status: OPEN → AWAITING_BUSINESS (proposed) → AWAITING_ADMIN (business replied or
 * accepted) → RESOLVED. Every change after creation emits `savers.issue.updated`.
 */
@Injectable()
export class IssuesService {
  private readonly logger = new Logger(IssuesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    private readonly markets: MarketSettingsService,
    private readonly outbox: OutboxService,
    private readonly s3: S3Service,
    private readonly access: ProductAccessPolicy,
    private readonly siteAdmins: SiteAdminScope,
    @Inject(SAVERS_BUSINESS_NOTIFIER) private readonly notifier: SaversBusinessNotifier,
  ) {}

  // ─── Consumer (sv1) ────────────────────────────────────────────────────────

  /** Presigned S3 PUT for one issue photo; `uploadId` goes into `photoUploadIds`. Private to this consumer. */
  async presignPhoto(consumer: Consumer, contentType: string): Promise<{ uploadId: string; uploadUrl: string }> {
    const mime = contentType.trim().toLowerCase();
    const ext = PHOTO_TYPES[mime];
    if (!ext) throw new BadRequestException('Only JPEG, PNG, WebP or HEIC images can be uploaded.');
    const put = await this.s3.createPresignedPut(this.photoFolder(consumer), mime === 'image/jpg' ? 'image/jpeg' : mime, ext);
    return { uploadId: new URL(put.url).pathname.replace(/^\/+/, ''), uploadUrl: put.uploadUrl };
  }

  /** C12.2. Only the purchaser of a paid order; a repeat while one is unresolved returns that one. */
  async create(consumer: Consumer, orderPublicId: string, input: IssueCreateInput): Promise<ConsumerIssueView> {
    const order = await this.prisma.saversOrder.findUnique({ where: { publicId: orderPublicId } });
    if (!order || order.purchaserId !== consumer.id || UNPAID.includes(order.status)) throw new NotFoundException('Order not found');
    if (!input.details.trim()) throw new BadRequestException('Tell us what went wrong.');
    const photoKeys = this.photoKeys(consumer, input.photoUploadIds ?? []);
    const now = this.clock.now();
    const market = await this.markets.marketForSite(order.siteId);
    const { settings } = await this.markets.resolve(market.code, now);
    const closesAt = new Date(order.collectionEnd.getTime() + settings.issueReportWindowHours * HOUR_MS);

    const existing = await this.openIssue(this.prisma, order.id);
    if (existing) return consumerView(existing, order.publicId);
    if (now > closesAt) throw issueWindowClosed({ closedAt: closesAt.toISOString() });

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "savers_orders" WHERE "id" = ${order.id} FOR UPDATE`;
      const raced = await this.openIssue(tx, order.id);
      if (raced) return { issue: raced, fresh: false };
      const issue = await tx.supportIssue.create({
        data: {
          orderId: order.id,
          consumerId: consumer.id,
          organisationId: order.organisationId,
          siteId: order.siteId,
          reason: input.reason,
          details: input.details.trim(),
          photoKeys,
          createdAt: now,
        },
      });
      await tx.saversOrder.update({ where: { id: order.id }, data: { issueState: OrderIssueState.OPEN } });
      await recordIssueFlag(tx, consumer.id, settings, now);
      return { issue, fresh: true };
    });

    if (result.fresh) {
      try {
        await this.notifier.issueRaised({
          organisationId: order.organisationId,
          siteId: order.siteId,
          issueId: result.issue.publicId,
          orderId: order.publicId,
          reference: order.reference,
        });
      } catch (err) {
        this.logger.warn(`SAVERS_ISSUE_RAISED for ${result.issue.publicId} not sent: ${(err as Error).message}`);
      }
      this.logger.log(JSON.stringify({ msg: 'savers issue reported', issueId: result.issue.publicId, orderId: order.publicId }));
    }
    return consumerView(result.issue, order.publicId);
  }

  // ─── Business (B24) ────────────────────────────────────────────────────────

  async list(
    caller: ProductCaller,
    query: { status?: IssueListStatus; siteId?: number; page?: number; pageSize?: number },
  ) {
    if (query.siteId !== undefined) await this.access.assertSiteInReach(caller, query.siteId);
    const managed = await this.siteAdmins.requireSites(caller, 'see customer issues');
    if (query.siteId !== undefined && managed !== null && !managed.includes(query.siteId)) {
      throw new ForbiddenException('Only a site admin or above can see customer issues.');
    }
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const where: Prisma.SupportIssueWhereInput = {
      organisationId: caller.organisationId,
      ...(query.status === 'RESOLVED'
        ? { status: SupportIssueStatus.RESOLVED }
        : query.status === 'OPEN'
          ? { status: { not: SupportIssueStatus.RESOLVED } }
          : {}),
      ...(query.siteId !== undefined
        ? { siteId: query.siteId }
        : managed !== null
          ? { siteId: { in: managed } }
          : {}),
    };
    const total = await this.prisma.supportIssue.count({ where });
    const rows = await this.prisma.supportIssue.findMany({
      where,
      include: { order: ORDER_SELECT },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    const views: BusinessIssueView[] = [];
    for (const row of rows) views.push(await this.businessView(row));
    return { rows: views, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
  }

  /** B24 "Send reply": while OPEN or AWAITING_BUSINESS; the issue then waits for Saveful (AWAITING_ADMIN). */
  async reply(caller: ProductCaller, publicId: string, message: string): Promise<BusinessIssueView> {
    const issue = await this.findForBusiness(caller, publicId);
    const text = message.trim();
    if (!text) throw new BadRequestException('A reply message is required.');
    return this.transition(issue, [SupportIssueStatus.OPEN, SupportIssueStatus.AWAITING_BUSINESS], 'reply', {
      businessReply: text,
      businessRepliedAt: this.clock.now(),
      businessReplyUserId: caller.userId,
    });
  }

  /** B24 "Accept refund": only once Saveful proposed one (AWAITING_BUSINESS). A repeat returns the issue. */
  async acceptRefund(caller: ProductCaller, publicId: string): Promise<BusinessIssueView> {
    const issue = await this.findForBusiness(caller, publicId);
    if (issue.businessAcceptedAt && issue.status === SupportIssueStatus.AWAITING_ADMIN) return this.businessView(issue);
    if (issue.proposedRefundMinor === null) {
      throw issueNotActionable('Saveful has not suggested a refund for this issue yet.', { status: issue.status });
    }
    return this.transition(issue, [SupportIssueStatus.AWAITING_BUSINESS], 'accept a refund for', {
      businessAcceptedAt: this.clock.now(),
      businessAcceptedUserId: caller.userId,
    });
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  private async transition(
    issue: IssueWithOrder,
    from: SupportIssueStatus[],
    action: string,
    data: Prisma.SupportIssueUpdateManyMutationInput,
  ): Promise<BusinessIssueView> {
    const now = this.clock.now();
    const updated = await this.prisma.$transaction(async (tx) => {
      // Conditional: two clicks or an admin change in between cannot both move it.
      const { count } = await tx.supportIssue.updateMany({
        where: { id: issue.id, status: { in: from } },
        data: { ...data, status: SupportIssueStatus.AWAITING_ADMIN },
      });
      if (count === 0) {
        const current = await tx.supportIssue.findUniqueOrThrow({ where: { id: issue.id }, select: { status: true } });
        throw issueNotActionable(`You cannot ${action} this issue now.`, { status: current.status });
      }
      const row = await tx.supportIssue.findUniqueOrThrow({ where: { id: issue.id }, include: { order: ORDER_SELECT } });
      await this.emitUpdated(tx, row, now);
      return row;
    });
    return this.businessView(updated);
  }

  /** `savers.issue.updated` (CONTRACT §F): sv1 pushes "Problem report outcome" when status is RESOLVED. */
  async emitUpdated(tx: Tx, issue: IssueWithOrder, now: Date): Promise<void> {
    const purchaser = await tx.consumer.findUniqueOrThrow({ where: { id: issue.consumerId }, select: { consumerRef: true } });
    await this.outbox.add(tx, {
      type: 'savers.issue.updated',
      aggregateType: 'SupportIssue',
      aggregateId: issue.publicId,
      data: {
        issueId: issue.publicId,
        orderId: issue.order.publicId,
        purchaserRef: purchaser.consumerRef,
        status: issue.status,
        ...(issue.resolution !== null ? { resolution: issue.resolution } : {}),
        ...(issue.refundMinor !== null ? { refundMinor: issue.refundMinor } : {}),
      },
      occurredAt: now,
    });
  }

  private async findForBusiness(caller: ProductCaller, publicId: string): Promise<IssueWithOrder> {
    const issue = await this.prisma.supportIssue.findFirst({
      where: { publicId, organisationId: caller.organisationId },
      include: { order: ORDER_SELECT },
    });
    if (!issue || !(await this.access.isSiteInReach(caller, issue.siteId))) throw new NotFoundException('Issue not found');
    if (caller.viewOnly) throw viewOnly();
    const managed = await this.siteAdmins.managedSites(caller);
    if (managed !== null && !managed.includes(issue.siteId)) throw new ForbiddenException('Only a site admin or above can answer customer issues.');
    return issue;
  }

  private openIssue(db: Tx | PrismaService, orderId: number) {
    return db.supportIssue.findFirst({ where: { orderId, status: { not: SupportIssueStatus.RESOLVED } } });
  }

  /** Opaque per consumer: the photo links the business sees never carry the consumer's ref. */
  private photoFolder(consumer: Consumer): string {
    const owner = createHash('sha256').update(`savers-issue-photos:${consumer.id}:${consumer.consumerRef}`).digest('hex').slice(0, 32);
    return `${ISSUE_PHOTO_FOLDER}/${owner}`;
  }

  /** Each upload id must be one of this consumer's own presigned keys. */
  private photoKeys(consumer: Consumer, ids: string[]): string[] {
    const prefix = `${this.photoFolder(consumer)}/`;
    const keys = [...new Set(ids.map((id) => id.trim()))];
    for (const key of keys) {
      if (!key.startsWith(prefix) || key.includes('..') || !/^[A-Za-z0-9_./-]+$/.test(key)) {
        throw new BadRequestException('Unknown photo upload.');
      }
    }
    return keys;
  }

  private async businessView(issue: IssueWithOrder): Promise<BusinessIssueView> {
    const photoUrls: string[] = [];
    for (const key of issue.photoKeys) photoUrls.push(await this.s3.createPresignedGet(key, ISSUE_PHOTO_LINK_SECONDS));
    return {
      id: issue.publicId,
      orderId: issue.order.publicId,
      orderShortRef: shortRef(issue.order.reference),
      siteId: issue.siteId,
      lines: issue.order.lines.map((l) => ({ name: l.name, quantity: l.quantity })),
      reason: issue.reason,
      details: issue.details,
      photoUrls,
      reportedAt: issue.createdAt.toISOString(),
      proposedRefundMinor: issue.proposedRefundMinor,
      proposedRefundPercent: issue.proposedRefundMinor === null || issue.order.grossMinor <= 0 ? null : Math.round((issue.proposedRefundMinor * 100) / issue.order.grossMinor),
      currency: issue.order.currency,
      status: issue.status,
      businessReply: issue.businessReply,
      businessRepliedAt: issue.businessRepliedAt?.toISOString() ?? null,
      businessAcceptedAt: issue.businessAcceptedAt?.toISOString() ?? null,
      outcome: outcomeOf(issue),
      refundMinor: issue.refundMinor,
      resolvedAt: issue.resolvedAt?.toISOString() ?? null,
    };
  }
}

function outcomeOf(issue: IssueWithOrder): IssueOutcome | null {
  if (issue.status !== SupportIssueStatus.RESOLVED) return null;
  if (!issue.refundMinor) return 'NO_REFUND';
  return issue.refundMinor >= issue.order.grossMinor ? 'FULL_REFUND' : 'PARTIAL_REFUND';
}

function consumerView(issue: SupportIssue, orderPublicId: string): ConsumerIssueView {
  return {
    id: issue.publicId,
    orderId: orderPublicId,
    status: issue.status,
    reason: issue.reason,
    reportedAt: issue.createdAt.toISOString(),
  };
}
