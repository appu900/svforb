import { Injectable } from '@nestjs/common';
import { OrgRole, OrgType, SiteRole } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { CharityCacheManager } from '../../charity/cache/charity.cache.manager';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { preferredError } from '../consolidated.errors';
import { SaveChilledFoodDto } from '../dto/preferred.dto';
import { CONSOLIDATED_ACTION, ConsolidatedAuditService, RequestContext } from './consolidated-audit.service';
import {
  ChilledFoodAnswerContext, canAnswerChilledFood, loadChilledFoodAnswerContext,
  suburbOf,
} from './consolidated-charity-ref';

export interface ChilledFoodPendingSite {
  siteId: number;
  name: string;
  suburb: string | null;
}

/**
 * X9: the one-time "Can you take chilled food?" question (SPEC §7.6, §9.6).
 *
 * Answers live on the site, on the server, so once a site is answered nobody at
 * that charity is asked again, on any device. The first answer wins: a later
 * popup answer never overwrites one already given. Changing it on purpose goes
 * through the charity's site settings instead.
 */
@Injectable()
export class ConsolidatedChilledFoodService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: ConsolidatedAuditService,
    /** Optional so tests can leave it out; the charity site list is cached for 5 min. */
    private readonly charityCache?: CharityCacheManager,
  ) {}

  /** Unanswered sites the caller can answer. `[]` for everyone else. */
  async pending(caller: Jwtpayload): Promise<{ pending: ChilledFoodPendingSite[] }> {
    const ctx = await loadChilledFoodAnswerContext(this.prisma, caller.sub);
    return { pending: await this.pendingFor(ctx) };
  }

  private async pendingFor(ctx: ChilledFoodAnswerContext): Promise<ChilledFoodPendingSite[]> {
    const adminOrgIds = [...ctx.orgRoles]
      .filter(([, role]) => role === OrgRole.SUPER_ADMIN || role === OrgRole.ORG_ADMIN)
      .map(([orgId]) => orgId);
    const siteAdminSiteIds = [...ctx.siteRoles]
      .filter(([, role]) => role === SiteRole.SITE_ADMIN)
      .map(([siteId]) => siteId);
    if (!adminOrgIds.length && !siteAdminSiteIds.length) return [];

    const sites = await this.prisma.site.findMany({
      where: {
        acceptsChilledFood: null,
        isActive: true,
        deactivatedAt: null,
        OR: [
          ...(adminOrgIds.length ? [{ organisationId: { in: adminOrgIds } }] : []),
          ...(siteAdminSiteIds.length ? [{ id: { in: siteAdminSiteIds } }] : []),
        ],
      },
      select: { id: true, name: true, organisationName: true, address: true, organisationId: true },
      orderBy: [{ organisationName: 'asc' }, { id: 'asc' }],
    });
    const orgTypes = await this.orgTypes(sites.map((s) => s.organisationId));

    return sites
      // The query is a superset filter; the helper is the rule (charities only, X9).
      .filter((s) =>
        canAnswerChilledFood(ctx, {
          id: s.id, organisationId: s.organisationId, orgType: orgTypes.get(s.organisationId)!,
        }),
      )
      .map((s) => ({ siteId: s.id, name: s.name || s.organisationName, suburb: suburbOf(s.address) }));
  }

  /**
   * Saves popup answers. Every site must be one the caller can answer, or
   * nothing is saved (403 PC_NOT_YOUR_SITE). A site someone else already
   * answered is skipped, not overwritten.
   */
  async save(caller: Jwtpayload, dto: SaveChilledFoodDto, req?: RequestContext) {
    const ctx = await loadChilledFoodAnswerContext(this.prisma, caller.sub);
    const siteIds = [...new Set(dto.sites.map((s) => s.siteId))];

    const sites = siteIds.length
      ? await this.prisma.site.findMany({
          where: { id: { in: siteIds } },
          select: { id: true, name: true, organisationName: true, organisationId: true },
        })
      : [];
    const orgTypes = await this.orgTypes(sites.map((s) => s.organisationId));
    const byId = new Map(sites.map((s) => [s.id, s]));
    const notYours = siteIds.filter((id) => {
      const site = byId.get(id);
      return !site || !canAnswerChilledFood(ctx, {
        id: site.id, organisationId: site.organisationId, orgType: orgTypes.get(site.organisationId)!,
      });
    });
    if (notYours.length) {
      throw preferredError('PC_NOT_YOUR_SITE', 'You can only answer for your own charity sites.', {
        siteIds: notYours,
      });
    }

    const actor = await this.audit.actorFrom(caller, req);
    const answers = new Map(dto.sites.map((s) => [s.siteId, s.acceptsChilledFood]));

    const written: { siteId: number; orgId: number }[] = [];
    await this.prisma.$transaction(async (tx) => {
      for (const [siteId, value] of answers) {
        // First answer wins: only an unanswered site is written.
        const result = await tx.site.updateMany({
          where: { id: siteId, acceptsChilledFood: null },
          data: { acceptsChilledFood: value },
        });
        if (result.count === 0) continue;
        const site = byId.get(siteId)!;
        written.push({ siteId, orgId: site.organisationId });
        await this.audit.log(tx, actor, {
          organisationId: site.organisationId,
          action: CONSOLIDATED_ACTION.CHILLED_FOOD_SET,
          entityType: 'Site',
          entityId: siteId,
          entityLabel: site.name || site.organisationName,
          newValue: { acceptsChilledFood: value },
          summary: value
            ? `Said ${site.name || site.organisationName} can take chilled food.`
            : `Said ${site.name || site.organisationName} has no fridge.`,
        });
      }
    });

    // The charity's site settings read a cached site list: drop it, so the
    // "Accepts chilled food" switch shows the answer straight away.
    await this.invalidateSiteCache(written);

    return { pending: await this.pendingFor(ctx) };
  }

  private async invalidateSiteCache(written: { siteId: number; orgId: number }[]) {
    if (!this.charityCache || !written.length) return;
    const cache = this.charityCache;
    await Promise.all([
      ...[...new Set(written.map((w) => w.orgId))].map((orgId) => cache.invalidateLocations(orgId)),
      ...written.map((w) => cache.invalidateLocation(w.siteId)),
    ]).catch(() => undefined); // A cache miss only means a 5-minute-old answer; never fail the save.
  }

  private async orgTypes(orgIds: number[]): Promise<Map<number, OrgType>> {
    const unique = [...new Set(orgIds)];
    if (!unique.length) return new Map();
    const orgs = await this.prisma.organisation.findMany({
      where: { id: { in: unique } },
      select: { id: true, organizationType: true },
    });
    return new Map(orgs.map((o) => [o.id, o.organizationType]));
  }
}
