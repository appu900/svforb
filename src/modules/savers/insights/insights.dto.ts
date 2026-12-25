import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { AU_STATES } from './site-state';

export const PAYMENT_STATUSES = ['PROCESSING', 'PAID', 'REFUNDED', 'PARTIALLY_REFUNDED', 'FAILED', 'ADJUSTED'] as const;
export type SaversPaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const SITE_SORTS = ['SALES', 'SELL_THROUGH', 'FOOD_SAVED'] as const;
export type SaversSiteSort = (typeof SITE_SORTS)[number];

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const toBool = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

/**
 * The common insights query (CONTRACT B.7), with every filter the app (S12) **and** the portal D-tabs (PB1) need, so
 * PB1 never edits this layer. The app routes read `siteId`, `from`, `to`, `categoryKey`, `kind` and the structure
 * filters; `state`, `status`, `sort` and `prior` are accepted everywhere and used by the routes that define them.
 */
export class SaversInsightsQueryDto {
  @ApiPropertyOptional({ description: '`all` (default) or a site id in reach', example: 'all' })
  @IsOptional()
  @Matches(/^(all|[1-9]\d{0,9})$/, { message: 'siteId must be "all" or a site id' })
  siteId?: string;

  @ApiPropertyOptional({ description: 'First local date (YYYY-MM-DD). Default: first day of this month', example: '2026-11-01' })
  @IsOptional()
  @Matches(DATE, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ description: 'Last local date, inclusive (YYYY-MM-DD). Default: today. At most 366 days', example: '2026-11-30' })
  @IsOptional()
  @Matches(DATE, { message: 'to must be YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({ enum: AU_STATES, description: "Sites in this state (from the site's postcode; AU only)" })
  @IsOptional()
  @IsIn(AU_STATES)
  state?: string;

  @ApiPropertyOptional({ example: 'BAKERY', description: 'Taxonomy category key' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  @Matches(/^[A-Z0-9_]+$/, { message: 'categoryKey must be a taxonomy key' })
  categoryKey?: string;

  @ApiPropertyOptional({ enum: ['BAG', 'ITEM', 'ALL'], default: 'ALL' })
  @IsOptional()
  @IsIn(['BAG', 'ITEM', 'ALL'])
  kind?: 'BAG' | 'ITEM' | 'ALL';

  @ApiPropertyOptional({ enum: PAYMENT_STATUSES, description: 'Payments only: rows with this status' })
  @IsOptional()
  @IsIn(PAYMENT_STATUSES)
  status?: SaversPaymentStatus;

  @ApiPropertyOptional({ enum: SITE_SORTS, description: 'Portal sites tab only (PB1)' })
  @IsOptional()
  @IsIn(SITE_SORTS)
  sort?: SaversSiteSort;

  @ApiPropertyOptional({ description: 'Portal D-tabs only (PB1): add the previous equal-length period' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  prior?: boolean;

  @ApiPropertyOptional({ description: 'Enterprise only (R-RPT-14): the group the order/listing was in when created' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  groupId?: number;

  @ApiPropertyOptional({ description: 'Enterprise only (R-RPT-14)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  clusterId?: number;

  @ApiPropertyOptional({ description: 'Enterprise only (R-RPT-14)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  territoryId?: number;
}

export class SaversSalesActivityQueryDto extends SaversInsightsQueryDto {
  @ApiPropertyOptional({ enum: ['DAY', 'WINDOW'], default: 'DAY', description: 'By day of week, or by collection window' })
  @IsOptional()
  @IsIn(['DAY', 'WINDOW'])
  view?: 'DAY' | 'WINDOW';
}

export class SaversPagedInsightsQueryDto extends SaversInsightsQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

// ─── Responses (CONTRACT B.7) ───────────────────────────────────────────────

export class SaversInsightsOverviewDto {
  @ApiProperty({ description: 'R-RPT-05 gross sales minus refunds' }) salesMinor!: number;
  @ApiProperty({ description: 'R-RPT-05' }) retailValueSoldMinor!: number;
  @ApiProperty({ description: 'R-RPT-02' }) soldUnits!: number;
  @ApiProperty({ description: 'R-RPT-01' }) listedUnits!: number;
  @ApiProperty({ description: 'R-RPT-04, whole percent' }) sellThroughPct!: number;
  @ApiProperty() bagsSold!: number;
  @ApiProperty() itemsSold!: number;
  @ApiProperty({ type: [String], description: 'Up to 3 names, most sold first' }) topSellers!: string[];
  @ApiProperty({ description: 'R-RPT-07' }) uniqueBuyers!: number;
  @ApiProperty({ description: 'R-RPT-07, whole percent' }) repeatPct!: number;
  @ApiProperty({ description: 'R-RPT-06' }) netEarningsMinor!: number;
  @ApiProperty({ description: 'Completed Connect donations from Savers listings (kg)' }) donatedKg!: number;
  @ApiProperty({ description: 'Collected / (collected + no-show) orders whose outcome is in the period, whole percent' }) collectedPct!: number;
  @ApiProperty() noShowOrders!: number;
  @ApiProperty() cancelledOrders!: number;
  @ApiPropertyOptional({ type: () => SaversInsightsOverviewDto, description: 'PB1 `prior=true`: the previous equal-length period' })
  prior?: SaversInsightsOverviewDto;
}

export class SaversActivityRowDto {
  @ApiProperty({ description: 'DAY: MON…SUN; WINDOW: "HH:mm-HH:mm" local' }) key!: string;
  @ApiProperty() listed!: number;
  @ApiProperty() sold!: number;
  @ApiProperty() soldPct!: number;
}

class SaversActivityBestDto {
  @ApiProperty() key!: string;
  @ApiProperty() soldPct!: number;
}

export class SaversSalesActivityDto {
  @ApiProperty() listed!: number;
  @ApiProperty() sold!: number;
  @ApiProperty() soldPct!: number;
  @ApiProperty({ type: [SaversActivityRowDto] }) rows!: SaversActivityRowDto[];
  @ApiProperty({ type: SaversActivityBestDto, nullable: true, description: 'null when nothing was listed' })
  best!: SaversActivityBestDto | null;
}

export class SaversKindTotalsDto {
  @ApiProperty() listed!: number;
  @ApiProperty() sold!: number;
  @ApiProperty() soldPct!: number;
  @ApiProperty() salesMinor!: number;
  @ApiProperty() retailValueSoldMinor!: number;
}

export class SaversInsightsTypesDto {
  @ApiProperty({ type: SaversKindTotalsDto }) bags!: SaversKindTotalsDto;
  @ApiProperty({ type: SaversKindTotalsDto }) items!: SaversKindTotalsDto;
}

class SaversWeekDto {
  @ApiProperty({ example: '2026-11-09', description: 'Monday' }) week!: string;
  @ApiProperty() salesMinor!: number;
  @ApiProperty() sold!: number;
  @ApiProperty() listed!: number;
}

export class SaversWeeksDto {
  @ApiProperty({ type: [SaversWeekDto], description: 'Every week of the period, oldest first' }) rows!: SaversWeekDto[];
}

class SaversCategoryRowDto {
  @ApiProperty({ example: 'BAKERY' }) categoryKey!: string;
  @ApiProperty() listed!: number;
  @ApiProperty() sold!: number;
  @ApiProperty() soldPct!: number;
  @ApiProperty() salesMinor!: number;
}

export class SaversCategoriesDto {
  @ApiProperty({ type: [SaversCategoryRowDto], description: 'Best sell-through first' }) rows!: SaversCategoryRowDto[];
}

export class SaversTopSellerRowDto {
  @ApiProperty() rank!: number;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['BAG', 'ITEM'] }) kind!: 'BAG' | 'ITEM';
  @ApiProperty() sold!: number;
  @ApiProperty() salesMinor!: number;
  @ApiProperty() soldPct!: number;
}

export class SaversTopSellersDto {
  @ApiProperty({ type: [SaversTopSellerRowDto], description: 'Top 10 by quantity sold' }) rows!: SaversTopSellerRowDto[];
}

class SaversCountPctDto {
  @ApiProperty() count!: number;
  @ApiProperty() pct!: number;
}

export class SaversCustomersDto {
  @ApiProperty() uniqueBuyers!: number;
  @ApiProperty() repeatPct!: number;
  @ApiProperty({ type: SaversCountPctDto }) firstTime!: SaversCountPctDto;
  @ApiProperty({ type: SaversCountPctDto }) repeat!: SaversCountPctDto;
  @ApiProperty({ description: 'Sold orders per buyer, 1 decimal' }) avgPurchasesPerBuyer!: number;
  @ApiProperty() avgSpendPerBuyerMinor!: number;
  @ApiPropertyOptional({ type: () => SaversCustomersDto, description: 'PB1 `prior=true`: the previous equal-length period' })
  prior?: SaversCustomersDto;
}

export class SaversPaginationDto {
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}

export class SaversDonationRowDto {
  @ApiProperty() recipientName!: string;
  @ApiProperty({ description: "The Savers listing's taxonomy category key (e.g. BAKERY); the app shows its label" }) foodType!: string;
  @ApiProperty() units!: number;
  @ApiProperty({ nullable: true, type: Number }) weightKg!: number | null;
  @ApiProperty() collectedAt!: string;
}

export class SaversDonationsPriorDto {
  @ApiProperty() totalKg!: number;
  @ApiProperty() completedCount!: number;
}

export class SaversDonationsDto {
  @ApiProperty() totalKg!: number;
  @ApiProperty() completedCount!: number;
  @ApiProperty({ type: [SaversDonationRowDto] }) rows!: SaversDonationRowDto[];
  @ApiProperty({ type: SaversPaginationDto }) pagination!: SaversPaginationDto;
  @ApiPropertyOptional({ type: SaversDonationsPriorDto, description: 'PB1 `prior=true`: totals of the previous equal-length period' })
  prior?: SaversDonationsPriorDto;
}

class SaversPaymentLineDto {
  @ApiProperty() name!: string;
  @ApiProperty() quantity!: number;
}

export class SaversPaymentRowDto {
  @ApiProperty() orderId!: string;
  @ApiProperty({ example: '#7Q2K' }) shortRef!: string;
  @ApiProperty({ example: 'SV-7Q2K9M' }) reference!: string;
  @ApiProperty() siteName!: string;
  @ApiProperty({ example: 'Australia/Melbourne', description: 'Show `date` in this time zone' }) siteTimezone!: string;
  @ApiProperty({ description: 'When the final outcome happened (collected, no-show or cancelled), ISO UTC' }) date!: string;
  @ApiProperty({ type: [SaversPaymentLineDto] }) lines!: SaversPaymentLineDto[];
  @ApiProperty() grossMinor!: number;
  @ApiProperty({ description: 'Processing fee borne by this sale, plus any fee charged back for a business-caused refund' })
  feeMinor!: number;
  @ApiProperty({ description: "Saveful's commission after refunds" }) commissionMinor!: number;
  @ApiProperty({ example: 2000, description: 'The rate of this order in basis points: "Saveful 20%"' }) commissionBps!: number;
  @ApiProperty({ description: 'Refunds and lost chargebacks, ≤ 0' }) adjustmentsMinor!: number;
  @ApiProperty({ description: 'grossMinor + adjustmentsMinor − feeMinor − commissionMinor' }) netMinor!: number;
  @ApiProperty({ enum: PAYMENT_STATUSES }) status!: SaversPaymentStatus;
  @ApiProperty({ nullable: true, type: String, description: 'Bank payout id, else transfer id' }) payoutRef!: string | null;
}

class SaversPaymentTotalsDto {
  @ApiProperty() grossMinor!: number;
  @ApiProperty() feesMinor!: number;
  @ApiProperty() commissionMinor!: number;
  @ApiProperty() refundsMinor!: number;
  @ApiProperty() netMinor!: number;
}

export class SaversPaymentsPriorDto {
  @ApiProperty() netEarningsMinor!: number;
  @ApiProperty({ type: SaversPaymentTotalsDto }) totals!: SaversPaymentTotalsDto;
  @ApiProperty() donatedBySavefulMinor!: number;
}

export class SaversPaymentsDto {
  @ApiProperty() netEarningsMinor!: number;
  @ApiProperty({ type: SaversPaymentTotalsDto }) totals!: SaversPaymentTotalsDto;
  @ApiProperty({ description: 'R-PAY-07 information line' }) donatedBySavefulMinor!: number;
  @ApiProperty({ nullable: true, type: String }) donationRecipientName!: string | null;
  @ApiProperty({ type: [SaversPaymentRowDto] }) rows!: SaversPaymentRowDto[];
  @ApiProperty({ type: SaversPaginationDto }) pagination!: SaversPaginationDto;
  @ApiPropertyOptional({ type: SaversPaymentsPriorDto, description: 'PB1 `prior=true`: totals of the previous equal-length period' })
  prior?: SaversPaymentsPriorDto;
}
