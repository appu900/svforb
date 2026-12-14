import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VenueType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** `AU,NZ` → ['AU','NZ'] (trimmed, empty parts dropped, de-duplicated). */
const csvList = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? [...new Set(value.split(',').map((v) => v.trim()).filter(Boolean))]
    : Array.isArray(value)
      ? value
      : value;

export const ANALYTICS_SECTIONS = ['kpis', 'sales-series', 'order-outcomes', 'by-market', 'businesses', 'purchasers'] as const;
export type AnalyticsSection = (typeof ANALYTICS_SECTIONS)[number];

/** CONTRACT §D query: `?from&to&markets=AU,NZ&businessTypes=&categories=&granularity=day|week|month`. */
export class SaversAnalyticsQueryDto {
  @ApiPropertyOptional({ example: '2026-11-01', description: 'Local date (platform timezone, or the market timezone when one market is set). Default: 1st of this month' })
  @IsOptional()
  @Matches(DATE, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30', description: 'Inclusive. Default: today. At most 366 days' })
  @IsOptional()
  @Matches(DATE, { message: 'to must be YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({ example: 'AU,NZ', description: 'Market codes, comma separated' })
  @IsOptional()
  @Transform(csvList)
  @IsArray()
  @ArrayMaxSize(20)
  @Matches(/^[A-Z]{2}$/, { each: true, message: 'markets must be 2-letter market codes' })
  markets?: string[];

  @ApiPropertyOptional({ example: 'BAKERY,CAFE_RESTAURANT', description: 'Organisation venue types, comma separated' })
  @IsOptional()
  @Transform(csvList)
  @IsArray()
  @ArrayMaxSize(20)
  @IsIn(Object.values(VenueType), { each: true })
  businessTypes?: string[];

  @ApiPropertyOptional({ example: 'BAKERY,PRODUCE', description: 'Taxonomy category keys, comma separated' })
  @IsOptional()
  @Transform(csvList)
  @IsArray()
  @ArrayMaxSize(50)
  @Matches(/^[A-Z0-9_]{1,60}$/, { each: true, message: 'categories must be taxonomy keys' })
  categories?: string[];

  @ApiPropertyOptional({ enum: ['day', 'week', 'month'], default: 'day', description: 'sales-series buckets' })
  @IsOptional()
  @IsIn(['day', 'week', 'month'])
  granularity?: 'day' | 'week' | 'month';

  @ApiPropertyOptional({ default: 1, description: 'purchasers only' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page?: number;

  @ApiPropertyOptional({ default: 100, maximum: 500, description: 'purchasers only (india-web pages by 500)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  pageSize?: number;
}

export class SaversAnalyticsExportQueryDto extends SaversAnalyticsQueryDto {
  @ApiProperty({ enum: ANALYTICS_SECTIONS })
  @IsIn(ANALYTICS_SECTIONS)
  section!: AnalyticsSection;
}

// ─── Responses (CONTRACT §D) ────────────────────────────────────────────────

export class SaversAnalyticsCurrencyKpiDto {
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'R-RPT-05 gross sales − refunds (same as B17 salesMinor)' }) marketplaceSalesMinor!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'vs the previous equal-length period, 1 decimal; null when that was 0' })
  salesChangePct!: number | null;
  @ApiProperty({ description: 'What Saveful keeps: commission − donation − absorbed fees + fees charged back' }) savefulNetRevenueMinor!: number;
  @ApiProperty() donatedMinor!: number;
}

export class SaversAnalyticsKpisDto {
  @ApiProperty({ type: [SaversAnalyticsCurrencyKpiDto] }) perCurrency!: SaversAnalyticsCurrencyKpiDto[];
  @ApiProperty() completedOrders!: number;
  @ApiProperty() activeBusinesses!: number;
  @ApiProperty() registeredBusinesses!: number;
  @ApiProperty() purchasingUsers!: number;
  @ApiProperty({ description: '1 decimal' }) repeatPurchasingPct!: number;
}

export class SaversAnalyticsSeriesRowDto {
  @ApiProperty({ description: 'YYYY-MM-DD (day; week = its Monday) or YYYY-MM (month)' }) bucket!: string;
  @ApiProperty({ description: 'Additive: rows are per currency' }) currency!: string;
  @ApiProperty() salesMinor!: number;
  @ApiProperty() orders!: number;
}

export class SaversAnalyticsOutcomesDto {
  @ApiProperty() collected!: number;
  @ApiProperty() noShow!: number;
  @ApiProperty() cancelled!: number;
  @ApiProperty() refunded!: number;
  @ApiProperty() giftPct!: number;
  @ApiProperty() nomineePct!: number;
}

export class SaversAnalyticsMarketRowDto {
  @ApiProperty() market!: string;
  @ApiProperty() currency!: string;
  @ApiProperty() businesses!: number;
  @ApiProperty() salesMinor!: number;
  @ApiProperty() orders!: number;
  @ApiProperty({ nullable: true, type: Number }) commissionBps!: number | null;
  @ApiProperty() donatedMinor!: number;
  @ApiProperty() refundRatePct!: number;
  @ApiProperty() noShowRatePct!: number;
  @ApiProperty({ enum: ['NOT_SET_UP', 'DRAFT', 'LIVE'] }) status!: string;
}

export class SaversAnalyticsBusinessesDto {
  @ApiProperty() registered!: number;
  @ApiProperty() activated!: number;
  @ApiProperty() activeListingBusinesses!: number;
  @ApiProperty() activeListingSites!: number;
  @ApiProperty() listingsPerActiveSitePerWeek!: number;
  @ApiProperty() unitsListed!: number;
  @ApiProperty() sellThroughPct!: number;
  @ApiProperty({ description: 'Active this period and the previous one, of those active in the previous one' }) retainedPct!: number;
  @ApiProperty() businessesAlsoDonating!: number;
  @ApiProperty() trialledMfc!: number;
}

class SaversAnalyticsPurchaserDto {
  @ApiProperty({ example: 'usr_665f1c2ab3d4e5f6a7b8c9d0' }) consumerRef!: string;
  @ApiProperty() orders!: number;
  @ApiProperty() firstOrderAt!: string;
}

class SaversAnalyticsPaginationDto {
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}

export class SaversAnalyticsPurchasersDto {
  @ApiProperty({ type: [SaversAnalyticsPurchaserDto] }) rows!: SaversAnalyticsPurchaserDto[];
  @ApiProperty({ type: SaversAnalyticsPaginationDto }) pagination!: SaversAnalyticsPaginationDto;
}
