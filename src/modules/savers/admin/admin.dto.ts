import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  ConsumerFlagStatus,
  MarketStatus,
  SaversActivationStatus,
  SaversListingStatus,
  SupportIssueStatus,
} from '@prisma/client';

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Every admin write: `reason`, 3–500 characters (400 SAVERS_REASON_REQUIRED otherwise). */
export class SaversAdminReasonDto {
  @ApiProperty({ minLength: 3, maxLength: 500, example: 'Repeated food safety complaints; paused pending review' })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class SaversAdminPageDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class SaversAdminPaginationDto {
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}

// ─── Overview ────────────────────────────────────────────────────────────────

export class SaversAdminOverviewQueryDto {
  @ApiPropertyOptional({ description: 'First local date (Australia/Melbourne unless `market`). Default: 1st of this month' })
  @IsOptional()
  @Matches(DATE)
  from?: string;
  @ApiPropertyOptional({ description: 'Last local date, inclusive. Default: today. At most 366 days' })
  @IsOptional()
  @Matches(DATE)
  to?: string;
  @ApiPropertyOptional({ example: 'AU', description: 'One market (its currency and timezone); default every LIVE market' })
  @IsOptional()
  @Matches(/^[A-Z]{2}$/)
  market?: string;
}

export class SaversAdminCurrencyKpisDto {
  @ApiProperty({ example: 'AUD' }) currency!: string;
  @ApiProperty({ description: 'R-RPT-05 gross sales − refunds (orders collected in the period)' }) salesMinor!: number;
  @ApiProperty() soldUnits!: number;
  @ApiProperty() listedUnits!: number;
  @ApiProperty() sellThroughPct!: number;
  @ApiProperty({ description: 'Distinct buyers across all businesses' }) uniqueBuyers!: number;
  @ApiProperty({ description: 'Orders whose final outcome is in the period' }) orders!: number;
  @ApiProperty() grossMinor!: number;
  @ApiProperty() refundsMinor!: number;
  @ApiProperty() feesMinor!: number;
  @ApiProperty({ description: "Saveful's commission after refunds" }) commissionMinor!: number;
  @ApiProperty({ description: 'Paid to businesses (net earnings)' }) businessNetMinor!: number;
  @ApiProperty({ description: 'R-PAY-07 donation from Saveful commission' }) donatedBySavefulMinor!: number;
  @ApiProperty({ description: 'What Saveful keeps' }) savefulNetMinor!: number;
}

class SaversAdminActivityDto {
  @ApiProperty({ description: 'Businesses with a listing in the period' }) businesses!: number;
  @ApiProperty() sites!: number;
  @ApiProperty() listings!: number;
  @ApiProperty() unitsListed!: number;
}

class SaversAdminFoodDto {
  @ApiProperty() soldToCustomersKg!: number;
  @ApiProperty() donatedKg!: number;
  @ApiProperty({ description: 'DISCARDED + WITHDRAWN_TO_RETAIL + OTHER_UNCONFIRMED' }) mfcRecordedKg!: number;
}

class SaversAdminAttentionDto {
  @ApiProperty({ description: 'Customer issues waiting for Saveful (OPEN or AWAITING_ADMIN)' }) issuesForSaveful!: number;
  @ApiProperty({ description: 'Consumer flags not reviewed' }) openFlags!: number;
  @ApiProperty({ description: 'Orders whose payout failed' }) failedPayouts!: number;
  @ApiProperty({ description: 'Outbox events to sv1 that gave up (replay in PF4)' }) deadOutboxEvents!: number;
  @ApiProperty() suspendedBusinesses!: number;
}

export class SaversAdminOverviewDto {
  @ApiProperty({ example: { from: '2026-11-01', to: '2026-11-30' } }) period!: { from: string; to: string };
  @ApiProperty({ example: 'Australia/Melbourne' }) timezone!: string;
  @ApiProperty({ type: [SaversAdminCurrencyKpisDto], description: 'Money per currency, never summed across currencies' })
  currencies!: SaversAdminCurrencyKpisDto[];
  @ApiProperty({ type: SaversAdminActivityDto }) activity!: SaversAdminActivityDto;
  @ApiProperty({ type: SaversAdminFoodDto }) food!: SaversAdminFoodDto;
  @ApiProperty({ type: SaversAdminAttentionDto, description: 'As of now' }) attention!: SaversAdminAttentionDto;
}

// ─── Businesses ──────────────────────────────────────────────────────────────

export class SaversAdminBusinessesQueryDto extends SaversAdminPageDto {
  @ApiPropertyOptional({ enum: SaversActivationStatus, description: 'SUSPENDED = suspended by Saveful' })
  @IsOptional()
  @IsIn(Object.values(SaversActivationStatus))
  status?: SaversActivationStatus;
  @ApiPropertyOptional({ description: 'Organisation name contains (case-insensitive)' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class SaversAdminBusinessDto {
  @ApiProperty() orgId!: number;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: SaversActivationStatus }) status!: SaversActivationStatus;
  @ApiProperty({ nullable: true, type: String }) activatedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) suspendedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) suspendedReason!: string | null;
  @ApiProperty({ description: 'Sites in the organisation' }) sites!: number;
  @ApiProperty({ description: 'LIVE listings now' }) liveListings!: number;
}

