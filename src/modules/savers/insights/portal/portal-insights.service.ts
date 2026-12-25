import { Injectable } from '@nestjs/common';
import { OutcomePathway } from '@prisma/client';
import { PrismaService } from '../../../../infra/prisma/prisma.service';
import { SaversClock } from '../../savers-clock';
import { multiSiteOnly } from '../../savers.errors';
import { kg3, pct } from '../insights.definitions';
import { SaversSiteSort } from '../insights.dto';
import { InsightsQuery } from '../insights.query';
import { InsightsScope } from '../insights-scope';
import { siteState } from '../site-state';
import { SaversNeedsAttentionDto, SaversOutcomesDto, SaversSiteRowDto, SaversSitesDto } from './portal-insights.dto';

/** What "Recorded (MFC)" adds up: the pathways Make Food Count shows for Savers food (GET /mfc/insights `savers`). */
export const MFC_RECORDED_PATHWAYS: readonly OutcomePathway[] = [
  OutcomePathway.DISCARDED,
  OutcomePathway.WITHDRAWN_TO_RETAIL,
  OutcomePathway.OTHER_UNCONFIRMED,
];

/** The scope for the previous equal-length period (PB1 `prior=true`). */
export function priorScope(scope: InsightsScope): InsightsScope {
  return { ...scope, period: scope.priorPeriod };
}

function sortRows(rows: SaversSiteRowDto[], sort: SaversSiteSort): SaversSiteRowDto[] {
  const key = (r: SaversSiteRowDto) => (sort === 'SELL_THROUGH' ? r.sellThroughPct : sort === 'FOOD_SAVED' ? r.foodSavedKg : r.salesMinor);
  return rows.sort((a, b) => key(b) - key(a) || a.siteName.localeCompare(b.siteName) || a.siteId - b.siteId);
}

/**
 * PB1 portal D-tabs (CONTRACT B.7): D01 outcomes and needs attention, D03 sites. Every number comes from InsightsQuery,
 * the layer B17–B23 read, so the app and the portal can never differ.
 */
@Injectable()
export class PortalInsightsService {
  constructor(
    private readonly query: InsightsQuery,
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
  ) {}

  async outcomes(scope: InsightsScope): Promise<SaversOutcomesDto> {
    const m = await this.query.outcomes(scope);
    // A Savers bag or item filter can't match business sales.
    const businesses = scope.kind ? 0 : await this.query.soldToBusinessesKg(scope);
    const kg = (p: OutcomePathway) => m.get(p)?.kg ?? 0;
    return {
      soldToCustomersKg: kg3(kg(OutcomePathway.SOLD_TO_CONSUMER)),
      soldToBusinessesKg: kg3(businesses),
      donatedKg: kg3(kg(OutcomePathway.DONATED)),
      mfcRecordedKg: kg3(MFC_RECORDED_PATHWAYS.reduce((a, p) => a + kg(p), 0)),
    };
  }

  needsAttention(scope: InsightsScope): Promise<SaversNeedsAttentionDto> {
    return this.query.needsAttention(scope, this.clock.now());
  }

  /** D03, multi-site organisations only (403 SAVERS_MULTI_SITE_ONLY). */
  async assertMultiSite(organisationId: number): Promise<void> {
    const sites = await this.prisma.site.count({ where: { organisationId } });
    if (sites <= 1) throw multiSiteOnly();
  }

  async sites(scope: InsightsScope, sort: SaversSiteSort = 'SALES'): Promise<SaversSitesDto> {
    if (scope.organisationId === null) throw new Error('The sites view is for one organisation');
    const [cohort, figures] = await Promise.all([this.query.cohort(scope, 'SITE'), this.query.siteFigures(scope)]);
    const sites = await this.prisma.site.findMany({
      where: { organisationId: scope.organisationId, ...(scope.siteIds !== null ? { id: { in: scope.siteIds } } : {}) },
      select: {
        id: true,
        name: true,
        organisationName: true,
        postcode: true,
        marketCode: true,
        groupSite: { select: { group: { select: { name: true } } } },
        clusterSite: { select: { cluster: { select: { name: true } } } },
        territorySite: { select: { territory: { select: { name: true } } } },
      },
      orderBy: { id: 'asc' },
    });
    const structured = scope.groupId !== undefined || scope.clusterId !== undefined || scope.territoryId !== undefined;
    const rows: SaversSiteRowDto[] = [];
    for (const s of sites) {
      const c = cohort.find((r) => r.key === String(s.id));
      const f = figures.get(s.id);
      // With a group/cluster/territory filter, only sites that have something in that structure are shown.
      if (structured && !c && !f) continue;
      rows.push({
        siteId: s.id,
        siteName: s.name ?? s.organisationName ?? '',
        state: siteState(s.marketCode, s.postcode),
        groupName: s.groupSite?.group.name ?? null,
        clusterName: s.clusterSite?.cluster.name ?? null,
        territoryName: s.territorySite?.territory.name ?? null,
        salesMinor: c?.salesMinor ?? 0,
        unitsSold: c?.sold ?? 0,
        sellThroughPct: pct(c?.sold ?? 0, c?.listed ?? 0),
        collectedPct: pct(f?.collected ?? 0, (f?.collected ?? 0) + (f?.noShow ?? 0)),
        foodSavedKg: kg3(f?.foodSavedKg ?? 0),
        donatedKg: kg3(f?.donatedKg ?? 0),
        netEarningsMinor: f?.netMinor ?? 0,
      });
    }
    sortRows(rows, sort);
    const orders = rows.reduce((a, r) => ({ collected: a.collected + (figures.get(r.siteId)?.collected ?? 0), noShow: a.noShow + (figures.get(r.siteId)?.noShow ?? 0) }), { collected: 0, noShow: 0 });
    const sold = rows.filter((r) => r.unitsSold > 0);
    const listed = rows.filter((r) => (cohort.find((c) => c.key === String(r.siteId))?.listed ?? 0) > 0);
    const top = [...sold].sort((a, b) => b.salesMinor - a.salesMinor || a.siteName.localeCompare(b.siteName))[0];
    const lowest = [...listed].sort((a, b) => a.sellThroughPct - b.sellThroughPct || a.siteName.localeCompare(b.siteName))[0];
    return {
      rows,
      summary: {
        collectedPct: pct(orders.collected, orders.collected + orders.noShow),
        sitesSold: sold.length,
        sitesDonated: rows.filter((r) => r.donatedKg > 0).length,
        topSite: top ? { name: top.siteName, salesMinor: top.salesMinor } : null,
        lowestSellThroughSite: lowest ? { name: lowest.siteName, sellThroughPct: lowest.sellThroughPct } : null,
      },
    };
  }
}
