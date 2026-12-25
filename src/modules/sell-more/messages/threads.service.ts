import { Injectable } from '@nestjs/common';
import { EnterpriseRole, OrgRole, Prisma, SellMoreBuyerAction, SellMoreListingStatus, SellMoreMessage, SellMoreSide, SellMoreThreadKind } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SaversClock } from '../../savers/savers-clock';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { MessageDto, QuestionDto, ThreadsQueryDto } from '../buying/buying.dto';
import { SellMoreBuyingRules } from '../buying/buying-rules.service';
import { SellMoreLive } from '../common/live';
import { pageOf, paged } from '../common/paging';
import { SellMoreRequest } from '../common/sell-more-request';
import { After, SellMoreTx, Tx } from '../common/sell-more-tx';
import { cleanText } from '../common/text-guard';
import { SellMoreMarketService } from '../market/market.service';
import { BusinessInfo, Party, SellMoreParties, party, partyName } from '../market/party.service';
import { SellMoreNotices } from '../notices/notice.service';
import { sellerPartyOf } from '../orders/order-lifecycle.service';
import { sellMoreError } from '../sell-more.errors';

const PAGE = 50;
const NOTICE_GROUP_MS = 15 * 60_000;

const INCLUDE = {
  listing: { select: { publicId: true, title: true, status: true, organisationId: true, siteId: true, hideSellerName: true, hiddenDescription: true, site: { select: { address: true, state: true } } } },
  order: { select: { publicId: true, reference: true, title: true, confirmedAt: true, sellerNameHidden: true, sellerDescription: true, buyerSite: { select: { address: true, state: true } } } },
} satisfies Prisma.SellMoreThreadInclude;
type ThreadRow = Prisma.SellMoreThreadGetPayload<{ include: typeof INCLUDE }>;

