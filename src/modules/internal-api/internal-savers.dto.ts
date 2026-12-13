import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FoodDateType, FoodType, ProductKind, StorageKind, VenueType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  DISCOVER_COLLECTION,
  DISCOVER_DEFAULT_RADIUS_KM,
  DISCOVER_MAX_RADIUS_KM,
  DISCOVER_SORTS,
  DISCOVER_USE_BY,
  DiscoverCollection,
  DiscoverSort,
  DiscoverUseBy,
  SITES_BATCH_MAX,
} from '../savers/discovery/discovery.types';
import { SAVERS_CATEGORY_KEYS, SAVERS_DIETARY_KEYS } from '../savers/taxonomy.constants';

/** `a,b,c` (or repeated params) → trimmed, non-empty strings. */
const csv = () =>
  Transform(({ value }: { value: unknown }) => {
    const parts = (Array.isArray(value) ? value : [value]).flatMap((v) => String(v).split(','));
    return parts.map((p) => p.trim()).filter((p) => p.length > 0);
  });

const SITE_REF = /^site_[1-9]\d{0,9}$/;

class SaversPointQueryDto {
  @ApiPropertyOptional({ example: -37.8396 }) @IsOptional() @Type(() => Number) @IsLatitude() lat?: number;
  @ApiPropertyOptional({ example: 144.9924 }) @IsOptional() @Type(() => Number) @IsLongitude() lng?: number;
}

export class SaversOfferQueryDto extends SaversPointQueryDto {}

export class SaversShopQueryDto extends SaversPointQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

/** CONTRACT §C `GET /internal/savers/discover` (R-DSC-03). Lists are comma-separated. */
export class SaversDiscoverQueryDto {
  @ApiProperty({ example: -37.8396 }) @Type(() => Number) @IsLatitude() lat!: number;
  @ApiProperty({ example: 144.9924 }) @Type(() => Number) @IsLongitude() lng!: number;

  @ApiPropertyOptional({ default: DISCOVER_DEFAULT_RADIUS_KM, minimum: 1, maximum: DISCOVER_MAX_RADIUS_KM })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(DISCOVER_MAX_RADIUS_KM)
  radiusKm?: number;

  @ApiPropertyOptional({ description: 'Search over listing name, category label and shop name; at least 2 characters', example: 'bread' })
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(2)
  q?: string;

  @ApiPropertyOptional({ enum: ProductKind, description: 'Tabs: Saver Bags / Saver Items' }) @IsOptional() @IsIn(Object.values(ProductKind)) kind?: ProductKind;

  @ApiPropertyOptional({ description: 'categoryKey list', example: 'BAKERY,PREPARED_MEALS' })
  @IsOptional()
  @csv()
  @IsArray()
  @ArrayMaxSize(20)
  @IsIn(SAVERS_CATEGORY_KEYS, { each: true })
  categories?: string[];

  @ApiPropertyOptional({ enum: FoodType }) @IsOptional() @IsIn(Object.values(FoodType)) foodType?: FoodType;

  @ApiPropertyOptional({ description: 'Organisation venue types', example: 'BAKERY,CAFE_RESTAURANT' })
  @IsOptional()
  @csv()
  @IsArray()
  @ArrayMaxSize(20)
  @IsIn(Object.values(VenueType), { each: true })
  businessTypes?: VenueType[];

  @ApiPropertyOptional({ enum: DISCOVER_COLLECTION, default: 'ANY', description: 'NOW = window open; TODAY / TOMORROW = window starts that site-local day' })
  @IsOptional()
  @IsIn(DISCOVER_COLLECTION)
  collection?: DiscoverCollection;

