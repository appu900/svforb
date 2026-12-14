import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FoodDateType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_PRODUCT_PRICE_MINOR } from '../products/products.dto';

const DATE_ONLY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Most rows in one bulk request. */
export const MAX_BULK_ITEMS = 50;

/** One row of POST /savers/listings/bulk: a saved product with this listing's price, quantity and food date. */
export class SaversBulkListingItemDto {
  @ApiProperty({ description: 'Saved product (publicId); its details fill the listing' }) @IsString() @IsNotEmpty() @MaxLength(40) productId!: string;
  @ApiProperty({ description: 'Minor units, above 0 and below the reference price' }) @IsInt() @Max(MAX_PRODUCT_PRICE_MINOR) saverPriceMinor!: number;
  @ApiProperty({ description: 'Bag: minimum retail value; item: normal price (minor units)' }) @IsInt() @Min(1) @Max(MAX_PRODUCT_PRICE_MINOR) referencePriceMinor!: number;
  /** Range checked by the rules so the row error carries SAVERS_INVALID_QUANTITY. */
  @ApiProperty({ minimum: 1, maximum: 999 }) @IsInt() quantityTotal!: number;
  @ApiProperty({ enum: FoodDateType }) @IsEnum(FoodDateType) foodDateType!: FoodDateType;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-01', description: 'Site-local date; null for NOT_APPLICABLE' })
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'foodDate must be YYYY-MM-DD' })
  foodDate?: string | null;
}

/** POST /savers/listings/bulk (S14b, SPEC §5.8 "set window once → per-row price/qty → publish all"). */
export class SaversBulkListingDto {
  @ApiProperty() @IsInt() @Min(1) siteId!: number;
  @ApiProperty({ description: 'UTC instant, for every row' }) @Type(() => Date) @IsDate() collectionStart!: Date;
  @ApiProperty({ description: 'UTC instant, for every row; at most 24 h after collectionStart' }) @Type(() => Date) @IsDate() collectionEnd!: Date;

  @ApiProperty({ type: [SaversBulkListingItemDto], maxItems: MAX_BULK_ITEMS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BULK_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => SaversBulkListingItemDto)
  items!: SaversBulkListingItemDto[];

  @ApiProperty({ description: 'The safety declaration (R-LST-07), for every row' }) @IsBoolean() declarationAccepted!: boolean;
  @ApiProperty({ example: 'savers-business-2026-12' }) @IsString() @IsNotEmpty() @MaxLength(64) termsVersion!: string;
}
