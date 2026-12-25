import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AuditArea, Prisma, SaversListingStatus, SellMoreListingStatus, SellMoreOfferStatus, SellMoreOrderStatus, SellMoreRecall, SellMoreSide } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { adminAudit } from '../../savers/admin/admin-write';
import { RecallService } from '../../savers/recalls/recall.service';
import { SaversClock } from '../../savers/savers-clock';
import { StockService } from '../../savers/stock/stock.service';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { SellMoreLive } from '../common/live';
import { lockBatch, lockListing, lockOrder } from '../common/locks';
import { batchKey, orderedQuantity } from '../common/packaging';
import { pageOf, paged } from '../common/paging';
import { SellMoreRequest } from '../common/sell-more-request';
import { SellMoreTx, Tx } from '../common/sell-more-tx';
import { cleanText } from '../common/text-guard';
import { dayMonth, foodDateLabel } from '../common/views';
import { MINUTE_MS, SellMoreJobRegistry } from '../jobs/job-registry';
import { localDateAt } from '../../connections/connection.schedule';
import { SellMoreListingLifecycle } from '../listings/listing-lifecycle.service';
import { SellMoreParties } from '../market/party.service';
import { SellMoreNotices } from '../notices/notice.service';
import { SellMoreOrdersService } from '../orders/orders.service';
import { sellMoreError } from '../sell-more.errors';
import { AdminRecallsQueryDto, RecallBatchDto, RecallDto, RecallUpdateDto, RecallsQueryDto } from './recalls.dto';

const O = SellMoreOrderStatus;
const L = SellMoreListingStatus;
const HOUR_MS = 3_600_000;
/** Agreed, and the goods haven't been handed over. */
const UNDELIVERED: SellMoreOrderStatus[] = [O.CONFIRMED, O.INVOICED, O.DISPATCHED];
/** The buyer has (or had) the goods. */
const RECEIVED: SellMoreOrderStatus[] = [O.DELIVERED, O.COMPLETED, O.REJECTED];
const ON_SALE: SellMoreListingStatus[] = [L.SCHEDULED, L.LIVE, L.PAUSED, L.SOLD_OUT];

const RECALL_INCLUDE = {
  recipients: { include: { order: true }, orderBy: { id: 'asc' } },
  updates: { orderBy: { id: 'asc' } },
} satisfies Prisma.SellMoreRecallInclude;
type RecallRow = Prisma.SellMoreRecallGetPayload<{ include: typeof RECALL_INCLUDE }>;

/** Who sends the recall and for which sites; null = every site of the business. */
interface Sender {
  organisationId: number;
  userId: number;
  sites: number[] | null;
  by: 'BUSINESS' | 'ADMIN';
  actor: ModuleSwitchActor;
}

/** The batch of one product at the sender's sites. */
interface Batch {
  organisationId: number;
  product: { id: number; publicId: string; name: string };
  key: string;
  /** As written on the stock, not as typed */
  batchNumber: string;
  sites: number[] | null;
}

