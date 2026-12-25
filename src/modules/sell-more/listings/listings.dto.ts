import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SellMoreBuyerAction, SellMoreComparisonType, SellMoreDeliveryMethod, SellMoreFoodUse, SellMoreFormatKey, SellMoreFreightPayer, SellMoreResaleLimit } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { STATE_NAME } from '../access/describe';
import { MAX_UNITS } from '../common/packaging';
import { SellMorePageDto } from '../common/paging';
import { DAY_KEYS } from './listing-rules';

/** $10 million: more than any lot, and quantity × price stays a safe integer. */
export const MAX_PRICE_MINOR = 1_000_000_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const STATES = Object.keys(STATE_NAME);

export const LISTING_TABS = ['LIVE', 'DRAFTS', 'ENDED'] as const;
export type ListingTab = (typeof LISTING_TABS)[number];

export class ListingsQueryDto extends SellMorePageDto {
  @ApiPropertyOptional({ enum: LISTING_TABS, default: 'LIVE' }) @IsOptional() @IsIn(LISTING_TABS) tab?: ListingTab;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) siteId?: number;
}

export class FormatAmountDto {
  @ApiProperty({ enum: SellMoreFormatKey }) @IsEnum(SellMoreFormatKey) format!: SellMoreFormatKey;
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) @Max(MAX_UNITS) amount!: number;
}

export class CreateListingDto {
  @ApiProperty() @IsString() @MaxLength(64) lotId!: string;
  @ApiProperty({ type: FormatAmountDto }) @ValidateNested() @Type(() => FormatAmountDto) quantity!: FormatAmountDto;
}

export class ListingFormatDto {
  @ApiProperty({ enum: SellMoreFormatKey }) @IsEnum(SellMoreFormatKey) format!: SellMoreFormatKey;
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiPropertyOptional({ type: Number, nullable: true }) @IsOptional() @IsInt() @Min(0) @Max(MAX_PRICE_MINOR) priceMinor?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) @IsOptional() @IsInt() @Min(1) @Max(MAX_UNITS) minQuantity?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) @IsOptional() @IsInt() @Min(1) @Max(MAX_UNITS) multipleOf?: number | null;
}

export class ComparisonDto {
  @ApiProperty({ enum: SellMoreComparisonType }) @IsEnum(SellMoreComparisonType) type!: SellMoreComparisonType;
  @ApiProperty({ enum: SellMoreFormatKey }) @IsEnum(SellMoreFormatKey) format!: SellMoreFormatKey;
  @ApiProperty() @IsInt() @Min(1) @Max(MAX_PRICE_MINOR) priceMinor!: number;
  @ApiProperty() @IsBoolean() genuineConfirmed!: boolean;
}

export class PickupTimesDto {
  @ApiProperty({ enum: DAY_KEYS, isArray: true }) @IsArray() @ArrayUnique() @IsIn(DAY_KEYS, { each: true }) days!: (typeof DAY_KEYS)[number][];
  @ApiProperty({ example: '06:00' }) @Matches(TIME) from!: string;
  @ApiProperty({ example: '14:00' }) @Matches(TIME) to!: string;
}

/** Any step's fields. What is left out stays as it is; `null` clears what can be empty. */
export class UpdateListingDto {
  @ApiProperty() @IsInt() @Min(0) version!: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 4 }) @IsOptional() @IsInt() @Min(1) @Max(4) step?: number;
  @ApiPropertyOptional({ type: FormatAmountDto }) @IsOptional() @ValidateNested() @Type(() => FormatAmountDto) quantity?: FormatAmountDto;
  @ApiPropertyOptional({ enum: SellMoreFoodUse }) @IsOptional() @IsEnum(SellMoreFoodUse) foodUse?: SellMoreFoodUse;
  @ApiPropertyOptional({ type: [ListingFormatDto] }) @IsOptional() @IsArray() @ArrayMaxSize(4) @ArrayUnique((f: ListingFormatDto) => f?.format) @ValidateNested({ each: true }) @Type(() => ListingFormatDto) formats?: ListingFormatDto[];
  @ApiPropertyOptional({ enum: SellMoreBuyerAction, isArray: true }) @IsOptional() @IsArray() @ArrayUnique() @IsEnum(SellMoreBuyerAction, { each: true }) buyersCan?: SellMoreBuyerAction[];
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(MAX_PRICE_MINOR) minimumOrderMinor?: number;
  @ApiPropertyOptional({ type: ComparisonDto, nullable: true }) @IsOptional() @ValidateNested() @Type(() => ComparisonDto) comparison?: ComparisonDto | null;
  @ApiPropertyOptional({ example: '2026-12-15' }) @IsOptional() @Matches(DATE) availableFrom?: string;
  @ApiPropertyOptional({ example: '2027-01-10' }) @IsOptional() @Matches(DATE) availableUntil?: string;
  @ApiPropertyOptional({ type: PickupTimesDto }) @IsOptional() @ValidateNested() @Type(() => PickupTimesDto) pickupTimes?: PickupTimesDto;
  @ApiPropertyOptional({ enum: SellMoreDeliveryMethod, isArray: true }) @IsOptional() @IsArray() @ArrayUnique() @IsEnum(SellMoreDeliveryMethod, { each: true }) deliveryMethods?: SellMoreDeliveryMethod[];
  @ApiPropertyOptional({ enum: SellMoreFreightPayer }) @IsOptional() @IsEnum(SellMoreFreightPayer) freightPaidBy?: SellMoreFreightPayer;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim() : (value as unknown))) @IsString() @MaxLength(500) loadingNotes?: string | null;
  @ApiPropertyOptional({ enum: STATES, isArray: true, description: '[] = everywhere in the market' }) @IsOptional() @IsArray() @ArrayUnique() @IsIn(STATES, { each: true }) buyerStates?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hideSellerName?: boolean;
  @ApiPropertyOptional({ enum: SellMoreResaleLimit, isArray: true }) @IsOptional() @IsArray() @ArrayUnique() @IsEnum(SellMoreResaleLimit, { each: true }) resaleLimits?: SellMoreResaleLimit[];
}

export class PublishListingDto {
  @ApiProperty() @IsInt() @Min(0) version!: number;
  @ApiProperty() @IsBoolean() declarationAccepted!: boolean;
  @ApiProperty() @IsString() @MaxLength(40) termsVersion!: string;
}

export class WholeLotPriceDto {
  @ApiProperty() @IsInt() @Min(0) version!: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(MAX_PRICE_MINOR) priceMinor?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() turnOff?: boolean;
}
