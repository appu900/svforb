import { Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma, SellMoreFormatKey, SellMoreFormatStatus, SellMoreHoldStatus, SellMoreListingStatus, SellMorePauseReason, SellMoreStockHold } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ModuleSwitchService } from '../../marketplace-core/modules/module-switch.service';
import { SaversClock } from '../../savers/savers-clock';
import { BlockReason, SellMoreBusinessHooks } from '../access/business-hooks';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import { SellMoreLive } from '../common/live';
import { LISTING_INCLUDE, ListingRow, listingTerms, lockListing } from '../common/locks';
import { quantity } from '../common/packaging';
import { After, SellMoreTx, Tx } from '../common/sell-more-tx';
import { num } from '../common/views';
import { MINUTE_MS, SellMoreJobRegistry } from '../jobs/job-registry';
import { SellMoreNotices } from '../notices/notice.service';
import { sellMoreError } from '../sell-more.errors';
import { available, openStatus, pricePerKg, unsold, wholeLotStatus } from './listing-rules';

const S = SellMoreListingStatus;
/** On sale, or could be again. */
export const RUNNING: SellMoreListingStatus[] = [S.SCHEDULED, S.LIVE, S.PAUSED, S.SOLD_OUT];

export type CloseReason = 'END_DATE' | 'SELLER' | 'RECALL' | 'SAVEFUL';

/** Buying registers here, so ending or suspending also closes open requests and offers in the same transaction. */
export interface ListingClosedHandler {
  onListingClosed(tx: Tx, after: After, listing: ListingRow, reason: CloseReason | 'SUSPENDED'): Promise<void>;
}

/**
 * The only code that changes a listing's status or stock numbers after publishing. Every method expects the listing row to be
 * locked by the caller's transaction and returns the row as it is afterwards.
 */
