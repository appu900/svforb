import { Injectable } from '@nestjs/common';
import { OutcomePathway, Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';

/** Which outcomes to read. Site, group, cluster and territory narrow it; null siteIds = every site of the organisation. */
export interface OutcomeFilter {
  organisationId: number;
  siteIds: number[] | null;
  /** Whose food; Savers when left out. The group, cluster and territory filters below only work for Savers listings. */
  module?: 'SAVERS' | 'SELL_MORE';
  /** Snapshot ids of the outcome's root listing (taken when it was created), so history stays where it happened. */
  groupId?: number;
  clusterId?: number;
  territoryId?: number;
  /** occurredAt, inclusive */
  from: Date;
  to: Date;
}

/** One pathway at one site: units, known kg and the units whose weight is unknown. */
export interface OutcomeTotalsRow {
  pathway: OutcomePathway;
  siteId: number;
  units: number;
  kg: number;
  unknownWeightUnits: number;
}

/**
 * Read-only totals from the food outcome ledger (SPEC §10.3), for MFC insights (S11b, R-MFC-03) and later the Savers
 * outcome and donation insights (S12 D01, B23). One grouped query on `(organisationId, occurredAt)`.
 */
@Injectable()
export class OutcomeInsightsQuery {
  constructor(private readonly prisma: PrismaService) {}

  async totals(filter: OutcomeFilter): Promise<OutcomeTotalsRow[]> {
    if (filter.siteIds !== null && filter.siteIds.length === 0) return [];
    const conditions: Prisma.Sql[] = [
      Prisma.sql`o."organisationId" = ${filter.organisationId}`,
      Prisma.sql`o."module" = ${filter.module ?? 'SAVERS'}::"ModuleKey"`,
      Prisma.sql`o."occurredAt" >= ${filter.from}`,
      Prisma.sql`o."occurredAt" <= ${filter.to}`,
    ];
    if (filter.siteIds !== null) conditions.push(Prisma.sql`o."siteId" IN (${Prisma.join(filter.siteIds)})`);
    if (filter.groupId !== undefined) conditions.push(Prisma.sql`l."snapshotGroupId" = ${filter.groupId}`);
    if (filter.clusterId !== undefined) conditions.push(Prisma.sql`l."snapshotClusterId" = ${filter.clusterId}`);
    if (filter.territoryId !== undefined) conditions.push(Prisma.sql`l."snapshotTerritoryId" = ${filter.territoryId}`);

    const rows = await this.prisma.$queryRaw<
      { pathway: OutcomePathway; siteId: number; units: bigint; kg: Prisma.Decimal | null; unknown: bigint }[]
    >`
      SELECT o."pathway", o."siteId",
             SUM(o."units") AS units,
             SUM(o."weightKg") AS kg,
             SUM(CASE WHEN o."weightKg" IS NULL THEN o."units" ELSE 0 END) AS unknown
      FROM "food_outcomes" o
      LEFT JOIN "savers_listings" l ON l."id" = o."rootListingId"
      WHERE ${Prisma.join(conditions, ' AND ')}
      GROUP BY o."pathway", o."siteId"
      ORDER BY o."pathway", o."siteId"`;
    return rows.map((r) => ({
      pathway: r.pathway,
      siteId: r.siteId,
      units: Number(r.units),
      kg: r.kg === null ? 0 : Number(r.kg),
      unknownWeightUnits: Number(r.unknown),
    }));
  }
}
