import { Injectable } from '@nestjs/common';
import { AuditArea, SellMoreFlagStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { adminAudit } from '../../savers/admin/admin-write';
import { SaversClock } from '../../savers/savers-clock';
import { LISTING_INCLUDE } from '../common/locks';
import { pageOf, paged } from '../common/paging';
import { SellMoreTx } from '../common/sell-more-tx';
import { SellMoreListingLifecycle } from '../listings/listing-lifecycle.service';
import { saving } from '../listings/listing-rules';
import { sellMoreError } from '../sell-more.errors';
import { SellMoreParties } from './party.service';
import { FlagListDto } from './market.dto';

/** D11 "This saving looks wrong?": a Saveful admin hides the saving or keeps it (R-SM-MKT-07). */
@Injectable()
export class SellMoreSavingFlagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly parties: SellMoreParties,
    private readonly lifecycle: SellMoreListingLifecycle,
    private readonly tx: SellMoreTx,
    private readonly clock: SaversClock,
  ) {}

  async list(q: FlagListDto) {
    const p = pageOf(q);
    const where = { status: q.status ?? SellMoreFlagStatus.OPEN };
    const [total, rows] = await Promise.all([
      this.prisma.sellMoreSavingFlag.count({ where }),
      this.prisma.sellMoreSavingFlag.findMany({ where, include: { listing: { include: LISTING_INCLUDE } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip: p.skip, take: p.take }),
    ]);
    const names = await this.parties.load(rows.flatMap((r) => [r.buyerOrganisationId, r.listing.organisationId]));
    return paged(
      rows.map((r) => {
        const l = r.listing;
        const s = saving(l, l.formats, 100);
        return {
          id: r.publicId,
          status: r.status,
          listingId: l.publicId,
          title: l.title,
          sellerOrganisationId: l.organisationId,
          sellerName: names.get(l.organisationId)?.name ?? null,
          buyerName: names.get(r.buyerOrganisationId)?.name ?? null,
          flaggedBy: names.get(r.buyerOrganisationId)?.name ?? null,
          note: r.note,
          savingPercent: s?.percent ?? null,
          format: l.comparisonFormat,
          priceMinor: l.formats.find((f) => f.format === l.comparisonFormat)?.priceMinor ?? null,
          comparisonMinor: l.comparisonPriceMinor,
          comparisonType: l.comparisonType,
          currency: l.currency,
          createdAt: r.createdAt.toISOString(),
          resolvedAt: r.resolvedAt?.toISOString() ?? null,
          resolveReason: r.resolveReason,
          actions: r.status === SellMoreFlagStatus.OPEN ? ['HIDE', 'KEEP'] : [],
        };
      }),
      total,
      p,
    );
  }

  /** One decision answers every open flag on that listing. */
  async resolve(publicId: string, decision: 'HIDE' | 'KEEP', reason: string, actor: ModuleSwitchActor) {
    await this.tx.run(async (tx) => {
      const flag = await tx.sellMoreSavingFlag.findUnique({ where: { publicId }, include: { listing: { select: { id: true, organisationId: true, title: true } } } });
      if (!flag) throw sellMoreError('NOT_FOUND');
      const now = this.clock.now();
      const done = await tx.sellMoreSavingFlag.updateMany({
        where: { listingId: flag.listingId, status: SellMoreFlagStatus.OPEN },
        data: { status: decision === 'HIDE' ? SellMoreFlagStatus.HIDDEN : SellMoreFlagStatus.KEPT, resolvedAt: now, resolvedByUserId: actor.userId, resolveReason: reason },
      });
      if (!done.count) throw sellMoreError('WRONG_STATUS', 'This was already decided.');
      if (decision === 'HIDE') {
        await tx.sellMoreListing.update({ where: { id: flag.listingId }, data: { savingHiddenAt: now, version: { increment: 1 } } });
        await this.lifecycle.event(tx, flag.listingId, 'SAVING_HIDDEN', actor.userId, { reason });
      }
      await adminAudit(tx, actor, {
        organisationId: flag.listing.organisationId,
        area: AuditArea.SELL_MORE,
        action: decision === 'HIDE' ? 'sell_more.saving_hidden' : 'sell_more.saving_kept',
        entityType: 'SellMoreListing',
        entityId: flag.listing.id,
        entityLabel: flag.listing.title,
        before: { savingShown: true },
        after: { savingShown: decision === 'KEEP' },
        reason,
        summary: decision === 'HIDE' ? `Saving hidden on ${flag.listing.title}` : `Saving kept on ${flag.listing.title}`,
      });
    });
    return { id: publicId, status: decision === 'HIDE' ? 'HIDDEN' : 'KEPT' };
  }
}