/** M17A, M17B (SPEC §11). A recall is sent in one transaction; the messages and the Savers part follow and are retried. */
@Injectable()
export class SellMoreRecallsService implements OnModuleInit {
  private readonly logger = new Logger(SellMoreRecallsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly listings: SellMoreListingLifecycle,
    private readonly orders: SellMoreOrdersService,
    private readonly parties: SellMoreParties,
    private readonly notices: SellMoreNotices,
    private readonly saversRecalls: RecallService,
    private readonly live: SellMoreLive,
    private readonly jobs: SellMoreJobRegistry,
    private readonly stock: StockService,
    private readonly tx: SellMoreTx,
    private readonly clock: SaversClock,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: 'recalls.reminders', everyMs: 15 * MINUTE_MS, run: () => this.remind() });
    this.jobs.register({ name: 'recalls.savers', everyMs: 5 * MINUTE_MS, run: () => this.catchUpSavers() });
  }

  // ─── Seller ──────────────────────────────────────────────────────────────

  async sender(caller: SellMoreCaller, actor: ModuleSwitchActor): Promise<Sender> {
    if (caller.viewOnly) throw sellMoreError('VIEW_ONLY');
    return { organisationId: caller.organisationId, userId: caller.userId, sites: await this.access.managedSites(caller), by: 'BUSINESS', actor };
  }

  async adminSender(organisationId: number, userId: number, actor: ModuleSwitchActor): Promise<Sender> {
    if (!(await this.prisma.organisation.findUnique({ where: { id: organisationId }, select: { id: true } }))) throw sellMoreError('NOT_FOUND');
    return { organisationId, userId, sites: null, by: 'ADMIN', actor };
  }

  async preview(s: Sender, dto: RecallBatchDto) {
    const b = await this.batch(this.prisma, s, dto);
    const where = this.batchWhere(b);
    const [orders, listings, savers, profile, lot] = await Promise.all([
      this.prisma.sellMoreOrder.findMany({ where: { ...where, status: { in: [O.REQUESTED, ...UNDELIVERED, ...RECEIVED] } }, select: { buyerOrganisationId: true, status: true, units: true, unitsPerCarton: true, confirmedAt: true } }),
      this.batchListings(this.prisma, b),
      this.saversListings(this.prisma, b),
      this.prisma.sellMoreProfile.findUnique({ where: { organisationId: b.organisationId }, select: { contactName: true, contactPhone: true, contactEmail: true } }),
      this.prisma.stockLot.findFirst({ where: { organisationId: b.organisationId, productId: b.product.id, batchKey: b.key }, orderBy: { id: 'desc' } }),
    ]);
    const agreed = orders.filter((o) => o.confirmedAt !== null);
    const boxed = agreed.every((o) => o.unitsPerCarton);
    return {
      productName: b.product.name,
      batchNumber: b.batchNumber,
      foodDateLabel: lot ? foodDateLabel(lot.foodDateType, lot.foodDate, true) : null,
      buyers: new Set(agreed.map((o) => o.buyerOrganisationId)).size,
      cartons: boxed ? agreed.reduce((sum, o) => sum + Math.ceil(o.units / (o.unitsPerCarton ?? 1)), 0) : null,
      units: agreed.reduce((sum, o) => sum + o.units, 0),
      openOrders: orders.filter((o) => o.status === O.REQUESTED || UNDELIVERED.includes(o.status)).length,
      listings: listings.filter((l) => ON_SALE.includes(l.status)).length,
      saversAffected: savers.length,
      contact: profile ? { name: profile.contactName, phone: profile.contactPhone, email: profile.contactEmail } : null,
    };
  }

  /** R-SM-REC-02: everything about the batch stops in one transaction. Returns the recall's public id. */
  async send(s: Sender, dto: RecallDto, req: SellMoreRequest): Promise<string> {
    if (!dto.legalConfirmed) throw sellMoreError('DECLARATION_REQUIRED', 'Confirm that you are running this recall under your legal obligations.');
    const publicId = await this.tx.once(req, s.organisationId, 'recall.send', { by: s.by, ...dto }, async (tx, after) => {
      const b = await this.batch(tx, s, dto);
      // The stock before its listings: a listing being published right now is either seen here, or refused as recalled.
      await lockBatch(tx, this.stock, { organisationId: b.organisationId, productId: b.product.id, batchKey: b.key, siteIds: b.sites });
      const now = this.clock.now();
      const recall = await tx.sellMoreRecall.create({
        data: {
          organisationId: b.organisationId,
          productId: b.product.id,
          productName: b.product.name,
          batchNumber: b.batchNumber,
          batchKey: b.key,
          reason: dto.reason,
          instructions: dto.instructions,
          contactName: dto.contact.name,
          contactPhone: dto.contact.phone,
          contactEmail: dto.contact.email,
          initiatedBy: s.by,
          siteIds: s.sites ?? [],
          createdByUserId: s.userId,
          legalConfirmedAt: now,
          createdAt: now,
        },
      });

      // Every listing of the batch first, by id: an order being confirmed or bought waits for us, or we for it.
      const ids = (await this.batchListings(tx, b)).map((l) => l.id);
      for (const id of ids) await lockListing(tx, id);
      const inIds = { listingId: { in: ids } };
      const closedRequests = (await tx.sellMoreOrder.count({ where: { ...inIds, status: O.REQUESTED } })) + (await tx.sellMoreOffer.count({ where: { ...inIds, status: SellMoreOfferStatus.OPEN } }));
      let removedListings = 0;
      for (const id of ids) {
        const l = await lockListing(tx, id);
        if (!ON_SALE.includes(l.status)) continue;
        await this.listings.close(tx, after, l, L.REMOVED, 'RECALL', s.userId);
        removedListings++;
      }

      let cancelledOrders = 0;
      const recipients: { orderId: number; buyerOrganisationId: number; buyerSiteId: number }[] = [];
      const orders = await tx.sellMoreOrder.findMany({ where: { ...this.batchWhere(b), status: { in: [...UNDELIVERED, ...RECEIVED] } }, select: { id: true }, orderBy: { id: 'asc' } });
      for (const { id } of orders) {
        const o = await lockOrder(tx, id);
        if (UNDELIVERED.includes(o.status)) {
          await this.orders.cancelled(tx, after, o, { side: SellMoreSide.SELLER, userId: s.userId, reason: 'This batch has been recalled.' });
          cancelledOrders++;
        } else if (o.status === O.DELIVERED && !o.autoConfirmStoppedAt) {
          await tx.sellMoreOrder.update({ where: { id }, data: { autoConfirmStoppedAt: now } });
          after(() => this.live.emit([o.buyerOrganisationId, o.sellerOrganisationId], 'order.changed', { orderId: o.publicId, status: o.status }));
        }
        recipients.push({ orderId: o.id, buyerOrganisationId: o.buyerOrganisationId, buyerSiteId: o.buyerSiteId });
      }
      if (recipients.length) await tx.sellMoreRecallRecipient.createMany({ data: recipients.map((r) => ({ recallId: recall.id, ...r })) });
      const row = await tx.sellMoreRecall.update({ where: { id: recall.id }, data: { removedListings, closedRequests, cancelledOrders } });
      await this.alert(tx, row, recipients, 'sent');

      await adminAudit(tx, s.actor, {
        organisationId: b.organisationId,
        area: AuditArea.SELL_MORE,
        action: s.by === 'ADMIN' ? 'sell_more.recall_sent_by_saveful' : 'sell_more.recall_sent',
        entityType: 'SellMoreRecall',
        entityId: recall.id,
        entityLabel: `${b.product.name}, batch ${b.batchNumber}`,
        before: null,
        after: { batchNumber: b.batchNumber, siteIds: s.sites, removedListings, closedRequests, cancelledOrders, orders: recipients.length },
        reason: dto.reason,
        summary: `Recalled batch ${b.batchNumber}: ${removedListings} listings removed, ${cancelledOrders} orders cancelled, ${recipients.length} purchases alerted`,
      });
      after(() => this.live.emit([b.organisationId, ...recipients.map((r) => r.buyerOrganisationId)], 'recall.created', { recallId: recall.publicId }));
      return recall.publicId;
    });
    // Refunds and customer alerts of the Savers part have their own transactions; the job repeats it if this fails.
    const row = await this.prisma.sellMoreRecall.findUniqueOrThrow({ where: { publicId } });
    if (!row.saversCheckedAt) await this.recallOnSavers(row, s.actor);
    return publicId;
  }

  async update(s: Sender, publicId: string, dto: RecallUpdateDto, req: SellMoreRequest): Promise<void> {
    const text = cleanText(dto.text, { allowContact: true }) ?? '';
    await this.tx.once(req, s.organisationId, 'recall.update', { publicId, text }, async (tx, after) => {
      const recall = await tx.sellMoreRecall.findFirst({ where: { publicId, ...this.senderWhere(s) }, include: { recipients: true } });
      if (!recall) throw sellMoreError('NOT_FOUND');
      const update = await tx.sellMoreRecallUpdate.create({ data: { recallId: recall.id, text, createdByUserId: s.userId, createdAt: this.clock.now() } });
      await this.alert(tx, recall, recall.recipients, `update:${update.id}`, { update: text });
      after(() => this.live.emit([recall.organisationId, ...recall.recipients.map((r) => r.buyerOrganisationId)], 'recall.created', { recallId: publicId }));
      return publicId;
    });
  }

  // ─── Reading ─────────────────────────────────────────────────────────────

  async list(caller: SellMoreCaller, q: RecallsQueryDto) {
    const role = q.role ?? SellMoreSide.SELLER;
    const where = await this.where(caller, role);
    const p = pageOf(q);
    const total = await this.prisma.sellMoreRecall.count({ where });
    const rows = await this.prisma.sellMoreRecall.findMany({ where, include: RECALL_INCLUDE, orderBy: { id: 'desc' }, skip: p.skip, take: p.take });
    return paged(await Promise.all(rows.map((r) => this.view(r, role, caller))), total, p);
  }

  async get(caller: SellMoreCaller, publicId: string) {
    for (const role of [SellMoreSide.SELLER, SellMoreSide.BUYER]) {
      const where = await this.where(caller, role).catch(() => null);
      const r = where && (await this.prisma.sellMoreRecall.findFirst({ where: { AND: [where, { publicId }] }, include: RECALL_INCLUDE }));
      if (r) return this.view(r, role, caller);
    }
    throw sellMoreError('NOT_FOUND');
  }

  private async where(caller: SellMoreCaller, role: SellMoreSide): Promise<Prisma.SellMoreRecallWhereInput> {
    if (role === SellMoreSide.BUYER) {
      this.access.requireView(caller, 'BUYER');
      return { recipients: { some: this.mine(caller) } };
    }
    if (!caller.mayRecall) this.access.requireView(caller, 'SELLER');
    return { organisationId: caller.organisationId, ...(caller.reach === null ? {} : { OR: [{ siteIds: { isEmpty: true } }, { siteIds: { hasSome: caller.reach } }] }) };
  }

  /** The buyer's own purchases, at the sites this person works for. */
  private mine(caller: SellMoreCaller): Prisma.SellMoreRecallRecipientWhereInput {
    return { buyerOrganisationId: caller.organisationId, ...(caller.reach === null ? {} : { buyerSiteId: { in: caller.reach } }) };
  }

  private async view(r: RecallRow, role: SellMoreSide, caller: SellMoreCaller | null) {
    const seller = role === SellMoreSide.SELLER;
    // Each side sees the purchases of its own sites; Saveful sees them all.
    const rows = !caller ? r.recipients : r.recipients.filter((x) => (seller ? this.access.inReach(caller, x.order.sellerSiteId) : x.buyerOrganisationId === caller.organisationId && this.access.inReach(caller, x.buyerSiteId)));
    const names = await this.parties.load([r.organisationId, ...(seller ? rows.map((x) => x.buyerOrganisationId) : [])]);
    const sites = new Map((await this.prisma.site.findMany({ where: { id: { in: rows.map((x) => x.buyerSiteId) } }, select: { id: true, name: true, organisationName: true } })).map((s) => [s.id, s.name ?? s.organisationName]));
    const threads = new Map((await this.prisma.sellMoreThread.findMany({ where: { orderId: { in: rows.map((x) => x.orderId) } }, select: { orderId: true, publicId: true } })).map((t) => [t.orderId, t.publicId]));
    // Per business: done when each of its purchases is confirmed.
    const buyers = new Map<number, boolean>();
    for (const x of rows) buyers.set(x.buyerOrganisationId, (buyers.get(x.buyerOrganisationId) ?? true) && x.acknowledgedAt !== null);
    const waiting = rows.some((x) => !x.acknowledgedAt);
    const manages = caller !== null && caller.mayRecall;
    return {
      id: r.publicId,
      role,
      productName: r.productName,
      batchNumber: r.batchNumber,
      sellerName: names.get(r.organisationId)?.name ?? '',
      initiatedBy: r.initiatedBy,
      reason: r.reason,
      instructions: r.instructions,
      sentAt: r.createdAt.toISOString(),
      contact: { name: r.contactName, phone: r.contactPhone, email: r.contactEmail },
      acknowledged: { done: [...buyers.values()].filter(Boolean).length, total: buyers.size },
      purchases: rows.map((x) => ({
        orderId: x.order.publicId,
        reference: x.order.reference,
        quantity: orderedQuantity(x.order.format, x.order.quantity, x.order.units, x.order),
        detail: this.purchaseDetail(x.order, sites.get(x.buyerSiteId) ?? null),
        threadId: threads.get(x.orderId) ?? null,
        buyerName: seller ? (names.get(x.buyerOrganisationId)?.name ?? '') : null,
        acknowledgedAt: x.acknowledgedAt?.toISOString() ?? null,
      })),
      updates: r.updates.map((u) => ({ text: u.text, at: u.createdAt.toISOString() })),
      result: seller ? { listingsRemoved: r.removedListings, requestsClosed: r.closedRequests, ordersCancelled: r.cancelledOrders, savers: this.saversResult(r) } : null,
      actions: seller ? (manages ? ['ADD_UPDATE'] : []) : waiting && caller?.mayBuy ? ['ACKNOWLEDGE', 'MESSAGE'] : caller?.mayBuy ? ['MESSAGE'] : [],
    };
  }

  /** "Collected 16 Dec · Port Melbourne" (M17B). */
  private purchaseDetail(o: RecallRow['recipients'][number]['order'], site: string | null): string {
    const day = (d: Date) => dayMonth(localDateAt(o.buyerTimezone, d));
    const what = o.status === O.CANCELLED ? 'Cancelled, not delivered' : o.deliveredAt ? `${o.deliveryMethod === 'BUYER_COLLECTS' ? 'Collected' : 'Delivered'} ${day(o.deliveredAt)}` : o.completedAt ? `Received ${day(o.completedAt)}` : 'Received';
    return [what, site].filter(Boolean).join(' · ');
  }

  private saversResult(r: SellMoreRecall) {
    if (r.saversRecallId) return { state: 'RECALLED' as const, recallId: r.saversRecallId };
    if (r.saversCheckedAt) return { state: 'NOT_LISTED' as const, recallId: null };
    return { state: r.saversError ? ('RETRYING' as const) : ('PENDING' as const), recallId: null };
  }

  // ─── Buyer ───────────────────────────────────────────────────────────────

  /** "I've isolated the stock". Open to a suspended buyer too: safety comes first. */
  async acknowledge(caller: SellMoreCaller, publicId: string, req: SellMoreRequest) {
    this.access.requirePerson(caller, 'BUYER');
    await this.tx.once(req, caller.organisationId, 'recall.acknowledge', { publicId }, async (tx, after) => {
      const recall = await tx.sellMoreRecall.findFirst({ where: { publicId, recipients: { some: this.mine(caller) } } });
      if (!recall) throw sellMoreError('NOT_FOUND');
      await tx.sellMoreRecallRecipient.updateMany({ where: { recallId: recall.id, ...this.mine(caller), acknowledgedAt: null }, data: { acknowledgedAt: this.clock.now(), acknowledgedByUserId: caller.userId } });
      after(() => this.live.emit([recall.organisationId, caller.organisationId], 'recall.created', { recallId: publicId }));
      return publicId;
    });
    const r = await this.prisma.sellMoreRecall.findUniqueOrThrow({ where: { publicId }, include: RECALL_INCLUDE });
    return this.view(r, SellMoreSide.BUYER, caller);
  }

  // ─── Saveful ─────────────────────────────────────────────────────────────

  async adminList(q: AdminRecallsQueryDto) {
    const p = pageOf(q);
    const like = q.q ? { contains: q.q, mode: 'insensitive' as const } : null;
    const orgs = like ? await this.prisma.organisation.findMany({ where: { OR: [{ name: like }, { brandName: like }] }, select: { id: true }, take: 200 }) : [];
    const where: Prisma.SellMoreRecallWhereInput = like ? { OR: [{ productName: like }, { batchNumber: like }, { batchKey: { contains: batchKey(q.q ?? '') } }, { organisationId: { in: orgs.map((o) => o.id) } }] } : {};
    const total = await this.prisma.sellMoreRecall.count({ where });
    const rows = await this.prisma.sellMoreRecall.findMany({ where, include: RECALL_INCLUDE, orderBy: { id: 'desc' }, skip: p.skip, take: p.take });
    return paged(await Promise.all(rows.map((r) => this.adminView(r))), total, p);
  }

  async adminGet(publicId: string) {
    const r = await this.prisma.sellMoreRecall.findUnique({ where: { publicId }, include: RECALL_INCLUDE });
    if (!r) throw sellMoreError('NOT_FOUND');
    return this.adminView(r);
  }

  private async adminView(r: RecallRow) {
    return { ...(await this.view(r, SellMoreSide.SELLER, null)), organisationId: r.organisationId, actions: ['ADD_UPDATE'] };
  }

  async organisationOf(publicId: string): Promise<number> {
    const r = await this.prisma.sellMoreRecall.findUnique({ where: { publicId }, select: { organisationId: true } });
    if (!r) throw sellMoreError('NOT_FOUND');
    return r.organisationId;
  }

  // ─── Jobs ────────────────────────────────────────────────────────────────

  /** One reminder, 24 hours after the alert (R-SM-REC-05). */
  async remind(): Promise<void> {
    const before = new Date(this.clock.now().getTime() - 24 * HOUR_MS);
    const due = await this.prisma.sellMoreRecall.findMany({ where: { createdAt: { lte: before }, recipients: { some: { acknowledgedAt: null, remindedAt: null } } }, select: { id: true }, take: 200 });
    await this.jobs.each('Sell More recall reminder', due, ({ id }) =>
      this.tx.run(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "sell_more_recalls" WHERE "id" = ${id} FOR UPDATE`;
        const recall = await tx.sellMoreRecall.findUniqueOrThrow({ where: { id }, include: { recipients: { where: { acknowledgedAt: null, remindedAt: null } } } });
        if (!recall.recipients.length) return;
        await tx.sellMoreRecallRecipient.updateMany({ where: { id: { in: recall.recipients.map((r) => r.id) } }, data: { remindedAt: this.clock.now() } });
        await this.alert(tx, recall, recall.recipients, 'reminder', { reminder: true });
      }),
    );
  }

  /** The Savers part of recalls whose request stopped half-way or failed. */
  async catchUpSavers(): Promise<void> {
    const before = new Date(this.clock.now().getTime() - 5 * MINUTE_MS);
    const rows = await this.prisma.sellMoreRecall.findMany({ where: { saversCheckedAt: null, createdAt: { lte: before } }, orderBy: { id: 'asc' }, take: 50 });
    await this.jobs.each('Savers part of a Sell More recall', rows, (r) => this.recallOnSavers(r, { userId: r.createdByUserId, name: 'Saveful', email: '', ipAddress: null, userAgent: null }));
  }

  /** R-SM-REC-03: only the Savers listings of this batch, through the existing Savers recall. */
  private async recallOnSavers(r: SellMoreRecall, actor: ModuleSwitchActor): Promise<void> {
    const sites = r.siteIds.length ? r.siteIds : null;
    try {
      const product = await this.prisma.product.findUniqueOrThrow({ where: { id: r.productId }, select: { id: true, publicId: true, name: true } });
      const found = await this.saversListings(this.prisma, { organisationId: r.organisationId, product, key: r.batchKey, batchNumber: r.batchNumber, sites });
      const ids: string[] = [];
      for (const batchNumber of [...new Set(found.map((l) => l.batchNumber))]) {
        const done = await this.saversRecalls.recall(
          { organisationId: r.organisationId, batchNumber, listingIds: found.filter((l) => l.batchNumber === batchNumber).map((l) => l.id), reason: r.reason, instructions: r.instructions },
          { by: r.initiatedBy === 'ADMIN' ? 'ADMIN' : 'BUSINESS', userId: r.createdByUserId, reach: sites, actor },
        );
        ids.push(done.recallId);
      }
      await this.prisma.sellMoreRecall.update({ where: { id: r.id }, data: { saversCheckedAt: this.clock.now(), saversRecallId: ids.join(',') || null, saversError: null } });
    } catch (err) {
      this.logger.error(`Savers part of recall ${r.publicId} failed: ${(err as Error).message}`, (err as Error).stack);
      await this.prisma.sellMoreRecall.update({ where: { id: r.id }, data: { saversError: (err as Error).message.slice(0, 500) } });
    }
  }

  // ─── Shared ──────────────────────────────────────────────────────────────

  private async batch(db: PrismaService | Tx, s: Sender, dto: RecallBatchDto): Promise<Batch> {
    const product = await db.product.findFirst({ where: { publicId: dto.productId, organisationId: s.organisationId }, select: { id: true, publicId: true, name: true } });
    if (!product) throw sellMoreError('NOT_FOUND');
    const key = batchKey(dto.batchNumber);
    const at = s.sites === null ? {} : { siteId: { in: s.sites } };
    const lot = await db.stockLot.findFirst({ where: { organisationId: s.organisationId, productId: product.id, batchKey: key, ...at }, orderBy: { id: 'desc' }, select: { batchNumber: true } });
    const b: Batch = { organisationId: s.organisationId, product, key, batchNumber: lot?.batchNumber ?? dto.batchNumber, sites: s.sites };
    if (!lot && !(await db.sellMoreOrder.findFirst({ where: this.batchWhere(b), select: { id: true } }))) throw sellMoreError('NOT_FOUND', `We can’t find batch ${dto.batchNumber} of ${product.name}. Check the number on the stock.`);
    return b;
  }

  private batchWhere(b: Batch) {
    return { sellerOrganisationId: b.organisationId, productId: b.product.id, batchKey: b.key, ...(b.sites === null ? {} : { sellerSiteId: { in: b.sites } }) } satisfies Prisma.SellMoreOrderWhereInput;
  }

  /** Listings keep the batch as it was typed, so it is compared the same way everywhere. */
  private async batchListings(db: PrismaService | Tx, b: Batch): Promise<{ id: number; status: SellMoreListingStatus }[]> {
    const rows = await db.sellMoreListing.findMany({
      where: { organisationId: b.organisationId, productId: b.product.id, status: { not: L.DRAFT }, ...(b.sites === null ? {} : { siteId: { in: b.sites } }) },
      select: { id: true, status: true, batchNumber: true },
      orderBy: { id: 'asc' },
    });
    return rows.filter((l) => batchKey(l.batchNumber) === b.key);
  }

  /** Savers listings of the product, or made from this batch's leftovers (cartons have no product), that are not removed. */
  private async saversListings(db: PrismaService | Tx, b: Batch): Promise<{ id: number; batchNumber: string }[]> {
    const from = await db.sellMoreLeftover.findMany({ where: { saversListingId: { not: null }, listing: { organisationId: b.organisationId, productId: b.product.id } }, select: { saversListingId: true } });
    const rows = await db.saversListing.findMany({
      where: {
        organisationId: b.organisationId,
        batchNumber: { not: null },
        status: { not: SaversListingStatus.REMOVED },
        ...(b.sites === null ? {} : { siteId: { in: b.sites } }),
        OR: [{ productId: b.product.id }, { id: { in: from.flatMap((x) => (x.saversListingId === null ? [] : [x.saversListingId])) } }],
      },
      select: { id: true, batchNumber: true },
      orderBy: { id: 'asc' },
    });
    return rows.flatMap((l) => (l.batchNumber && batchKey(l.batchNumber) === b.key ? [{ id: l.id, batchNumber: l.batchNumber }] : []));
  }

  private senderWhere(s: Sender): Prisma.SellMoreRecallWhereInput {
    return { organisationId: s.organisationId, ...(s.sites === null ? {} : { siteIds: { hasSome: s.sites } }) };
  }

  /** One message per buying site. The seller is always named (R-SM-REC-04). */
  private async alert(tx: Tx, r: SellMoreRecall, recipients: { buyerOrganisationId: number; buyerSiteId: number }[], key: string, extra: { reminder?: boolean; update?: string } = {}): Promise<void> {
    const seller = (await this.parties.one(r.organisationId, tx)).name;
    const places = new Map(recipients.map((x) => [`${x.buyerOrganisationId}:${x.buyerSiteId}`, x]));
    for (const [place, x] of places) {
      await this.notices.add(tx, {
        type: 'SELL_MORE_RECALL',
        organisationId: x.buyerOrganisationId,
        siteId: x.buyerSiteId,
        dedupeKey: `recall:${r.publicId}:${key}:${place}`,
        data: { recallId: r.publicId, product: r.productName, batch: r.batchNumber, seller, instructions: r.instructions, ...extra },
      });
    }
  }
}
