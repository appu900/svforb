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

export class SellMoreAgreementDto {
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_PRICE_MINOR) monthlyFeeMinor!: number;
  @ApiProperty() @IsBoolean() creditAgainstCommission!: boolean;
  @ApiProperty() @IsInt() @Min(0) @Max(10_000) commissionBps!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_PRICE_MINOR) onboardingFeeMinor!: number;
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