  @ApiPropertyOptional({ description: 'Saver price at most', example: 1000 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxPriceMinor?: number;
  @ApiPropertyOptional({ description: 'Saving percentage at least', example: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) minSavingPct?: number;

  @ApiPropertyOptional({ enum: DISCOVER_USE_BY, default: 'ANY', description: 'TODAY = use-by today; TOMORROW = no use-by today (Tomorrow+)' })
  @IsOptional()
  @IsIn(DISCOVER_USE_BY)
  useBy?: DiscoverUseBy;

  @ApiPropertyOptional({ description: 'Every tag must be on the listing', example: 'VEGETARIAN' })
  @IsOptional()
  @csv()
  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(SAVERS_DIETARY_KEYS, { each: true })
  dietary?: string[];

  @ApiPropertyOptional({ description: 'Favourite shops only', example: 'site_12,site_40' })
  @IsOptional()
  @csv()
  @IsArray()
  @ArrayMaxSize(100)
  @Matches(SITE_REF, { each: true })
  siteRefs?: string[];

  @ApiPropertyOptional({ enum: DISCOVER_SORTS, default: 'NEAREST' }) @IsOptional() @IsIn(DISCOVER_SORTS) sort?: DiscoverSort;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class SaversSitesBatchDto {
  @ApiProperty({ example: ['site_12', 'site_40'], maxItems: SITES_BATCH_MAX })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SITES_BATCH_MAX)
  @Matches(SITE_REF, { each: true })
  siteRefs!: string[];

  @ApiPropertyOptional({ example: -37.8396, description: 'With lng: distanceMeters on each row' })
  @ValidateIf((o: SaversSitesBatchDto) => o.lng !== undefined || o.lat !== undefined)
  @IsLatitude()
  lat?: number;

  @ApiPropertyOptional({ example: 144.9924 })
  @ValidateIf((o: SaversSitesBatchDto) => o.lng !== undefined || o.lat !== undefined)
  @IsLongitude()
  lng?: number;
}

// ─── Response DTOs (Swagger only; zod schemas in contract/ are what specs enforce) ───

export class SaversPaginationDto {
  @ApiProperty({ example: 1 }) page!: number;
  @ApiProperty({ example: 25 }) pageSize!: number;
  @ApiProperty({ example: 3 }) total!: number;
  @ApiProperty({ example: 1 }) totalPages!: number;
}

export class SaversCardDto {
  @ApiProperty({ example: 'cmxlxo11b000059rfbhtfn3jc', description: 'Listing public id' }) id!: string;
  @ApiProperty({ example: 'site_12' }) siteRef!: string;
  @ApiProperty({ example: 'South Yarra' }) siteName!: string;
  @ApiProperty({ example: 'Local Bakery' }) businessName!: string;
  @ApiProperty({ enum: VenueType, nullable: true }) businessType!: VenueType | null;
  @ApiProperty({ enum: ProductKind }) kind!: ProductKind;
  @ApiProperty({ example: 'Bakery Bag' }) name!: string;
  @ApiProperty({ nullable: true, type: String }) imageUrl!: string | null;
  @ApiProperty({ example: 'BAKERY' }) categoryKey!: string;
  @ApiProperty({ enum: FoodType }) foodType!: FoodType;
  @ApiProperty({ example: 1800, description: 'BAG: minimum value; ITEM: normal price' }) referencePriceMinor!: number;
  @ApiProperty({ example: 600 }) saverPriceMinor!: number;
  @ApiProperty({ example: 1200 }) savingMinor!: number;
  @ApiProperty({ example: 67 }) savingPct!: number;
  @ApiProperty({ example: 'AUD' }) currency!: string;
  @ApiProperty({ example: 3 }) remaining!: number;
  @ApiProperty({ example: '2026-11-30T04:00:00.000Z' }) collectionStart!: string;
  @ApiProperty({ example: '2026-11-30T06:00:00.000Z' }) collectionEnd!: string;
  @ApiProperty({ example: 'Australia/Melbourne' }) siteTimezone!: string;
  @ApiProperty({ example: -37.8396 }) lat!: number;
  @ApiProperty({ example: 144.9924 }) lng!: number;
  @ApiProperty({ example: 450, nullable: true, type: Number, description: 'Null when no lat/lng was sent' }) distanceMeters!: number | null;
}

export class SaversDiscoverResponseDto {
  @ApiProperty({ type: [SaversCardDto] }) rows!: SaversCardDto[];
  @ApiProperty({ type: SaversPaginationDto }) pagination!: SaversPaginationDto;
}

export class SaversOfferSiteDto {
  @ApiProperty({ example: 'site_12' }) siteRef!: string;
  @ApiProperty({ example: 'South Yarra' }) name!: string;
  @ApiProperty({ example: 'Local Bakery' }) businessName!: string;
  @ApiProperty({ enum: VenueType, nullable: true }) businessType!: VenueType | null;
  @ApiProperty({ example: '123 Toorak Rd, South Yarra VIC 3141' }) address!: string;
  @ApiProperty({ example: '3141', nullable: true, type: String }) postcode!: string | null;
  @ApiProperty({ example: -37.8396, nullable: true, type: Number }) lat!: number | null;
  @ApiProperty({ example: 144.9924, nullable: true, type: Number }) lng!: number | null;
  @ApiProperty({ example: 'Australia/Melbourne' }) siteTimezone!: string;
  @ApiProperty({ example: 'Front counter.', nullable: true, type: String }) collectionInstructions!: string | null;
}

export class SaversOfferDetailDto extends SaversCardDto {
  @ApiProperty() description!: string;
  @ApiProperty({ example: ['GLUTEN', 'MILK'] }) allergens!: string[];
  @ApiProperty() mayContainAllergens!: boolean;
  @ApiProperty({ example: [] }) dietary!: string[];
  @ApiProperty({ example: [] }) typicalContents!: string[];
  @ApiProperty({ enum: StorageKind }) storage!: StorageKind;
  @ApiProperty({ nullable: true, type: String }) instructions!: string | null;
  @ApiProperty({ enum: FoodDateType }) foodDateType!: FoodDateType;
  @ApiProperty({ example: '2026-12-01', nullable: true, type: String, description: 'Site-local date' }) foodDate!: string | null;
  @ApiProperty({ example: null, nullable: true, type: String, description: 'Site-local "HH:mm" use-by time' }) foodDateTime!: string | null;
  @ApiProperty({ nullable: true, type: Number }) maxPerCustomer!: number | null;
  @ApiProperty({ type: SaversOfferSiteDto }) site!: SaversOfferSiteDto;
}

export class SaversShopDto {
  @ApiProperty({ example: 'site_12' }) siteRef!: string;
  @ApiProperty() name!: string;
  @ApiProperty() businessName!: string;
  @ApiProperty({ enum: VenueType, nullable: true }) businessType!: VenueType | null;
  @ApiProperty() address!: string;
  @ApiProperty({ nullable: true, type: String }) postcode!: string | null;
  @ApiProperty({ nullable: true, type: Number }) lat!: number | null;
  @ApiProperty({ nullable: true, type: Number }) lng!: number | null;
  @ApiProperty() siteTimezone!: string;
  @ApiProperty({ nullable: true, type: Number }) distanceMeters!: number | null;
  @ApiProperty({ type: SaversDiscoverResponseDto, description: 'Live offers, ending soonest first' }) offers!: SaversDiscoverResponseDto;
}

export class SaversShopSummaryDto {
  @ApiProperty({ example: 'site_12' }) siteRef!: string;
  @ApiProperty() name!: string;
  @ApiProperty() businessName!: string;
  @ApiProperty({ enum: VenueType, nullable: true }) businessType!: VenueType | null;
  @ApiProperty({ nullable: true, type: Number }) distanceMeters!: number | null;
  @ApiProperty({ example: 2 }) liveOfferCount!: number;
}

export class SaversSitesBatchResponseDto {
  @ApiProperty({ type: [SaversShopSummaryDto], description: 'One row per known shop, in request order; unknown refs left out' })
  rows!: SaversShopSummaryDto[];
}
