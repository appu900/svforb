import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SellMoreBusinessType } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { AU_STATES } from '../../marketplace-core/verification/verification.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_FEE = 10_000_000;

export class SellMoreReasonDto {
  @ApiProperty({ minLength: 3, maxLength: 500 }) @IsString() @MaxLength(500) reason!: string;
}

export class SellMoreTierDto {
  @ApiProperty({ nullable: true, type: Number, description: 'Upper edge of the bracket; null on the last one' })
  @ValidateIf((o: SellMoreTierDto) => o.upToMinor !== null)
  @IsInt()
  @Min(1)
  @Max(2_000_000_000)
  upToMinor!: number | null;
  @ApiProperty() @IsInt() @Min(0) @Max(10_000) rateBps!: number;
}

export class SellMoreCommissionDto {
  @ApiProperty({ enum: ['FLAT', 'TIERED'] }) @IsIn(['FLAT', 'TIERED']) calc!: 'FLAT' | 'TIERED';
  @ApiPropertyOptional({ nullable: true, type: Number }) @ValidateIf((o: SellMoreCommissionDto) => o.calc === 'FLAT') @IsInt() @Min(0) @Max(10_000) rateBps?: number | null;
  @ApiPropertyOptional({ type: [SellMoreTierDto] })
  @ValidateIf((o: SellMoreCommissionDto) => o.calc === 'TIERED')
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => SellMoreTierDto)
  tiers?: SellMoreTierDto[];
}

/** POST /admin/sell-more/markets/:code/settings. What is left out keeps its value at that date. */
export class SellMoreSettingsWriteDto extends SellMoreReasonDto {
  @ApiProperty({ example: '2027-01-01', description: 'Local date in the market; tomorrow or later' })
  @Matches(DATE, { message: 'effectiveFrom must be YYYY-MM-DD' })
  effectiveFrom!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(MAX_FEE) onboardingFeeMinor?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(MAX_FEE) monthlyFeeMinor?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(24) freeMonths?: number;
  @ApiPropertyOptional({ type: SellMoreCommissionDto }) @IsOptional() @ValidateNested() @Type(() => SellMoreCommissionDto) commission?: SellMoreCommissionDto;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100_000_000) minimumOrderMinor?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100) savingLimitPercent?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(168) answerHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10) maxRounds?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(30) confirmBusinessDays?: number;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(200) @Matches(DATE, { each: true }) holidays?: string[];
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(1000) openRequestLimit?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() notHumanEnabled?: boolean;
  @ApiPropertyOptional({ enum: AU_STATES, isArray: true }) @IsOptional() @IsArray() @IsIn(AU_STATES, { each: true }) notHumanStates?: string[];
  @ApiPropertyOptional({ enum: SellMoreBusinessType, isArray: true }) @IsOptional() @IsArray() @IsEnum(SellMoreBusinessType, { each: true }) notHumanBusinessTypes?: SellMoreBusinessType[];
  @ApiPropertyOptional({ description: 'A new version must be accepted before the next publish or purchase' }) @IsOptional() @IsString() @Length(1, 40) termsVersion?: string;
  @ApiPropertyOptional({ nullable: true, type: String }) @IsOptional() @ValidateIf((o: SellMoreSettingsWriteDto) => o.termsUrl !== null) @Matches(/^https:\/\//) @MaxLength(500) termsUrl?: string | null;
}

export class SellMoreAddMarketDto extends SellMoreReasonDto {
  @ApiProperty({ example: 'NZ' }) @Matches(/^[A-Z]{2}$/, { message: 'code must be two capital letters' }) code!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 60) name?: string;
  @ApiPropertyOptional({ example: 'NZD' }) @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
  @ApiPropertyOptional({ example: 'GST' }) @IsOptional() @IsString() @Length(2, 10) taxName?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(10_000) taxRateBps?: number;
  @ApiPropertyOptional({ example: 'Pacific/Auckland' }) @IsOptional() @IsString() @MaxLength(64) timezone?: string;
}

/** POST /admin/organisations/:orgId/sell-more-terms */
export class SellMoreOrgTermsDto extends SellMoreReasonDto {
  @ApiProperty({ example: '2027-01-01' }) @Matches(DATE, { message: 'effectiveFrom must be YYYY-MM-DD' }) effectiveFrom!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(MAX_FEE) monthlyFeeMinor?: number;
  @ApiPropertyOptional({ type: SellMoreCommissionDto }) @IsOptional() @ValidateNested() @Type(() => SellMoreCommissionDto) commission?: SellMoreCommissionDto;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(MAX_FEE) onboardingFeeMinor?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() invoicedMonthly?: boolean;
}
