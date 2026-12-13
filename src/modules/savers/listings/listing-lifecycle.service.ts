import { Inject, Injectable, Logger } from '@nestjs/common';
import { SaversListingStatus, StockMovementType } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { SAVERS_BUSINESS_NOTIFIER, SaversBusinessNotifier } from '../notifications/savers-business-notifier';
import { SaversClock } from '../savers-clock';
import { remaining } from './listing.rules';
import { EXPIRING_NOTICE_BEFORE_MS, LISTING_SWEEP_BATCH } from './listings.constants';
import { AfterCommit, LISTING_EVENT, ListingsService, runAfter } from './listings.service';

/** Statuses that end at collectionEnd (DRAFT never does; final ones already have). */
const ENDABLE: SaversListingStatus[] = [
  SaversListingStatus.SCHEDULED,
  SaversListingStatus.LIVE,
  SaversListingStatus.PAUSED,
  SaversListingStatus.SOLD_OUT,
];

export interface SweepResult {
  wentLive: number;
  ended: number;
  noticesSent: number;
}

/**
 * Time-driven listing transitions (R-LST-20/21). Each step locks the row and re-checks status and time, so a job
 * that runs twice, late, or after a manual change does nothing wrong. The sweep repeats all three for rows whose
 * delayed job was missed.
 */
@Injectable()
export class ListingLifecycleService {
  private readonly logger = new Logger(ListingLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly listings: ListingsService,
    private readonly markets: MarketSettingsService,
    @Inject(SAVERS_BUSINESS_NOTIFIER) private readonly notifier: SaversBusinessNotifier,
    private readonly clock: SaversClock,
  ) {}

  /** SCHEDULED → LIVE (or SOLD_OUT) at availableFrom. */
  async goLive(listingId: number): Promise<boolean> {
    const now = this.clock.now();
    const after: AfterCommit = [];
    const changed = await this.prisma.$transaction(async (tx) => {
      const l = await this.listings.lock(tx, listingId).catch(() => null);
      if (!l || l.status !== SaversListingStatus.SCHEDULED || l.availableFrom > now) return false;
      if (l.collectionEnd <= now) return false; // end() handles it
      const status = remaining(l) > 0 ? SaversListingStatus.LIVE : SaversListingStatus.SOLD_OUT;
      const firstLive = l.firstLiveAt === null;
      const updated = await tx.saversListing.update({
        where: { id: l.id },
        data: { status, ...(firstLive ? { firstLiveAt: now } : {}) },
      });
      await this.listings.event(tx, l.id, LISTING_EVENT.WENT_LIVE, null, { status: l.status }, { status });
      if (firstLive) await this.listings.publishedEvent(tx, updated, now);
      this.listings.emitAfter(after, updated);
      return true;
    });
    await runAfter(after, this.logger);
    return changed;
  }

  /** Any non-final, published listing → ENDED at collectionEnd; unsold units go back to "not listed". */
  async end(listingId: number): Promise<boolean> {
    const now = this.clock.now();
    const after: AfterCommit = [];
    const changed = await this.prisma.$transaction(async (tx) => {
      const l = await this.listings.lock(tx, listingId).catch(() => null);
      if (!l || !ENDABLE.includes(l.status) || l.collectionEnd > now) return false;
      const updated = await tx.saversListing.update({
        where: { id: l.id },
        data: { status: SaversListingStatus.ENDED, pausedReason: null, endedAt: now },
      });
      // Reserved units stay with their checkout until it converts or expires (S7); only free units are released.
      await this.listings.releaseStock(tx, l, remaining(l), StockMovementType.WITHDRAWN, null);
      await this.listings.event(tx, l.id, LISTING_EVENT.ENDED, null, { status: l.status }, { status: updated.status, remaining: remaining(l) });
      this.listings.emitAfter(after, updated);
      return true;
    });
    await runAfter(after, this.logger);
    return changed;
  }

  /** R-LST-21: once, 30 minutes before collectionEnd, when the listing is LIVE with food left. */
  async expiringNotice(listingId: number): Promise<boolean> {
    const now = this.clock.now();
    const claimed = await this.prisma.$transaction(async (tx) => {
      const l = await this.listings.lock(tx, listingId).catch(() => null);
      if (!l || l.status !== SaversListingStatus.LIVE || l.expiringNotifiedAt !== null) return null;
      const msLeft = l.collectionEnd.getTime() - now.getTime();
      if (msLeft <= 0 || msLeft > EXPIRING_NOTICE_BEFORE_MS || remaining(l) === 0) return null;
      return tx.saversListing.update({ where: { id: l.id }, data: { expiringNotifiedAt: now } });
    });
    if (!claimed) return false;
    const site = await this.prisma.site.findUnique({ where: { id: claimed.siteId }, select: { timezone: true } });
    const timezone =
      site?.timezone ?? (await this.markets.marketForSite(claimed.siteId).catch(() => null))?.timezoneDefault ?? 'UTC';
    await this.notifier.listingExpiring({
      organisationId: claimed.organisationId,
      siteId: claimed.siteId,
      listingId: claimed.publicId,
      name: claimed.name,
      remaining: remaining(claimed),
      collectionEnd: claimed.collectionEnd,
      timezone,
    });
    return true;
  }

  /** R-LST-20: repairs missed transitions. Safe to run at any time and in parallel with the jobs. */
  async sweep(): Promise<SweepResult> {
    const now = this.clock.now();
    const ids = (rows: { id: number }[]) => rows.map((r) => r.id);
    const [toLive, toEnd, toNotify] = await Promise.all([
      this.prisma.saversListing.findMany({
        where: { status: SaversListingStatus.SCHEDULED, availableFrom: { lte: now }, collectionEnd: { gt: now } },
        select: { id: true },
        orderBy: { availableFrom: 'asc' },
        take: LISTING_SWEEP_BATCH,
      }),
      this.prisma.saversListing.findMany({
        where: { status: { in: ENDABLE }, collectionEnd: { lte: now } },
        select: { id: true },
        orderBy: { collectionEnd: 'asc' },
        take: LISTING_SWEEP_BATCH,
      }),
      this.prisma.saversListing.findMany({
        where: {
          status: SaversListingStatus.LIVE,
          expiringNotifiedAt: null,
          collectionEnd: { gt: now, lte: new Date(now.getTime() + EXPIRING_NOTICE_BEFORE_MS) },
        },
        select: { id: true },
        take: LISTING_SWEEP_BATCH,
      }),
    ]);
    const result: SweepResult = { wentLive: 0, ended: 0, noticesSent: 0 };
    for (const id of ids(toLive)) if (await this.safely(() => this.goLive(id))) result.wentLive++;
    for (const id of ids(toEnd)) if (await this.safely(() => this.end(id))) result.ended++;
    for (const id of ids(toNotify)) if (await this.safely(() => this.expiringNotice(id))) result.noticesSent++;
    if (result.wentLive || result.ended || result.noticesSent) {
      this.logger.log(`Savers listing sweep: ${JSON.stringify(result)}`);
    }
    return result;
  }

  /** One bad row must not stop the sweep. */
  private async safely(step: () => Promise<boolean>): Promise<boolean> {
    try {
      return await step();
    } catch (err) {
      this.logger.error(`Savers listing sweep step failed: ${(err as Error).message}`);
      return false;
    }
  }
}