export class SaversAdminBusinessesDto {
  @ApiProperty({ type: [SaversAdminBusinessDto] }) rows!: SaversAdminBusinessDto[];
  @ApiProperty({ type: SaversAdminPaginationDto }) pagination!: SaversAdminPaginationDto;
}

export class SaversAdminSuspendResultDto extends SaversAdminBusinessDto {
  @ApiProperty({ description: 'Listings paused (suspend) or resumed (unsuspend) by this call' }) listingsChanged!: number;
}

// ─── Listings ────────────────────────────────────────────────────────────────

export class SaversAdminListingsQueryDto extends SaversAdminPageDto {
  @ApiPropertyOptional({ description: 'Listing name or organisation name contains, or a listing id' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;
  @ApiPropertyOptional({ enum: SaversListingStatus })
  @IsOptional()
  @IsIn(Object.values(SaversListingStatus))
  status?: SaversListingStatus;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) orgId?: number;
}

export class SaversAdminListingDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() kind!: string;
  @ApiProperty({ enum: SaversListingStatus }) status!: SaversListingStatus;
  @ApiProperty({ nullable: true, type: String }) pausedReason!: string | null;
  @ApiProperty() organisationId!: number;
  @ApiProperty() organisationName!: string;
  @ApiProperty() siteId!: number;
  @ApiProperty() siteName!: string;
  @ApiProperty() collectionStart!: string;
  @ApiProperty() collectionEnd!: string;
  @ApiProperty() quantityTotal!: number;
  @ApiProperty() quantitySold!: number;
  @ApiProperty() remaining!: number;
  @ApiProperty() saverPriceMinor!: number;
  @ApiProperty() currency!: string;
  @ApiProperty() createdAt!: string;
}

export class SaversAdminListingsDto {
  @ApiProperty({ type: [SaversAdminListingDto] }) rows!: SaversAdminListingDto[];
  @ApiProperty({ type: SaversAdminPaginationDto }) pagination!: SaversAdminPaginationDto;
}

export class SaversAdminRemoveListingDto extends SaversAdminReasonDto {
  @ApiPropertyOptional({ default: false, description: "The business caused it: refund fees are charged to the business (R-PAY-04)" })
  @IsOptional()
  @IsBoolean()
  businessCaused?: boolean;
}

export class SaversAdminRemoveResultDto {
  @ApiProperty({ type: SaversAdminListingDto }) listing!: SaversAdminListingDto;
  @ApiProperty({ description: 'Paid orders cancelled by ADMIN with a full refund' }) cancelledOrders!: number;
}

// ─── Markets (D05) ───────────────────────────────────────────────────────────

class SaversAllergenLabelDto {
  @ApiProperty({ example: 'GLUTEN' }) @IsString() @Matches(/^[A-Za-z0-9_]{1,40}$/) key!: string;
  @ApiProperty({ example: 'Gluten' }) @IsString() @MaxLength(60) label!: string;
}

class SaversDateRulesDto {
  @ApiProperty({ example: '23:59' }) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) noTimeUseByMeans!: string;
}

/** POST /admin/savers/markets (SG1, D05 "Add market"). */
export class SaversAddMarketDto extends SaversAdminReasonDto {
  @ApiProperty({ example: 'NZ' }) @Matches(/^[A-Z]{2}$/, { message: 'code must be two capital letters' }) code!: string;
  @ApiProperty({ example: 'New Zealand' }) @Transform(trim) @IsString() @MinLength(2) @MaxLength(60) name!: string;
  @ApiProperty({ example: 'NZD' }) @Matches(/^[A-Z]{3}$/, { message: 'currency must be three capital letters' }) currency!: string;
  @ApiProperty({ example: 'GST' }) @Transform(trim) @IsString() @MinLength(2) @MaxLength(10) taxName!: string;
  @ApiProperty({ example: 1500, description: 'Basis points' }) @IsInt() @Min(0) @Max(10000) taxRateBps!: number;
  @ApiProperty({ example: 'Pacific/Auckland' }) @IsString() @MaxLength(64) timezone!: string;
}

