import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PauseReason, Prisma, SaversListingStatus } from '@prisma/client';
import { ModuleSwitchService, SaversSwitchedOffHandler } from '../../marketplace-core/modules/module-switch.service';
import { ListingsService } from './listings.service';

/** Listings that are (or will be) on sale at a site. PAUSED ones with a weaker reason are re-paused as MODULE_OFF. */
const AFFECTED: readonly SaversListingStatus[] = [
  SaversListingStatus.LIVE,
  SaversListingStatus.SCHEDULED,
  SaversListingStatus.SOLD_OUT,
  SaversListingStatus.PAUSED,
];

/**
 * R-MOD-04: when Savers stops being in effect at sites, their listings are hidden at once (PAUSED, reason MODULE_OFF)
 * inside the same transaction as the switch. Paid orders are not touched: they are still collected, or the business
 * cancels and refunds them. Listings stay paused when Savers comes back on; the business resumes them.
 */
@Injectable()
export class SaversModuleOffHandler implements SaversSwitchedOffHandler, OnModuleInit {
  private readonly logger = new Logger(SaversModuleOffHandler.name);

  constructor(
    private readonly switches: ModuleSwitchService,
    private readonly listings: ListingsService,
  ) {}

  onModuleInit(): void {
    this.switches.registerSaversSwitchedOffHandler(this);
  }

  async onSaversSwitchedOff(
    tx: Prisma.TransactionClient,
    event: { organisationId: number; siteIds: number[]; actor: { userId: number | null }; afterCommit: (() => void | Promise<void>)[] },
  ): Promise<void> {
    const rows = await tx.saversListing.findMany({
      where: { organisationId: event.organisationId, siteId: { in: event.siteIds }, status: { in: [...AFFECTED] } },
      select: { id: true },
      orderBy: { id: 'asc' }, // id order: the same lock order as every other listing writer
    });
    let paused = 0;
    for (const { id } of rows) {
      const locked = await this.listings.lock(tx, id);
      const updated = await this.listings.pauseLocked(tx, locked, PauseReason.MODULE_OFF, event.actor.userId, event.afterCommit);
      if (updated !== locked) paused++;
    }
    if (paused) {
      this.logger.log(`Savers switched off: org=${event.organisationId} sites=${event.siteIds.join(',')} listingsPaused=${paused}`);
    }
  }
}
