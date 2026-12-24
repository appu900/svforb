import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FoodType, ProductKind, ProductScope, StorageKind } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { CUSTOM_CATEGORY_MAX, SAVERS_CATEGORY_KEYS, SAVERS_DIETARY_KEYS } from '../taxonomy.constants';

/** $100,000.00 per bag/item is far beyond any real price; it only catches cents-vs-dollars typos. */
export const MAX_PRODUCT_PRICE_MINOR = 10_000_000;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upperEach = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim().toUpperCase() : v)) : value;
const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)) : value;
/** May be left out, but never set to null. */
const presentOnUpdate = (field: string) => ValidateIf((o: Record<string, unknown>) => o[field] !== undefined);

/** GET /savers/products (CONTRACT B.2). */
export class SaversProductListQueryDto {
  @ApiPropertyOptional({ enum: ProductKind }) @IsOptional() @IsEnum(ProductKind) kind?: ProductKind;

  @ApiPropertyOptional({ description: 'Site whose products to show: ORG products plus SITE products of this site' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  siteId?: number;

  @ApiPropertyOptional({ description: 'Search name, description and SKU', maxLength: 100 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

/** GET /savers/products/:id. */
export class SaversProductGetQueryDto {
  @ApiPropertyOptional({
    description: 'Site for the stock panel. SITE products always use their own site; ORG products default to the site in the token',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  siteId?: number;
}

/** Fields shared by create and update (SPEC §5.1, CONTRACT B.2). */
class SaversProductFieldsDto {
  @ApiPropertyOptional({ nullable: true, maxLength: CUSTOM_CATEGORY_MAX, description: 'Own category name; kept only with categoryKey OTHER' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(CUSTOM_CATEGORY_MAX)
  customCategory?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'https URL from POST /savers/products/photos or a standard image' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  imageUrl?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'Bags only: chips such as Fruit, Vegetables, Herbs' })
  @presentOnUpdate('typicalContents')
  @Transform(trimEach)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(40, { each: true })
  typicalContents?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Allergen keys from GET /savers/taxonomy (market of the site)' })
  @presentOnUpdate('allergens')
  @Transform(upperEach)
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  allergens?: string[];

  @ApiPropertyOptional() @presentOnUpdate('mayContainAllergens') @IsBoolean() mayContainAllergens?: boolean;

  @ApiPropertyOptional({ type: [String], enum: SAVERS_DIETARY_KEYS, isArray: true })
  @presentOnUpdate('dietary')
  @Transform(upperEach)
  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(SAVERS_DIETARY_KEYS, { each: true })
  dietary?: string[];

  @ApiPropertyOptional({ nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  storageNotes?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Net weight per bag/item in kg, up to 3 decimals' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3, allowNaN: false, allowInfinity: false })
  @Min(0.001)
  @Max(10000)
  netWeightKg?: number | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(1) @Max(100000) itemsPerCarton?: number | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(1) @Max(100000) cartonsPerPallet?: number | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 64 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(64)
  sku?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'GTIN-8/12/13/14 digits' })
  @IsOptional()
  @Transform(trim)
  @Matches(/^(\d{8}|\d{12,14})$/, { message: 'gtin must be 8, 12, 13 or 14 digits' })
  gtin?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Bags: minimum retail value. Items: normal price. Minor units' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PRODUCT_PRICE_MINOR)
  referencePriceMinor?: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Default saver price, minor units; below the reference price' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PRODUCT_PRICE_MINOR)
  saverPriceMinor?: number | null;
}

/** POST /savers/products. */
export class SaversCreateProductDto extends SaversProductFieldsDto {
  @ApiProperty({ enum: ProductKind }) @IsEnum(ProductKind) kind!: ProductKind;

  @ApiProperty({ enum: ProductScope, description: 'ORG (shared library, head office only) or SITE' })
  @IsEnum(ProductScope)
  scope!: ProductScope;

  @ApiPropertyOptional({ description: 'Required for SITE products; must be left out for ORG products' })
  @IsOptional()
  @IsInt()
  @Min(1)
  siteId?: number;

  @ApiProperty({ maxLength: 120 }) @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) name!: string;

  @ApiProperty({ maxLength: 1000 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  description!: string;

  @ApiProperty({ enum: SAVERS_CATEGORY_KEYS }) @IsIn(SAVERS_CATEGORY_KEYS) categoryKey!: string;

  @ApiProperty({ enum: FoodType, description: 'MIXED only for bags' }) @IsEnum(FoodType) foodType!: FoodType;

  @ApiProperty({ enum: StorageKind }) @IsEnum(StorageKind) storage!: StorageKind;
}

/** PATCH /savers/products/:id. Kind, scope and site are fixed once created. */
export class SaversUpdateProductDto extends SaversProductFieldsDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @presentOnUpdate('name')
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @presentOnUpdate('description')
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ enum: SAVERS_CATEGORY_KEYS })
  @presentOnUpdate('categoryKey')
  @IsIn(SAVERS_CATEGORY_KEYS)
  categoryKey?: string;

  @ApiPropertyOptional({ enum: FoodType, description: 'MIXED only for bags' })
  @presentOnUpdate('foodType')
  @IsEnum(FoodType)
  foodType?: FoodType;

  @ApiPropertyOptional({ enum: StorageKind }) @presentOnUpdate('storage') @IsEnum(StorageKind) storage?: StorageKind;
}

/** POST /savers/products/photos. */
export class SaversProductPhotoDto {
  @ApiProperty({ example: 'image/jpeg' }) @IsString() @IsNotEmpty() @MaxLength(100) contentType!: string;
}
