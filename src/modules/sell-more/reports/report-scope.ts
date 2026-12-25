import { HttpException, Injectable } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Prisma, SellMoreFoodUse } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { instantForLocalTime } from '../../connections/connection.schedule';
import { EnterpriseScopeService } from '../../enterprise/services/enterprise-scope.service';
import { InsightsPeriod, resolvePeriod } from '../../savers/insights/insights-scope';
import { SaversClock } from '../../savers/savers-clock';
import { SAVERS_CATEGORIES, SAVERS_CATEGORY_KEYS } from '../../savers/taxonomy.constants';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { SellMoreChargesService, SellerBilling } from '../fees/charges.service';
import { sellMoreError } from '../sell-more.errors';

/** Food for animals or energy is its own category in reports (D11 "Not for eating"). */
export const NOT_FOR_EATING = 'NOT_HUMAN';
export const REPORT_CATEGORIES: readonly string[] = [...SAVERS_CATEGORY_KEYS, NOT_FOR_EATING];
export const categoryLabel = (key: string): string => (key === NOT_FOR_EATING ? 'Not for eating' : (SAVERS_CATEGORIES.find((c) => c.key === key)?.label ?? key));

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ReportQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01', description: 'First day, in the business’s time zone; default the 1st of this month' }) @IsOptional() @Matches(DATE) from?: string;
  @ApiPropertyOptional({ example: '2026-12-31', description: 'Last day, included; default today' }) @IsOptional() @Matches(DATE) to?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) siteId?: number;
  @ApiPropertyOptional({ enum: REPORT_CATEGORIES }) @IsOptional() @IsIn(REPORT_CATEGORIES) category?: string;
  @ApiPropertyOptional({ description: '`id` of a row of `reports/buyers`' }) @IsOptional() @IsString() @Matches(/^\d{1,9}$/) buyer?: string;
  @ApiPropertyOptional({ description: 'Enterprise only' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) groupId?: number;
  @ApiPropertyOptional({ description: 'Enterprise only' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) clusterId?: number;
  @ApiPropertyOptional({ description: 'Enterprise only' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) territoryId?: number;
}
export class ReportPageDto extends ReportQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page?: number;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

/** What the figures cover. Everything left out is not limited. */
export interface SalesScope {
  sellerId?: number;
  buyerId?: number;
  /** The seller's sites, or the buyer's when `sellerId` is left out; null = all */
  siteIds: number[] | null;
  category?: string;
  groupId?: number;
  clusterId?: number;
  territoryId?: number;
  /** Saveful only */
  marketCode?: string;
  businessType?: string;
  /** Instants: from ≤ t < to */
  from: Date;
  to: Date;
  timezone: string;
}

export interface ReportScope extends SalesScope {
  sellerId: number;
  period: InsightsPeriod;
  prior: { from: Date; to: Date };
  billing: SellerBilling;
}

export const midnight = (date: string, timezone: string): Date => instantForLocalTime(timezone, new Date(`${date}T00:00:00Z`), 0);
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
export const instants = (p: InsightsPeriod, timezone: string): { from: Date; to: Date } => ({ from: midnight(p.from, timezone), to: midnight(addDays(p.to, 1), timezone) });

/** Days and months always mean the business's own time zone, the one its fees use. */
export function periodOf(input: { from?: string; to?: string }, now: Date, timezone: string) {
  try {
    const { period, priorPeriod } = resolvePeriod(input, now, timezone);
    return { period, ...instants(period, timezone), prior: instants(priorPeriod, timezone) };
  } catch (err) {
    throw err instanceof HttpException ? sellMoreError('INVALID_DATES', err.message) : err;
  }
}

/** The same category rule in Prisma and in SQL (reports.query.ts). */
export function categoryWhere(category: string | undefined): Prisma.SellMoreListingWhereInput {
  if (!category) return {};
  return category === NOT_FOR_EATING ? { foodUse: SellMoreFoodUse.NOT_HUMAN } : { categoryKey: category, foodUse: SellMoreFoodUse.HUMAN };
}

/** Who may see which figures (SPEC §2: head office and view-only everything, a site admin their own sites, staff nothing). */
@Injectable()
export class SellMoreReportScopes {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly enterprise: EnterpriseScopeService,
    private readonly charges: SellMoreChargesService,
    private readonly clock: SaversClock,
  ) {}

  async forSeller(caller: SellMoreCaller, q: ReportQueryDto): Promise<ReportScope> {
    const managed = await this.access.managedSites(caller);
    const organisationId = caller.organisationId;
    let siteIds = managed;
    if (q.siteId !== undefined) {
      const own = await this.prisma.site.findFirst({ where: { id: q.siteId, organisationId }, select: { id: true } });
      if (!own || (managed !== null && !managed.includes(own.id))) throw sellMoreError('NOT_FOUND', null, { siteId: q.siteId });
      siteIds = [own.id];
    }
    await this.structure(organisationId, q);
    const now = this.clock.now();
    const billing = await this.charges.billing(organisationId, now);
    return {
      sellerId: organisationId,
      siteIds,
      ...(q.buyer ? { buyerId: Number(q.buyer) } : {}),
      category: q.category,
      groupId: q.groupId,
      clusterId: q.clusterId,
      territoryId: q.territoryId,
      timezone: billing.timezone,
      billing,
      ...periodOf(q, now, billing.timezone),
    };
  }

  private async structure(organisationId: number, q: ReportQueryDto): Promise<void> {
    if (q.groupId === undefined && q.clusterId === undefined && q.territoryId === undefined) return;
    if (!(await this.enterprise.isEnterprise(organisationId))) throw sellMoreError('NOT_FOUND');
    try {
      if (q.groupId !== undefined) await this.enterprise.resolveGroup(organisationId, q.groupId);
      if (q.clusterId !== undefined) await this.enterprise.resolveCluster(organisationId, q.clusterId);
      if (q.territoryId !== undefined) await this.enterprise.resolveTerritory(organisationId, q.territoryId);
    } catch (err) {
      throw err instanceof HttpException ? sellMoreError('NOT_FOUND') : err;
    }
  }
}
