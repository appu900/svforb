import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FoodDateType, FoodType, ProductKind, StorageKind } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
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
import { MAX_PRODUCT_PRICE_MINOR } from '../products/products.dto';
import { CUSTOM_CATEGORY_MAX, SAVERS_CATEGORY_KEYS, SAVERS_DIETARY_KEYS } from '../taxonomy.constants';
import { ListingTab, MAX_LISTING_QUANTITY, TAB_STATUSES } from './listing.rules';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upperEach = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim().toUpperCase() : v)) : value;
const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)) : value;
/** May be left out, but never set to null. */
const presentIfGiven = (field: string) => ValidateIf((o: Record<string, unknown>) => o[field] !== undefined);

const DATE_ONLY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** POST /savers/listings/estimate (CONTRACT B.3): pure maths for B06A/B06C. */
export class SaversListingEstimateDto {
  @ApiProperty() @IsInt() @Min(1) siteId!: number;
  @ApiProperty({ enum: ProductKind }) @IsEnum(ProductKind) kind!: ProductKind;
  @ApiProperty({ description: 'Bag: minimum retail value; item: normal price (minor units)' })
  @IsInt()
  @Min(1)
  @Max(MAX_PRODUCT_PRICE_MINOR)
  referencePriceMinor!: number;

  @ApiProperty() @IsInt() @Min(0) @Max(MAX_PRODUCT_PRICE_MINOR) saverPriceMinor!: number;
}

/**
 * Listing fields shared by create and draft edit (SPEC §5.2, CONTRACT B.3). Product fields left out are taken from
 * `productId` at create.
 */
class SaversListingFieldsDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @presentIfGiven('name')
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @presentIfGiven('description')
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ enum: SAVERS_CATEGORY_KEYS })
  @presentIfGiven('categoryKey')
  @IsIn(SAVERS_CATEGORY_KEYS)
  categoryKey?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: CUSTOM_CATEGORY_MAX, description: 'Own category name; kept only with categoryKey OTHER' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(CUSTOM_CATEGORY_MAX)
  customCategory?: string | null;

  @ApiPropertyOptional({ enum: FoodType, description: 'MIXED only for bags' })
  @presentIfGiven('foodType')
  @IsEnum(FoodType)
  foodType?: FoodType;

  @ApiPropertyOptional({ nullable: true, description: 'https URL (photo upload or standard image)' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  imageUrl?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'Items: required answer, [] means "None"' })
  @presentIfGiven('allergens')
  @Transform(upperEach)
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  allergens?: string[];

  @ApiPropertyOptional() @presentIfGiven('mayContainAllergens') @IsBoolean() mayContainAllergens?: boolean;

  @ApiPropertyOptional({ type: [String], enum: SAVERS_DIETARY_KEYS, isArray: true })
  @presentIfGiven('dietary')
  @Transform(upperEach)
  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(SAVERS_DIETARY_KEYS, { each: true })
  dietary?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Bags only' })
  @presentIfGiven('typicalContents')
  @Transform(trimEach)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(40, { each: true })
  typicalContents?: string[];

  @ApiPropertyOptional({ enum: StorageKind }) @presentIfGiven('storage') @IsEnum(StorageKind) storage?: StorageKind;

  @ApiPropertyOptional({ nullable: true, maxLength: 500, description: 'Storage and collection instructions' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  instructions?: string | null;

  @ApiPropertyOptional({ description: 'Bag: minimum retail value; item: normal price (minor units)' })
  @presentIfGiven('referencePriceMinor')
  @IsInt()
  @Min(1)
  @Max(MAX_PRODUCT_PRICE_MINOR)
  referencePriceMinor?: number;

  @ApiPropertyOptional({ description: 'Minor units, above 0 and below the reference price' })
  @presentIfGiven('saverPriceMinor')
  @IsInt()
  @Max(MAX_PRODUCT_PRICE_MINOR)
  saverPriceMinor?: number;

  /** Range checked by the rules so the error carries SAVERS_INVALID_QUANTITY (R-LST-02). */
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_LISTING_QUANTITY })
  @presentIfGiven('quantityTotal')
  @IsInt()
  quantityTotal?: number;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(1) @Max(MAX_LISTING_QUANTITY) maxPerCustomer?: number | null;

  @ApiPropertyOptional({ description: 'UTC instant; defaults to now at publish' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  availableFrom?: Date | null;

  @ApiPropertyOptional({ description: 'UTC instant' }) @presentIfGiven('collectionStart') @Type(() => Date) @IsDate() collectionStart?: Date;

  @ApiPropertyOptional({ description: 'UTC instant; at most 24 h after collectionStart' })
  @presentIfGiven('collectionEnd')
  @Type(() => Date)
  @IsDate()
  collectionEnd?: Date;

  @ApiPropertyOptional({ enum: FoodDateType }) @presentIfGiven('foodDateType') @IsEnum(FoodDateType) foodDateType?: FoodDateType;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-01', description: 'Site-local date; null for NOT_APPLICABLE' })
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'foodDate must be YYYY-MM-DD' })
  foodDate?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '14:00', description: 'Use-by time, site-local HH:mm; null = end of day rule (AU 23:59)' })
  @IsOptional()
  @Matches(LOCAL_TIME, { message: 'foodDateTime must be HH:mm' })
  foodDateTime?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 64, description: 'For recalls' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(64)
  batchNumber?: string | null;

  @ApiPropertyOptional({ description: 'At publish, save these details to My Products (R-PRD-01)' })
  @IsOptional()
  @IsBoolean()
  saveAsProduct?: boolean;
}

