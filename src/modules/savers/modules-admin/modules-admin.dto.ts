import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ModuleKey, ModulePriceKey } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/** $100,000.00 a month per line is far beyond any real price; it only catches typos (cents vs dollars). */
export const MAX_PRICE_MINOR = 10_000_000;

export class OrgSwitchesDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() MFC?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() CONNECT?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() SAVERS?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() SELL_MORE?: boolean;
}

export class SiteSwitchDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) siteId!: number;
  @ApiProperty({ enum: ModuleKey }) @IsEnum(ModuleKey) module!: ModuleKey;
  @ApiProperty() @IsBoolean() enabled!: boolean;
}

/** PUT /savers/modules (CONTRACT B.8). */
export class UpdateModulesDto {
  @ApiPropertyOptional({ type: OrgSwitchesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => OrgSwitchesDto)
  org?: OrgSwitchesDto;

  @ApiPropertyOptional({ type: [SiteSwitchDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => SiteSwitchDto)
  sites?: SiteSwitchDto[];
}

/** PUT /admin/organisations/:orgId/modules (CONTRACT §E): same body plus a required reason. */
export class AdminUpdateModulesDto extends UpdateModulesDto {
  @ApiProperty({ maxLength: 500 }) @IsString() @MaxLength(500) reason!: string;
}

export class PriceItemDto {
  @ApiProperty({ enum: ModulePriceKey }) @IsEnum(ModulePriceKey) priceKey!: ModulePriceKey;
  @ApiPropertyOptional({ description: 'Omit for the organisation default' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  siteId?: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_PRICE_MINOR) amountMinor!: number;
}

export class SellMoreAgreementTierDto {
  @ApiProperty({ nullable: true, type: Number, description: 'Upper edge of the bracket; null on the last one' })
  @ValidateIf((o: SellMoreAgreementTierDto) => o.upToMinor !== null)
  @IsInt()
  @Min(1)
  @Max(2_000_000_000)
  upToMinor!: number | null;
  @ApiProperty() @IsInt() @Min(0) @Max(10_000) rateBps!: number;
}

export class SellMoreAgreementDto {
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_PRICE_MINOR) monthlyFeeMinor!: number;
  @ApiProperty() @IsBoolean() creditAgainstCommission!: boolean;
  @ApiProperty() @IsInt() @Min(0) @Max(10_000) commissionBps!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_PRICE_MINOR) onboardingFeeMinor!: number;
  @ApiPropertyOptional({ type: [SellMoreAgreementTierDto], description: 'Tiered commission; replaces commissionBps when sent' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => SellMoreAgreementTierDto)
  tiers?: SellMoreAgreementTierDto[];
}

/** POST /admin/organisations/:orgId/prices (CONTRACT §E). Append-only. */
export class CreatePricesDto {
  @ApiPropertyOptional({ type: [PriceItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => PriceItemDto)
  items?: PriceItemDto[];

  @ApiPropertyOptional({ description: 'Savers commission for this organisation, basis points (2000 = 20%)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  saversCommissionBpsOverride?: number;

  @ApiPropertyOptional({ type: SellMoreAgreementDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SellMoreAgreementDto)
  sellMoreAgreement?: SellMoreAgreementDto;

  @ApiProperty({ example: '2027-01-01', description: 'First day of a future month, in the organisation timezone' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'effectiveFrom must be a date such as 2027-01-01' })
  effectiveFrom!: string;

  @ApiProperty({ maxLength: 500 }) @IsString() @MaxLength(500) reason!: string;
}

export class FeePreviewQueryDto {
  @ApiPropertyOptional({ description: 'ISO instant; default now' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/, { message: 'asOf must be an ISO date or date-time' })
  asOf?: string;
}

// ─── S16: module billing ─────────────────────────────────────────────────────

/** POST /billing/modules/switch. `confirm` false (default) returns a preview; true switches from the 1st. */
export class SaversModuleBillingSwitchDto {
  @ApiPropertyOptional({ default: false, description: 'false = preview only; true = move to module billing' })
  @IsOptional()
  @IsBoolean()
  confirm?: boolean;
}

/** POST /admin/organisations/:orgId/billing/modules-switch: on request of the organisation. */
export class SaversAdminModuleBillingSwitchDto {
  @ApiProperty({ minLength: 3, maxLength: 500 }) @IsString() @MaxLength(500) reason!: string;

  @ApiPropertyOptional({ default: true, description: 'false = preview only' })
  @IsOptional()
  @IsBoolean()
  confirm?: boolean;
}

/** PUT /admin/sites/:siteId/billing-code. Empty or null clears it. */
export class SaversBillingCodeDto {
  @ApiProperty({ nullable: true, maxLength: 40, example: 'CC-4410', type: String })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  billingCode!: string | null;

  @ApiProperty({ minLength: 3, maxLength: 500 }) @IsString() @MaxLength(500) reason!: string;
}

export class SaversBillingSiteLineDto {
  @ApiProperty() siteId!: number;
  @ApiProperty({ nullable: true, type: String }) name!: string | null;
  @ApiProperty({ nullable: true, type: String }) billingCode!: string | null;
  @ApiProperty({ enum: ModulePriceKey, nullable: true }) priceKey!: ModulePriceKey | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Monthly fee from the 1st, minor units; null = no price set' })
  monthlyFeeMinor!: number | null;
  @ApiProperty({ example: { MFC: true, CONNECT: true, SAVERS: true } }) modules!: Record<string, boolean>;
}

export class SaversCurrentPlanDto {
  @ApiProperty() name!: string;
  @ApiProperty({ example: 'AUD' }) currency!: string;
  @ApiProperty({ description: 'Plan amount per interval, minor units' }) amountMinor!: number;
  @ApiProperty({ example: 'month' }) interval!: string;
}

export class SaversModuleBillingSwitchResponseDto {
  @ApiProperty({ enum: ['PREVIEW', 'SWITCHED'] }) type!: 'PREVIEW' | 'SWITCHED';
  @ApiProperty({ enum: ['PLAN', 'MODULES'] }) billingModel!: string;
  @ApiProperty({ example: '2027-02-01', description: 'Module billing starts (org timezone); the plan runs until then' })
  startsOn!: string;
  @ApiProperty({ example: 'AUD' }) currency!: string;
  @ApiProperty({ type: SaversCurrentPlanDto }) currentPlan!: SaversCurrentPlanDto;
  @ApiProperty({ type: [SaversBillingSiteLineDto] }) sites!: SaversBillingSiteLineDto[];
  @ApiProperty({ description: 'Monthly module fee from startsOn, minor units (ex. tax)' }) monthlyFeeMinor!: number;
  @ApiProperty({ description: 'false when a line has no price yet; confirm is then refused' }) complete!: boolean;
}

export class SaversBillingCodeResponseDto {
  @ApiProperty() siteId!: number;
  @ApiProperty() organisationId!: number;
  @ApiProperty({ nullable: true, type: String }) billingCode!: string | null;
}

export class SaversPastDueRowDto {
  @ApiProperty() orgId!: number;
  @ApiProperty() orgName!: string;
  @ApiProperty({ enum: ['PLAN', 'MODULES'] }) billingModel!: string;
  @ApiProperty() plan!: string;
  @ApiProperty({ nullable: true, type: String }) stripeInvoiceId!: string | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Amount of the failed invoice, minor units' }) amountMinor!: number | null;
  @ApiProperty({ nullable: true, type: String }) currency!: string | null;
  @ApiProperty({ description: 'First failure on that invoice (ISO)' }) since!: string;
  @ApiProperty({ description: 'Payment attempts so far' }) attempts!: number;
}

export class SaversPastDuePaginationDto {
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}

export class SaversPastDueResponseDto {
  @ApiProperty({ type: [SaversPastDueRowDto] }) rows!: SaversPastDueRowDto[];
  @ApiProperty({ type: SaversPastDuePaginationDto }) pagination!: SaversPastDuePaginationDto;
}

export class SaversPastDueQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
