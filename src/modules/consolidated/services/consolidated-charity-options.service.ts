import { Injectable, NotFoundException } from '@nestjs/common';
import { ClaimStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { ConsolidatedAccessService } from './consolidated-access.service';
import { CharityRef } from './consolidated-charity-ref';
import {
  CharityCandidate, ConsolidatedEligibilityService, IneligibleReason, byDistance, matchesQuery,
  toCharityRef,
} from './consolidated-eligibility';

export interface CharityOptions {
  pointId: number;
  eligibleCount: number;
  collectedBefore: CharityRef[];
  nearby: CharityRef[];
  selected?: { siteId: number; eligible: boolean; reason?: IneligibleReason }[];
}

/**
 * The "Choose charities" picker (S2) and the BR12/BR10 re-check behind it,
 * `GET /consolidated/groups/:groupId/charity-options` (SPEC §9.1).
 */
@Injectable()
export class ConsolidatedCharityOptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ConsolidatedAccessService,
    private readonly eligibility: ConsolidatedEligibilityService,
  ) {}

  /** The point to measure from: the one asked for, or the group's first active point. */
  async resolvePoint(groupId: number, pointId?: number) {
    const point = pointId
      ? await this.prisma.consolidatedCollectionPoint.findFirst({ where: { id: pointId, groupId } })
      : await this.prisma.consolidatedCollectionPoint.findFirst({
          where: { groupId, isActive: true },
          orderBy: [{ isDefault: 'desc' }, { id: 'asc' }],
        });
    if (!point) throw new NotFoundException('Collection point not found in this group.');
    return point;
  }

  async options(
    caller: Jwtpayload,
    groupId: number,
    query: { pointId?: number; q?: string; siteIds?: number[] },
  ): Promise<CharityOptions> {
    // BR13: the same permission as scheduling.
    const group = await this.access.assertManager(caller, groupId);
    const point = await this.resolvePoint(groupId, query.pointId);
    const location = { lat: point.lat, lng: point.lng };

    const eligible = await this.eligibility.eligibleCharitySites(location);
    const collectedOrgIds = await this.collectedBeforeOrgIds(
      [group.hostSiteId, ...group.sites.map((s) => s.siteId)],
      [...new Set(eligible.map((c) => c.orgId))],
    );
    const { collectedBefore, nearby } = splitCollectedBefore(
      eligible.filter((c) => matchesQuery(c, query.q)),
      collectedOrgIds,
    );

    const result: CharityOptions = {
      pointId: point.id,
      eligibleCount: eligible.length,
      collectedBefore: collectedBefore.map(toCharityRef),
      nearby: nearby.map(toCharityRef),
    };

    if (query.siteIds && query.siteIds.length) {
      const checked = await this.eligibility.eligibleCharitySites(location, { siteIds: query.siteIds });
      result.selected = checked.map((c) =>
        c.reason ? { siteId: c.siteId, eligible: false, reason: c.reason } : { siteId: c.siteId, eligible: true },
      );
    }
    return result;
  }

  /**
   * Charity orgs with a completed collection from any site of the group,
   * including the host site (SPEC §9.1).
   */
  private async collectedBeforeOrgIds(groupSiteIds: number[], orgIds: number[]): Promise<Set<number>> {
    if (!orgIds.length || !groupSiteIds.length) return new Set();
    const rows = await this.prisma.foodClaim.findMany({
      where: {
        status: ClaimStatus.COLLECTED,
        claimantOrgId: { in: orgIds },
        listing: { siteId: { in: [...new Set(groupSiteIds)] } },
      },
      select: { claimantOrgId: true },
      distinct: ['claimantOrgId'],
    });
    return new Set(rows.map((r) => r.claimantOrgId));
  }
}

/**
 * Each "collected before" org appears once, at its nearest eligible site.
 * Everything else is "Also nearby". Both lists are sorted by distance, and no
 * site is in both.
 */
export function splitCollectedBefore(
  eligible: CharityCandidate[],
  collectedOrgIds: Set<number>,
): { collectedBefore: CharityCandidate[]; nearby: CharityCandidate[] } {
  const sorted = [...eligible].sort(byDistance);
  const taken = new Set<number>();
  const collectedBefore: CharityCandidate[] = [];
  const nearby: CharityCandidate[] = [];
  for (const c of sorted) {
    if (collectedOrgIds.has(c.orgId) && !taken.has(c.orgId)) {
      taken.add(c.orgId);
      collectedBefore.push(c);
    } else {
      nearby.push(c);
    }
  }
  return { collectedBefore, nearby };
}
