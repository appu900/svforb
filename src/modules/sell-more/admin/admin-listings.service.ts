import { Injectable } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { AuditArea, Prisma, SellMoreFlagStatus, SellMoreListingStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { adminAudit } from '../../savers/admin/admin-write';
import { LISTING_INCLUDE, lockStock } from '../common/locks';
import { quantity } from '../common/packaging';
import { SellMorePageDto, likePattern, pageOf, paged } from '../common/paging';
import { SellMoreTx } from '../common/sell-more-tx';
import { StockService } from '../../savers/stock/stock.service';
import { RUNNING, SellMoreListingLifecycle } from '../listings/listing-lifecycle.service';
import { available, saving, statusLabel } from '../listings/listing-rules';
import { SellMoreNotices } from '../notices/notice.service';
import { sellMoreError } from '../sell-more.errors';

export class AdminListingListDto extends SellMorePageDto {
  @ApiPropertyOptional({ description: 'Product, batch or business' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ enum: SellMoreListingStatus }) @IsOptional() @IsEnum(SellMoreListingStatus) status?: SellMoreListingStatus;
  @ApiPropertyOptional({ description: 'Listings on sale whose saving Saveful has hidden (health check SAVINGS_HIDDEN)' }) @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() savingHidden?: boolean;
}

const INCLUDE = {
  ...LISTING_INCLUDE,
  organisation: { select: { name: true } },
  flags: { where: { status: SellMoreFlagStatus.OPEN }, select: { id: true } },
} satisfies Prisma.SellMoreListingInclude;
type Row = Prisma.SellMoreListingGetPayload<{ include: typeof INCLUDE }>;

/** D11 "Listings": find any listing and take it off sale. Drafts are the seller's own business and are not shown. */
@Injectable()
export class SellMoreAdminListingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: SellMoreListingLifecycle,
    private readonly stock: StockService,
    private readonly notices: SellMoreNotices,
    private readonly tx: SellMoreTx,
  ) {}

  async list(q: AdminListingListDto) {
    const p = pageOf(q);
    const text = q.q?.trim();
    const like = text ? { contains: likePattern(text).slice(1, -1), mode: 'insensitive' as const } : null;
    const where: Prisma.SellMoreListingWhereInput = {
      publishedAt: { not: null },
      ...(q.status ? { status: q.status } : q.savingHidden ? { status: { in: RUNNING } } : {}),
      ...(q.savingHidden ? { savingHiddenAt: { not: null } } : {}),
      ...(like ? { OR: [{ title: like }, { batchNumber: like }, { organisation: { name: like } }] } : {}),
    };
    const [total, rows] = await Promise.all([this.prisma.sellMoreListing.count({ where }), this.prisma.sellMoreListing.findMany({ where, include: INCLUDE, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], skip: p.skip, take: p.take })]);
    return paged(rows.map((l) => this.view(l)), total, p);
  }

  /** Requests and offers are closed and their stock is freed; confirmed orders carry on (R-SM-LST-15). */
  async remove(publicId: string, reason: string, actor: ModuleSwitchActor) {
    const found = await this.prisma.sellMoreListing.findUnique({ where: { publicId }, select: { id: true, publishedAt: true } });
    if (!found?.publishedAt) throw sellMoreError('NOT_FOUND');
    await this.tx.run(async (tx, after) => {
      const l = await lockStock(tx, this.stock, found.id);
      if (!RUNNING.includes(l.status)) throw sellMoreError('WRONG_STATUS', 'This listing is not on sale any more.', { status: l.status });
      await this.lifecycle.close(tx, after, l, SellMoreListingStatus.REMOVED, 'SAVEFUL', actor.userId);
      await this.notices.add(tx, {
        type: 'SELL_MORE_LISTING_ENDED',
        organisationId: l.organisationId,
        siteId: l.siteId,
        dedupeKey: `removed:${l.publicId}`,
        data: { listingId: l.publicId, title: l.title, left: null, removedFor: /[.!?]$/.test(reason) ? reason : `${reason}.` },
      });
      await adminAudit(tx, actor, {
        organisationId: l.organisationId,
        area: AuditArea.SELL_MORE,
        action: 'sell_more.listing_removed',
        entityType: 'SellMoreListing',
        entityId: l.id,
        entityLabel: l.title,
        before: { status: l.status },
        after: { status: SellMoreListingStatus.REMOVED },
        reason,
        summary: `Listing removed: ${l.title} (${reason})`,
      });
    });
    return this.view(await this.prisma.sellMoreListing.findUniqueOrThrow({ where: { id: found.id }, include: INCLUDE }));
  }

  private view(l: Row) {
    const s = saving(l, l.formats, 100);
    const needed = l.formats.some((f) => f.enabled && f.status === 'PRICE_NEEDED');
    return {
      id: l.publicId,
      title: l.title,
      organisationId: l.organisationId,
      organisationName: l.organisation.name,
      sellerName: l.organisation.name,
      nameHidden: l.hideSellerName,
      batchNumber: l.batchNumber,
      categoryKey: l.categoryKey,
      foodUse: l.foodUse,
      status: l.status,
      statusLabel: statusLabel(l.status, l.pauseReason, needed, l.holds.length > 0),
      total: quantity(l.totalUnits, l),
      available: quantity(available(l), l),
      savingPercent: s?.percent ?? null,
      savingHidden: l.savingHiddenAt !== null,
      flags: l.flags.length,
      currency: l.currency,
      publishedAt: l.publishedAt?.toISOString() ?? null,
      endsAt: (l.endedAt ?? l.endsAt)?.toISOString() ?? null,
      actions: RUNNING.includes(l.status) ? ['REMOVE'] : [],
    };
  }
}