/** Questions about a listing and messages about an order (M09, M12, M14; R-SM-BUY-10/11). */
@Injectable()
export class SellMoreThreadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly rules: SellMoreBuyingRules,
    private readonly market: SellMoreMarketService,
    private readonly parties: SellMoreParties,
    private readonly notices: SellMoreNotices,
    private readonly live: SellMoreLive,
    private readonly tx: SellMoreTx,
    private readonly clock: SaversClock,
  ) {}

  async list(caller: SellMoreCaller, q: ThreadsQueryDto) {
    this.access.requireView(caller, q.role);
    const siteId = await this.access.siteFilter(caller, q.siteId);
    const seller = q.role === SellMoreSide.SELLER;
    const where: Prisma.SellMoreThreadWhereInput = {
      ...(seller ? { sellerOrganisationId: caller.organisationId, ...(siteId !== undefined ? { sellerSiteId: siteId } : {}) } : { buyerOrganisationId: caller.organisationId, ...(siteId !== undefined ? { buyerSiteId: siteId } : {}) }),
      ...(q.kind ? { kind: q.kind } : {}),
      lastMessageAt: { not: null },
    };
    const p = pageOf(q);
    const [total, rows] = await Promise.all([this.prisma.sellMoreThread.count({ where }), this.prisma.sellMoreThread.findMany({ where, include: INCLUDE, orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }], skip: p.skip, take: p.take })]);
    const names = await this.parties.load(rows.map((t) => (seller ? t.buyerOrganisationId : t.sellerOrganisationId)));
    const view = async (t: ThreadRow) => {
      const [last] = await this.prisma.sellMoreMessage.findMany({ where: { threadId: t.id }, orderBy: { id: 'desc' }, take: 1 });
      const other = await this.other(t, q.role, names.get(seller ? t.buyerOrganisationId : t.sellerOrganisationId));
      return { ...(await this.head(caller, t, q.role, other)), lastMessage: last ? (await this.messages(caller, t, q.role, other, [last]))[0] : null, messages: [] };
    };
    const views: Awaited<ReturnType<typeof view>>[] = [];
    for (const t of rows) views.push(await view(t));
    return paged(views, total, p);
  }

  async get(caller: SellMoreCaller, publicId: string, before?: string) {
    const { t, side } = await this.find(caller, publicId, false);
    const from = before ? await this.prisma.sellMoreMessage.findFirst({ where: { publicId: before, threadId: t.id }, select: { id: true } }) : null;
    if (before && !from) throw sellMoreError('NOT_FOUND');
    const rows = await this.prisma.sellMoreMessage.findMany({ where: { threadId: t.id, ...(from ? { id: { lt: from.id } } : {}) }, orderBy: { id: 'desc' }, take: PAGE + 1 });
    const info = await this.parties.one(side === SellMoreSide.SELLER ? t.buyerOrganisationId : t.sellerOrganisationId);
    const other = await this.other(t, side, info);
    // Oldest first, as a conversation is read.
    const messages = await this.messages(caller, t, side, other, rows.slice(0, PAGE).reverse());
    return { ...(await this.head(caller, t, side, other)), lastMessage: before ? null : (messages[messages.length - 1] ?? null), messages, hasMore: rows.length > PAGE };
  }

  /** M12 "Ask a question": opens the conversation, or adds to it. */
  async ask(caller: SellMoreCaller, listingPublicId: string, dto: QuestionDto, req: SellMoreRequest) {
    const { id } = await this.rules.find(caller, listingPublicId);
    const threadId = await this.tx.once(req, caller.organisationId, 'thread.question', { listingPublicId, ...dto }, async (tx, after) => {
      await this.rules.lockBuyer(tx, caller.organisationId);
      const shopper = await this.market.shopper(caller, dto.siteId, tx);
      const l = await this.market.load(shopper, listingPublicId, tx);
      if (!l.buyersCan.includes(SellMoreBuyerAction.QUESTION)) throw sellMoreError('NOT_AVAILABLE', 'The seller doesn’t take questions on this listing.');
      const thread = await this.open(tx, { listingId: id, sellerOrganisationId: l.organisationId, sellerSiteId: l.siteId, buyerOrganisationId: caller.organisationId, buyerSiteId: dto.siteId });
      const t = await tx.sellMoreThread.findUniqueOrThrow({ where: { id: thread.id }, include: INCLUDE });
      await this.add(tx, after, t, SellMoreSide.BUYER, caller.userId, dto.text);
      return t.publicId;
    });
    return this.get(caller, threadId);
  }

  async send(caller: SellMoreCaller, publicId: string, dto: MessageDto, req: SellMoreRequest) {
    const { t, side } = await this.find(caller, publicId, true);
    if (!this.canReply(t)) throw sellMoreError('NOT_AVAILABLE', 'This listing was removed, so the conversation is closed.');
    // A suspended business can't start new contact, but it can still finish its confirmed orders.
    if (!t.order?.confirmedAt) {
      if (side === SellMoreSide.BUYER) await this.access.requireBuyer(caller.organisationId);
      else await this.access.requireSeller(caller.organisationId);
    }
    await this.tx.once(req, caller.organisationId, 'thread.message', { publicId, ...dto }, async (tx, after) => {
      await tx.$queryRaw`SELECT "id" FROM "sell_more_threads" WHERE "id" = ${t.id} FOR UPDATE`;
      const row = await tx.sellMoreThread.findUniqueOrThrow({ where: { id: t.id }, include: INCLUDE });
      await this.add(tx, after, row, side, caller.userId, dto.text);
      return publicId;
    });
    return this.get(caller, publicId);
  }

  async read(caller: SellMoreCaller, publicId: string): Promise<void> {
    const { t, side } = await this.find(caller, publicId, false);
    if (caller.viewOnly) return;
    const now = this.clock.now();
    await this.prisma.sellMoreThread.update({ where: { id: t.id }, data: side === SellMoreSide.SELLER ? { sellerReadAt: now } : { buyerReadAt: now } });
  }

  /** The one conversation of a buying business about a listing. Offers open it too, so either side can write. */
  async open(tx: Tx, x: { listingId: number; sellerOrganisationId: number; sellerSiteId: number; buyerOrganisationId: number; buyerSiteId: number }): Promise<{ id: number; publicId: string }> {
    const found = await tx.sellMoreThread.findFirst({ where: { kind: SellMoreThreadKind.LISTING, listingId: x.listingId, buyerOrganisationId: x.buyerOrganisationId }, select: { id: true, publicId: true } });
    return found ?? tx.sellMoreThread.create({ data: { kind: SellMoreThreadKind.LISTING, ...x }, select: { id: true, publicId: true } });
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private async add(tx: Tx, after: After, t: ThreadRow, side: SellMoreSide, userId: number, raw: string): Promise<void> {
    const confirmed = Boolean(t.order?.confirmedAt);
    const text = confirmed
      ? cleanText(raw, { allowContact: true })
      : side === SellMoreSide.SELLER
        ? await this.rules.sellerText(tx, { organisationId: t.listing.organisationId, siteId: t.listing.siteId, hideSellerName: t.order ? t.order.sellerNameHidden : t.listing.hideSellerName }, raw)
        : cleanText(raw);
    if (!text) throw sellMoreError('WRONG_STATUS', 'Write a message first.');
    const now = this.clock.now();
    await tx.sellMoreMessage.create({ data: { threadId: t.id, side, userId, text, createdAt: now } });
    await tx.sellMoreThread.update({ where: { id: t.id }, data: { lastMessageAt: now, lastMessageSide: side, ...(side === SellMoreSide.SELLER ? { sellerReadAt: now } : { buyerReadAt: now }) } });
    const toSeller = side === SellMoreSide.BUYER;
    const sender = await this.other(t, toSeller ? SellMoreSide.SELLER : SellMoreSide.BUYER, await this.parties.one(toSeller ? t.buyerOrganisationId : t.sellerOrganisationId, tx), tx);
    // Several messages in a row become one notice.
    await this.notices.add(tx, {
      type: 'SELL_MORE_MESSAGE',
      organisationId: toSeller ? t.sellerOrganisationId : t.buyerOrganisationId,
      siteId: toSeller ? t.sellerSiteId : t.buyerSiteId,
      audience: toSeller ? SellMoreSide.SELLER : SellMoreSide.BUYER,
      dedupeKey: `message:${t.publicId}:${side}:${Math.floor(now.getTime() / NOTICE_GROUP_MS)}`,
      data: { threadId: t.publicId, title: t.order?.title ?? t.listing.title, other: partyName(sender) },
    });
    after(() => this.live.emit([t.sellerOrganisationId, t.buyerOrganisationId], 'thread.message', { threadId: t.publicId }));
  }

  private async find(caller: SellMoreCaller, publicId: string, act: boolean): Promise<{ t: ThreadRow; side: SellMoreSide }> {
    const t = await this.prisma.sellMoreThread.findUnique({ where: { publicId }, include: INCLUDE });
    const side = t?.sellerOrganisationId === caller.organisationId ? SellMoreSide.SELLER : t?.buyerOrganisationId === caller.organisationId ? SellMoreSide.BUYER : null;
    if (!t || !side || !this.access.inReach(caller, side === SellMoreSide.SELLER ? t.sellerSiteId : t.buyerSiteId)) throw sellMoreError('NOT_FOUND');
    if (act) this.access.requirePerson(caller, side);
    else this.access.requireView(caller, side);
    return { t, side };
  }

  private canReply(t: ThreadRow): boolean {
    return t.kind === SellMoreThreadKind.ORDER || t.listing.status !== SellMoreListingStatus.REMOVED;
  }

  /** The other business as this side may know it. */
  private async other(t: ThreadRow, side: SellMoreSide, info: BusinessInfo | undefined, db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<Party> {
    if (side === SellMoreSide.BUYER) return t.order ? sellerPartyOf(t.order, info, t.listing.site) : party(info, t.listing.site, { hidden: t.listing.hideSellerName, description: t.listing.hiddenDescription });
    const site = t.order?.buyerSite ?? (await db.site.findUnique({ where: { id: t.buyerSiteId }, select: { address: true, state: true } }));
    return party(info, site);
  }

  private async head(caller: SellMoreCaller, t: ThreadRow, side: SellMoreSide, other: Party) {
    const readAt = side === SellMoreSide.SELLER ? t.sellerReadAt : t.buyerReadAt;
    const unread = await this.prisma.sellMoreMessage.count({ where: { threadId: t.id, side: { not: side }, ...(readAt ? { createdAt: { gt: readAt } } : {}) } });
    const mayAct = side === SellMoreSide.SELLER ? caller.maySell : caller.mayBuy;
    return {
      id: t.publicId,
      kind: t.kind,
      role: side,
      title: t.order?.title ?? t.listing.title,
      reference: t.order?.reference ?? null,
      listingId: t.listing.publicId,
      orderId: t.order?.publicId ?? null,
      other,
      unread,
      lastMessageAt: t.lastMessageAt?.toISOString() ?? null,
      actions: mayAct && this.canReply(t) ? ['REPLY'] : [],
    };
  }

  /** People see the business (or its hidden description) and the person's role, never a personal name (R-SM-BUY-10). */
  private async messages(caller: SellMoreCaller, t: ThreadRow, side: SellMoreSide, other: Party, rows: SellMoreMessage[]) {
    const members = await this.prisma.orgMemeberShip.findMany({ where: { userId: { in: [...new Set(rows.map((m) => m.userId))] }, organisationId: { in: [t.sellerOrganisationId, t.buyerOrganisationId] } }, select: { userId: true, organisationId: true, orgRole: true, enterpriseRole: true, user: { select: { firstName: true } } } });
    return rows.map((m) => {
      const ours = m.side === side;
      const org = m.side === SellMoreSide.SELLER ? t.sellerOrganisationId : t.buyerOrganisationId;
      const member = members.find((x) => x.userId === m.userId && x.organisationId === org);
      const role = member && (member.enterpriseRole ? member.enterpriseRole === EnterpriseRole.SUPER_ADMIN : member.orgRole === OrgRole.SUPER_ADMIN || member.orgRole === OrgRole.ORG_ADMIN) ? 'Head office' : 'Team member';
      return {
        id: m.publicId,
        mine: ours,
        senderLabel: ours ? (m.userId === caller.userId ? 'You' : `${member?.user.firstName ?? 'Colleague'} · ${role}`) : `${partyName(other)} · ${role}`,
        text: m.text,
        at: m.createdAt.toISOString(),
      };
    });
  }
}
