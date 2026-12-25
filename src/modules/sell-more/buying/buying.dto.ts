import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SellMoreDeliveryMethod, SellMoreFormatKey, SellMoreResaleLimit, SellMoreSide } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayUnique, IsArray, IsEnum, IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { MAX_UNITS } from '../common/packaging';
import { SellMorePageDto } from '../common/paging';
import { MAX_PRICE_MINOR } from '../listings/listings.dto';

const MAX_TOTAL = 2_000_000_000;

class PurchaseDto {
  @ApiProperty({ description: 'Where the stock goes' }) @IsInt() @Min(1) siteId!: number;
  @ApiProperty({ enum: SellMoreFormatKey }) @IsEnum(SellMoreFormatKey) format!: SellMoreFormatKey;
  @ApiProperty({ description: 'In that format; ignored for the whole lot' }) @IsInt() @Min(1) @Max(MAX_UNITS) quantity!: number;
  @ApiPropertyOptional({ description: 'Whole lot: the single products the buyer saw (`units` of the quote). Refused when the lot has another size now' }) @IsOptional() @IsInt() @Min(1) expectedUnits?: number;
  @ApiProperty({ enum: SellMoreDeliveryMethod }) @IsEnum(SellMoreDeliveryMethod) deliveryMethod!: SellMoreDeliveryMethod;
  @ApiProperty({ enum: SellMoreResaleLimit, isArray: true }) @IsArray() @ArrayUnique() @IsEnum(SellMoreResaleLimit, { each: true }) acceptedResaleLimits!: SellMoreResaleLimit[];
  @ApiPropertyOptional({ nullable: true, type: String }) @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}

export class BuyDto extends PurchaseDto {
  @ApiProperty({ description: 'The goods total the buyer saw' }) @IsInt() @Min(0) @Max(MAX_TOTAL) expectedGoodsMinor!: number;
}

export class MakeOfferDto extends PurchaseDto {
  @ApiProperty({ description: 'Per format unit; for the whole lot, for everything' }) @IsInt() @Min(0) @Max(MAX_PRICE_MINOR) priceMinor!: number;
}

export class OffersQueryDto extends SellMorePageDto {
  @ApiProperty({ enum: SellMoreSide }) @IsEnum(SellMoreSide) role!: SellMoreSide;
  @ApiPropertyOptional({ enum: ['OPEN', 'CLOSED'], default: 'OPEN' }) @IsOptional() @IsIn(['OPEN', 'CLOSED']) state?: 'OPEN' | 'CLOSED';
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) siteId?: number;
  @ApiPropertyOptional({ description: 'Only offers on this listing' }) @IsOptional() @IsString() @MaxLength(64) listingId?: string;
}

export class VersionDto {
  @ApiProperty() @IsInt() @Min(0) version!: number;
}

export class CounterDto extends VersionDto {
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_PRICE_MINOR) priceMinor!: number;
  @ApiPropertyOptional({ nullable: true, type: String }) @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}

export class AcceptDto extends VersionDto {
  @ApiProperty({ description: 'The total the person saw' }) @IsInt() @Min(0) @Max(MAX_TOTAL) expectedTotalMinor!: number;
}

export class OptionalReasonDto extends VersionDto {
  @ApiPropertyOptional({ nullable: true, type: String }) @IsOptional() @IsString() @MaxLength(500) reason?: string | null;
}

export class ThreadsQueryDto extends SellMorePageDto {
  @ApiProperty({ enum: SellMoreSide }) @IsEnum(SellMoreSide) role!: SellMoreSide;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) siteId?: number;
  @ApiPropertyOptional({ enum: ['LISTING', 'ORDER'] }) @IsOptional() @IsIn(['LISTING', 'ORDER']) kind?: 'LISTING' | 'ORDER';
}

export class ThreadQueryDto {
  @ApiPropertyOptional({ description: 'Older messages than this one' }) @IsOptional() @IsString() @MaxLength(64) before?: string;
}

export class QuestionDto {
  @ApiProperty() @IsInt() @Min(1) siteId!: number;
  @ApiProperty({ minLength: 1, maxLength: 1000 }) @IsString() @Length(1, 1000) text!: string;
}

export class MessageDto {
  @ApiProperty({ minLength: 1, maxLength: 1000 }) @IsString() @Length(1, 1000) text!: string;
}
