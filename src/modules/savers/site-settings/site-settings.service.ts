import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { parseLocalTime } from '../../connections/connection.schedule';
import { SiteAdminScope } from '../issues/site-admin-scope';
import { ProductAccessPolicy, ProductCaller } from '../products/product-access';
import { forbiddenSite, viewOnly } from '../savers.errors';
import { SaversSiteSettingsDto } from './site-settings.dto';
import { effectiveHours } from './effective-hours';

/** CONTRACT B.3 `GET/PUT /savers/sites/:siteId/settings` (S14b details). */
export interface SaversSiteSettingsView {
  siteId: number;
  siteTimezone: string;
  defaultWindowStartLocal: string | null;
  defaultWindowEndLocal: string | null;
  collectionInstructions: string | null;
  collectionHours: { days: string[]; start: string; end: string } | null;
  /** When Savers defaults were last saved; null = nothing saved yet (every value comes from the site) */
  updatedAt: string | null;
}

/**
 * Savers site defaults (S14b, SPEC §5.8 "Default collection window per site (pre-fills B06)"). Stored in
 * `site_savers_defaults`; Connect's `Site.collection*` columns are the fallback and are never written. Read: anyone with
 * the site in reach (incl. view-only). Write: site admin or above for that site (STAFF 403, view-only 403
 * SAVERS_VIEW_ONLY).
 */
@Injectable()
export class SiteSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProductAccessPolicy,
    private readonly admins: SiteAdminScope,
  ) {}

  async get(caller: ProductCaller, siteId: number): Promise<SaversSiteSettingsView> {
    await this.assertOwnSite(caller, siteId);
    return this.view(siteId);
  }

  async put(caller: ProductCaller, siteId: number, dto: SaversSiteSettingsDto): Promise<SaversSiteSettingsView> {
    await this.assertOwnSite(caller, siteId);
    if (caller.viewOnly) throw viewOnly();
    const managed = await this.admins.managedSites(caller);
    if (managed !== null && !managed.includes(siteId)) {
      throw new BadRequestException('Only a site admin or above can change Savers site settings.');
    }
    if (dto.collectionHours && parseLocalTime(dto.collectionHours.end) <= parseLocalTime(dto.collectionHours.start)) {
      throw new BadRequestException('Collection hours must end after they start.');
    }
    const data: Prisma.SiteSaversDefaultsUncheckedUpdateInput = { updatedByUserId: caller.userId };
    if (dto.defaultWindowStartLocal !== undefined) data.defaultWindowStartLocal = dto.defaultWindowStartLocal;
    if (dto.defaultWindowEndLocal !== undefined) data.defaultWindowEndLocal = dto.defaultWindowEndLocal;
    if (dto.collectionInstructions !== undefined) data.collectionInstructions = dto.collectionInstructions || null;
    if (dto.collectionHours !== undefined) {
      data.collectionDays = dto.collectionHours?.days ?? [];
      data.collectionStartLocal = dto.collectionHours?.start ?? null;
      data.collectionEndLocal = dto.collectionHours?.end ?? null;
    }
    await this.prisma.siteSaversDefaults.upsert({
      where: { siteId },
      create: { ...(data as Prisma.SiteSaversDefaultsUncheckedCreateInput), siteId },
      update: data,
    });
    return this.view(siteId);
  }

  /** The values a listing made at this site is prefilled with (bulk listing uses the instructions). */
  async view(siteId: number): Promise<SaversSiteSettingsView> {
    const site = await this.prisma.site.findUniqueOrThrow({
      where: { id: siteId },
      select: {
        timezone: true,
        collectionDays: true,
        collectionStartTime: true,
        collectionEndTime: true,
        collectionInstructions: true,
        market: { select: { timezoneDefault: true } },
        saversDefaults: true,
      },
    });
    const d = site.saversDefaults;
    const hours = effectiveHours(site, d);
    return {
      siteId,
      siteTimezone: site.timezone ?? site.market?.timezoneDefault ?? 'UTC',
      defaultWindowStartLocal: d?.defaultWindowStartLocal ?? site.collectionStartTime ?? null,
      defaultWindowEndLocal: d?.defaultWindowEndLocal ?? site.collectionEndTime ?? null,
      collectionInstructions: d?.collectionInstructions ?? site.collectionInstructions ?? null,
      collectionHours:
        hours.collectionDays.length && hours.collectionStartTime && hours.collectionEndTime
          ? { days: hours.collectionDays.map((x) => x.toUpperCase()), start: hours.collectionStartTime, end: hours.collectionEndTime }
          : null,
      updatedAt: d?.updatedAt.toISOString() ?? null,
    };
  }

  private async assertOwnSite(caller: ProductCaller, siteId: number): Promise<void> {
    const site = await this.prisma.site.findUnique({ where: { id: siteId }, select: { organisationId: true } });
    if (!site || site.organisationId !== caller.organisationId) throw forbiddenSite({ siteId });
    await this.access.assertSiteInReach(caller, siteId);
  }
}