@Injectable()
export class SellMoreListingLifecycle implements OnModuleInit {
  private readonly closedHandlers: ListingClosedHandler[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: SellMoreTx,
    private readonly access: SellMoreAccessService,
    private readonly hooks: SellMoreBusinessHooks,
    private readonly switches: ModuleSwitchService,
    private readonly notices: SellMoreNotices,
    private readonly live: SellMoreLive,
    private readonly jobs: SellMoreJobRegistry,
    private readonly clock: SaversClock,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: 'listings.timers', everyMs: MINUTE_MS, run: () => this.sweep() });
    this.hooks.register({
      onBlocked: (tx, after, e) => this.pauseAll(tx, after, e),
      onUnblocked: (tx, after, e) => this.resumeAll(tx, after, e),
    });
    this.switches.registerSellMoreSwitchedOffHandler({
      onSellMoreSwitchedOff: (tx, e) => this.hooks.blocked(tx, (f) => e.afterCommit.push(f), { organisationId: e.organisationId, reason: 'MODULE_OFF', actorUserId: e.actor.userId }),
      onSellMoreSwitchedOn: (tx, e) => this.hooks.unblocked(tx, (f) => e.afterCommit.push(f), { organisationId: e.organisationId, reason: 'MODULE_OFF', actorUserId: e.actor.userId }),
    });
  }

  registerClosedHandler(handler: ListingClosedHandler): void {
    this.closedHandlers.push(handler);
  }

  // ─── Stock ───────────────────────────────────────────────────────────────

  /** Sets units aside for a request or offer. The caller has checked the quantity against the locked row. */
  async hold(tx: Tx, after: After, l: ListingRow, units: number, committed = false): Promise<SellMoreStockHold> {
    if (units < 1 || units > available(l)) throw sellMoreError('INSUFFICIENT_STOCK', null, { available: quantity(available(l), l) });
    const hold = await tx.sellMoreStockHold.create({ data: { listingId: l.id, units, committed } });
    await tx.sellMoreListing.update({ where: { id: l.id }, data: { heldUnits: { increment: units } } });
    await this.refresh(tx, after, l.id, null);
    return hold;
  }

  /** Declined, expired, withdrawn or cancelled: the units are free again. Doing it twice changes nothing. */
  async release(tx: Tx, after: After, listingId: number, holdId: number, actorUserId: number | null): Promise<void> {
    const hold = await tx.sellMoreStockHold.findUniqueOrThrow({ where: { id: holdId } });
    const done = await tx.sellMoreStockHold.updateMany({ where: { id: holdId, status: SellMoreHoldStatus.ACTIVE }, data: { status: SellMoreHoldStatus.RELEASED } });
    if (!done.count) return;
    await tx.sellMoreListing.update({ where: { id: listingId }, data: { heldUnits: { decrement: hold.units } } });
    await this.refresh(tx, after, listingId, actorUserId);
  }

  /** Both sides agree: the units count as sold for the whole-lot price. */
  async commit(tx: Tx, after: After, listingId: number, holdId: number, actorUserId: number | null): Promise<void> {
    await tx.sellMoreStockHold.update({ where: { id: holdId }, data: { committed: true } });
    await this.refresh(tx, after, listingId, actorUserId);
  }

  /** The delivery is settled: accepted units are sold, the rest is off the listing until the seller checks it. */
  async settle(tx: Tx, after: After, listingId: number, holdId: number, acceptedUnits: number, actorUserId: number | null): Promise<void> {
    const hold = await tx.sellMoreStockHold.findUniqueOrThrow({ where: { id: holdId } });
    const done = await tx.sellMoreStockHold.updateMany({ where: { id: holdId, status: SellMoreHoldStatus.ACTIVE }, data: { status: acceptedUnits > 0 ? SellMoreHoldStatus.SOLD : SellMoreHoldStatus.RELEASED } });
    if (!done.count) throw sellMoreError('WRONG_STATUS');
    await tx.sellMoreListing.update({
      where: { id: listingId },
      data: { heldUnits: { decrement: hold.units }, soldUnits: { increment: acceptedUnits }, withdrawnUnits: { increment: hold.units - acceptedUnits } },
    });
    await this.refresh(tx, after, listingId, actorUserId);
  }

  /**
   * `onStockChanged` of the milestone: works out sold out, back on sale, scheduled, ended and "Price needed" again after any
   * change to stock, prices or dates. The only place that sets them.
   */
  async refresh(tx: Tx, after: After, listingId: number, actorUserId: number | null): Promise<ListingRow> {
    let l = await lockListing(tx, listingId);
    if (!RUNNING.includes(l.status)) return l;
    const now = this.clock.now();
    const terms = listingTerms(l);

    const whole = l.formats.find((f) => f.format === SellMoreFormatKey.WHOLE_LOT && f.enabled);
    if (whole) {
      const status = wholeLotStatus(terms, whole.pricedUnits);
      if (status !== whole.status) {
        await tx.sellMoreListingFormat.update({ where: { id: whole.id }, data: { status } });
        whole.status = status;
        await this.event(tx, l.id, status === SellMoreFormatStatus.PRICE_NEEDED ? 'WHOLE_LOT_WITHDRAWN' : 'WHOLE_LOT_BACK', actorUserId);
        if (status === SellMoreFormatStatus.PRICE_NEEDED) {
          await this.notices.add(tx, {
            type: 'SELL_MORE_WHOLE_LOT_PRICE_NEEDED',
            organisationId: l.organisationId,
            siteId: l.siteId,
            dedupeKey: `price-needed:${l.publicId}:${unsold(terms)}`,
            data: { listingId: l.publicId, title: l.title, left: quantity(unsold(terms), l).label },
          });
        }
      }
    }

    const next = openStatus(l, now);
    if (next === S.ENDED) return this.close(tx, after, l, S.ENDED, 'END_DATE', actorUserId);
    const status = l.status === S.PAUSED ? S.PAUSED : next;
    const pricePerKgMinor = pricePerKg(terms, num(l.netWeightKg));
    if (status !== l.status || pricePerKgMinor !== l.pricePerKgMinor) {
      if (status !== l.status) await this.event(tx, l.id, status, actorUserId);
      l = await tx.sellMoreListing.update({ where: { id: l.id }, data: { status, pricePerKgMinor }, include: LISTING_INCLUDE });
    }
    this.changed(after, l);
    return l;
  }

  // ─── Status ──────────────────────────────────────────────────────────────

  async pause(tx: Tx, after: After, l: ListingRow, reason: SellMorePauseReason, actorUserId: number | null): Promise<ListingRow> {
    const row = await tx.sellMoreListing.update({ where: { id: l.id }, data: { status: S.PAUSED, pauseReason: reason, version: { increment: 1 } }, include: LISTING_INCLUDE });
    await this.event(tx, l.id, 'PAUSED', actorUserId, { reason });
    this.changed(after, row);
    return row;
  }

  async resume(tx: Tx, after: After, l: ListingRow, actorUserId: number | null): Promise<ListingRow> {
    await tx.sellMoreListing.update({ where: { id: l.id }, data: { status: S.LIVE, pauseReason: null, version: { increment: 1 } } });
    await this.event(tx, l.id, 'RESUMED', actorUserId);
    return this.refresh(tx, after, l.id, actorUserId);
  }

  /** Ends or removes a listing and closes what is still open on it. Confirmed orders carry on (R-SM-LST-15). */
  async close(tx: Tx, after: After, l: ListingRow, status: typeof S.ENDED | typeof S.REMOVED, reason: CloseReason, actorUserId: number | null): Promise<ListingRow> {
    if (l.status === S.ENDED || l.status === S.REMOVED) return l;
    // First the status, so that freeing the held stock below can't put the listing back on sale.
    await tx.sellMoreListing.update({ where: { id: l.id }, data: { status, pauseReason: null, endedAt: this.clock.now(), version: { increment: 1 } } });
    await this.event(tx, l.id, status, actorUserId, { reason });
    for (const h of this.closedHandlers) await h.onListingClosed(tx, after, l, reason);
    const row = await lockListing(tx, l.id);
    if (reason === 'END_DATE' || reason === 'SELLER') {
      const left = available(row);
      await this.notices.add(tx, {
        type: 'SELL_MORE_LISTING_ENDED',
        organisationId: l.organisationId,
        siteId: l.siteId,
        dedupeKey: `ended:${l.publicId}`,
        data: { listingId: l.publicId, title: l.title, left: left > 0 ? quantity(left, l).label : null },
      });
    }
    this.changed(after, row);
    return row;
  }

  event(tx: Tx, listingId: number, type: string, actorUserId: number | null, data?: Prisma.InputJsonObject): Promise<unknown> {
    return tx.sellMoreListingEvent.create({ data: { listingId, type, actorUserId, ...(data ? { data } : {}) } });
  }

  // ─── Timers and blocked businesses ───────────────────────────────────────

  async sweep(): Promise<void> {
    const now = this.clock.now();
    const rows = await this.prisma.sellMoreListing.findMany({
      where: { OR: [{ status: S.SCHEDULED, startsAt: { lte: now } }, { status: { in: RUNNING }, endsAt: { lte: now } }] },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 500,
    });
    await this.jobs.each('Sell More listing timer', rows, ({ id }) => this.tx.run((tx, after) => this.refresh(tx, after, id, null)));
  }

  private async pauseAll(tx: Tx, after: After, e: { organisationId: number; reason: BlockReason; actorUserId: number | null }): Promise<void> {
    const rows = await tx.sellMoreListing.findMany({ where: { organisationId: e.organisationId, status: { in: RUNNING } }, select: { id: true }, orderBy: { id: 'asc' } });
    let paused = 0;
    for (const { id } of rows) {
      let l = await lockListing(tx, id);
      if (!RUNNING.includes(l.status)) continue;
      if (l.status !== S.PAUSED) {
        l = await this.pause(tx, after, l, e.reason, e.actorUserId);
        paused++;
      }
      if (e.reason === 'SUSPENDED') for (const h of this.closedHandlers) await h.onListingClosed(tx, after, l, 'SUSPENDED');
    }
    if (paused && e.reason === 'FEES_OVERDUE') {
      await this.notices.add(tx, { type: 'SELL_MORE_LISTINGS_PAUSED', organisationId: e.organisationId, siteId: null, dedupeKey: `paused:${e.organisationId}:${this.clock.now().toISOString()}`, data: { count: paused } });
    }
  }

  /** Only listings paused for that reason come back, and only when nothing else blocks the business. */
  private async resumeAll(tx: Tx, after: After, e: { organisationId: number; reason: BlockReason; actorUserId: number | null }): Promise<void> {
    const rows = await tx.sellMoreListing.findMany({ where: { organisationId: e.organisationId, status: S.PAUSED, pauseReason: e.reason }, select: { id: true }, orderBy: { id: 'asc' } });
    if (!rows.length) return;
    const b = await this.access.business(e.organisationId, tx);
    const blocker = this.access.sellBlocker(b);
    const other: SellMorePauseReason | null = blocker === 'MODULE_OFF' ? SellMorePauseReason.MODULE_OFF : blocker ? SellMorePauseReason.SUSPENDED : b.profile?.feesBlockedAt ? SellMorePauseReason.FEES_OVERDUE : null;
    for (const { id } of rows) {
      const l = await lockListing(tx, id);
      if (l.status !== S.PAUSED || l.pauseReason !== e.reason) continue;
      if (other === null) await this.resume(tx, after, l, e.actorUserId);
      else if (other !== e.reason) await tx.sellMoreListing.update({ where: { id }, data: { pauseReason: other } });
    }
  }

  private changed(after: After, l: ListingRow): void {
    after(() => this.live.emit(l.organisationId, 'listing.changed', { listingId: l.publicId, status: l.status }));
  }
}
