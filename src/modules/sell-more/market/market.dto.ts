import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SellMoreFormatKey } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsObject, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { MAX_UNITS } from '../common/packaging';
import { SellMorePageDto } from '../common/paging';
import { MAX_PRICE_MINOR } from '../listings/listings.dto';
import { SellMoreReasonDto } from '../settings/admin-settings.dto';

export class SiteQueryDto {
  @ApiProperty({ description: 'The buyer’s delivery site' }) @Type(() => Number) @IsInt() @Min(1) siteId!: number;
}

export class QuoteDto {
  @ApiProperty() @IsInt() @Min(1) siteId!: number;
  @ApiProperty({ enum: SellMoreFormatKey }) @IsEnum(SellMoreFormatKey) format!: SellMoreFormatKey;
  @ApiProperty({ description: 'Ignored for the whole lot' }) @IsInt() @Min(0) @Max(MAX_UNITS) quantity!: number;
  @ApiPropertyOptional({ description: 'Price per format unit, for an offer' }) @IsOptional() @IsInt() @Min(0) @Max(MAX_PRICE_MINOR) offerPriceMinor?: number;
}

export class FlagSavingDto {
  @ApiPropertyOptional({ nullable: true, type: String }) @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : (value as unknown)));

export class SavedSearchDto {
  @ApiProperty() @trim() @IsString() @Length(1, 60) name!: string;
  @ApiProperty({ type: Object, description: 'The filters of GET /sell-more/market' }) @IsObject() filters!: Record<string, unknown>;
  @ApiProperty() @IsBoolean() alert!: boolean;
  @ApiPropertyOptional({ description: 'Distances are measured from this site; defaults to the site signed in to' }) @IsOptional() @IsInt() @Min(1) siteId?: number;
}

export class UpdateSavedSearchDto {
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @Length(1, 60) name?: string;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() filters?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() alert?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) siteId?: number;
}

export class FlagListDto extends SellMorePageDto {
  @ApiPropertyOptional({ enum: ['OPEN', 'HIDDEN', 'KEPT'], default: 'OPEN' }) @IsOptional() @IsIn(['OPEN', 'HIDDEN', 'KEPT']) status?: 'OPEN' | 'HIDDEN' | 'KEPT';
}

export class ResolveFlagDto extends SellMoreReasonDto {
  @ApiProperty({ enum: ['HIDE', 'KEEP'] }) @IsIn(['HIDE', 'KEEP']) decision!: 'HIDE' | 'KEEP';
}