/** Every editable setting (SPEC §3), all optional: what is left out keeps the value in effect at `effectiveFrom`. */
export class SaversMarketSettingsWriteDto extends SaversAdminReasonDto {
  @ApiProperty({ example: '2027-01-01', description: 'Local date in the market timezone; tomorrow or later' })
  @Matches(DATE, { message: 'effectiveFrom must be YYYY-MM-DD' })
  effectiveFrom!: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(10000) commissionBps?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() donationEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(10000) donationShareBps?: number;
  @ApiPropertyOptional({ nullable: true, type: String }) @IsOptional() @Transform(trim) @IsString() @MaxLength(120) donationRecipientName?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(10000) estimatedFeeBps?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100000) estimatedFeeFixedMinor?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10080) cancellationCutoffMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(1440) noShowGraceMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(60) @Max(3600) reservationTtlSeconds?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(720) issueReportWindowHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() purchaseLimitsEnabled?: boolean;
  @ApiPropertyOptional({ nullable: true, type: Number }) @IsOptional() @IsInt() @Min(1) @Max(1000) defaultMaxPerCustomer?: number | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) @IsOptional() @IsInt() @Min(0) @Max(10000) minBagDiscountBps?: number | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) @IsOptional() @IsInt() @Min(0) @Max(10000) minItemDiscountBps?: number | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) @IsOptional() @IsInt() @Min(0) @Max(10000000) minOrderTotalMinor?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(1000) noShowFlagThreshold?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(1000) issueFlagThreshold?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(3650) flagWindowDays?: number;
  @ApiPropertyOptional({ type: [SaversAllergenLabelDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SaversAllergenLabelDto)
  allergenLabels?: SaversAllergenLabelDto[];
  @ApiPropertyOptional({ type: SaversDateRulesDto }) @IsOptional() @ValidateNested() @Type(() => SaversDateRulesDto) dateRules?: SaversDateRulesDto;
  @ApiPropertyOptional({ enum: MarketStatus, description: 'Applied at once (not effective-dated)' })
  @IsOptional()
  @IsIn(Object.values(MarketStatus))
  status?: MarketStatus;
}

// ─── Orders, issues, flags (PB2c) ────────────────────────────────────────────

export class SaversAdminOrdersQueryDto extends SaversAdminPageDto {
  @ApiPropertyOptional({ example: 'SV-7Q2K9M', description: 'Full reference, short ref (#7Q2K or 7Q2K) or order id' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  q?: string;
}

export class SaversAdminCancelOrderDto extends SaversAdminReasonDto {
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() businessCaused?: boolean;
}

export class SaversAdminRefundDto extends SaversAdminReasonDto {
  @ApiProperty({ example: 400 }) @IsInt() @Min(1) @Max(100000000) amountMinor!: number;
  @ApiProperty({ example: false }) @IsBoolean() businessCaused!: boolean;
}

export class SaversAdminIssuesQueryDto extends SaversAdminPageDto {
  @ApiPropertyOptional({ enum: SupportIssueStatus }) @IsOptional() @IsIn(Object.values(SupportIssueStatus)) status?: SupportIssueStatus;
}

export class SaversAdminProposeDto extends SaversAdminReasonDto {
  @ApiProperty({ example: 800, description: '≤ what is left to refund on the order' }) @IsInt() @Min(1) @Max(100000000) refundMinor!: number;
}

export const ISSUE_RESOLUTIONS = ['REFUND', 'NO_REFUND'] as const;
export class SaversAdminResolveDto extends SaversAdminReasonDto {
  @ApiProperty({ enum: ISSUE_RESOLUTIONS }) @IsIn(ISSUE_RESOLUTIONS) resolution!: (typeof ISSUE_RESOLUTIONS)[number];
  @ApiPropertyOptional({ description: 'Required for REFUND' }) @IsOptional() @IsInt() @Min(1) @Max(100000000) refundMinor?: number;
  @ApiProperty() @IsBoolean() businessCaused!: boolean;
}

export class SaversAdminFlagsQueryDto extends SaversAdminPageDto {
  @ApiPropertyOptional({ enum: ConsumerFlagStatus, default: 'OPEN' }) @IsOptional() @IsIn(Object.values(ConsumerFlagStatus)) status?: ConsumerFlagStatus;
}

export class SaversAdminFlagReviewDto {
  @ApiProperty({ minLength: 3, maxLength: 500, description: 'Review note; also the audit reason (SAVERS_REASON_REQUIRED when shorter than 3)' })
  @IsOptional()
  @IsString()
  note?: string;
}