/** POST /savers/listings: creates a DRAFT. */
export class SaversCreateListingDto extends SaversListingFieldsDto {
  @ApiProperty() @IsInt() @Min(1) siteId!: number;

  @ApiPropertyOptional({ description: 'Saved product (publicId) to list; its details fill any field left out' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  productId?: string;

  @ApiProperty({ enum: ProductKind }) @IsEnum(ProductKind) kind!: ProductKind;

  @ApiPropertyOptional({ description: 'From Sell More leftovers: links the draft to the stock it uses' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  prefillToken?: string;
}

/**
 * PATCH /savers/listings/:id (B10 Save Changes). Published listings: only `saverPriceMinor` and `quantityTotal`
 * (R-LST-30). Drafts: any field of the create body except siteId, productId and kind.
 */
export class SaversUpdateListingDto extends SaversListingFieldsDto {
  @ApiProperty({ description: 'The version you read; another change since → 409 SAVERS_VERSION_CONFLICT' })
  @IsInt()
  @Min(0)
  version!: number;
}

/** POST /savers/listings/:id/publish (R-LST-07). */
export class SaversPublishListingDto {
  @ApiProperty({ description: 'The unticked-by-default safety declaration' }) @IsBoolean() declarationAccepted!: boolean;
  @ApiProperty({ example: 'savers-business-2026-12' }) @IsString() @IsNotEmpty() @MaxLength(64) termsVersion!: string;
}

const TABS = Object.keys(TAB_STATUSES) as ListingTab[];

/** GET /savers/listings (B09). */
export class SaversListingListQueryDto {
  @ApiPropertyOptional({ description: 'Leave out for every site in reach' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  siteId?: number;

  @ApiPropertyOptional({ enum: TABS, default: 'ACTIVE' }) @IsOptional() @IsIn(TABS) tab?: ListingTab;

  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

const NO_SHOW_CONFIRMED =
  'SPEC §10.1: true when the retailer has checked that no-show food is still available and safe. Only then are ' +
  'no-show units used (after the remaining units). Left out or false: remaining units only.';

/** POST /savers/listings/:id/relist (B16, R-LST-22): a new listing for the remaining food, published at once. */
export class SaversRelistListingDto {
  @ApiProperty({ description: 'Bag: minimum retail value; item: normal price (minor units)' })
  @IsInt()
  @Min(1)
  @Max(MAX_PRODUCT_PRICE_MINOR)
  referencePriceMinor!: number;

  @ApiProperty({ description: 'Minor units, above 0 and below the reference price' })
  @IsInt()
  @Max(MAX_PRODUCT_PRICE_MINOR)
  saverPriceMinor!: number;

  /** Range checked by the rules so the error carries SAVERS_INVALID_QUANTITY (R-LST-02). */
  @ApiProperty({ minimum: 1, description: 'Units moved from the ended listing: at most what GET …/remaining allows' })
  @IsInt()
  quantityTotal!: number;

  @ApiPropertyOptional({ description: 'UTC instant; defaults to now (LIVE at once), later → SCHEDULED' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  availableFrom?: Date | null;

  @ApiProperty({ description: 'UTC instant' }) @Type(() => Date) @IsDate() collectionStart!: Date;
  @ApiProperty({ description: 'UTC instant; at most 24 h after collectionStart' }) @Type(() => Date) @IsDate() collectionEnd!: Date;
  @ApiProperty({ enum: FoodDateType }) @IsEnum(FoodDateType) foodDateType!: FoodDateType;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-01', description: 'Site-local date; null for NOT_APPLICABLE' })
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'foodDate must be YYYY-MM-DD' })
  foodDate?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '14:00', description: 'Use-by time, site-local HH:mm; null = end of day rule (AU 23:59)' })
  @IsOptional()
  @Matches(LOCAL_TIME, { message: 'foodDateTime must be HH:mm' })
  foodDateTime?: string | null;

  @ApiProperty({ description: 'The fresh safety declaration (R-LST-07), unticked by default' }) @IsBoolean() declarationAccepted!: boolean;
  @ApiProperty({ example: 'savers-business-2026-12' }) @IsString() @IsNotEmpty() @MaxLength(64) termsVersion!: string;
  @ApiPropertyOptional({ description: NO_SHOW_CONFIRMED }) @IsOptional() @IsBoolean() noShowUnitsConfirmed?: boolean;
}

/** POST /savers/listings/:id/donate (B16/B10, R-CON-01): offer the remaining food on Saveful Connect. */
export class SaversDonateListingDto {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) @Max(MAX_LISTING_QUANTITY) units!: number;

  @ApiPropertyOptional({
    description: 'kg, up to 3 decimals. Defaults to units × the product net weight; required when that is not known',
    example: 2.4,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(100000)
  weightKg?: number;

  @ApiProperty({ description: 'UTC instant the charity can collect from' }) @Type(() => Date) @IsDate() pickupFrom!: Date;
  @ApiProperty({ description: 'UTC instant; after pickupFrom and in the future, not after the use-by' }) @Type(() => Date) @IsDate() pickupBy!: Date;
  @ApiProperty({ description: 'R-CON-01: the retailer confirms the food, quantity/weight, collection and fresh food safety' })
  @IsBoolean()
  declarationAccepted!: boolean;
  @ApiPropertyOptional({ description: NO_SHOW_CONFIRMED }) @IsOptional() @IsBoolean() noShowUnitsConfirmed?: boolean;
}

export const CLOSE_OUTCOMES = ['DISCARDED', 'WITHDRAWN_TO_RETAIL', 'OTHER'] as const;
export type SaversCloseOutcome = (typeof CLOSE_OUTCOMES)[number];

/** POST /savers/listings/:id/close (B16 "No Longer Available"). */
export class SaversCloseListingDto {
  @ApiProperty({ enum: CLOSE_OUTCOMES, description: 'OTHER is recorded as OTHER_UNCONFIRMED' })
  @IsIn(CLOSE_OUTCOMES)
  outcome!: SaversCloseOutcome;

  @ApiPropertyOptional({ maxLength: 500, nullable: true }) @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string | null;
  @ApiPropertyOptional({ description: NO_SHOW_CONFIRMED }) @IsOptional() @IsBoolean() noShowUnitsConfirmed?: boolean;
}
