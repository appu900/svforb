import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FoodDateType, StockLotCondition, StockLotSurplusReason } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { MAX_LOT_DOCUMENTS } from '../documents/documents.service';
import { SellMorePageDto } from '../common/paging';
import { MAX_UNITS } from '../common/packaging';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : (value as unknown)));

export class InventoryQueryDto extends SellMorePageDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) siteId?: number;
  @ApiPropertyOptional({ description: 'Product name, SKU or batch number' }) @IsOptional() @trim() @IsString() @MaxLength(100) q?: string;
}

export class LotsQueryDto extends InventoryQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) productId?: string;
}

class LotFieldsDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(MAX_UNITS) pallets?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(MAX_UNITS) cartons?: number;
  @ApiPropertyOptional({ description: 'Single products' }) @IsOptional() @IsInt() @Min(0) @Max(MAX_UNITS) units?: number;
  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Left out: taken from the product' }) @IsOptional() @IsInt() @Min(1) @Max(100_000) unitsPerCarton?: number | null;
  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Left out: taken from the product' }) @IsOptional() @IsInt() @Min(1) @Max(10_000) cartonsPerPallet?: number | null;
  @ApiPropertyOptional({ nullable: true, type: String, example: '2027-01-14' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) foodDate?: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Needed when there is no date, e.g. "Ripen 5–7 days"' }) @IsOptional() @trim() @IsString() @MaxLength(200) conditionNote?: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, example: 'Bay 4' }) @IsOptional() @trim() @IsString() @MaxLength(120) locationNote?: string | null;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(MAX_LOT_DOCUMENTS) @IsString({ each: true }) @MaxLength(64, { each: true }) documentIds?: string[];
}

export class CreateLotDto extends LotFieldsDto {
  @ApiProperty() @IsString() @MaxLength(64) productId!: string;
  @ApiProperty() @IsInt() @Min(1) siteId!: number;
  @ApiProperty() @trim() @IsString() @Length(1, 60) batchNumber!: string;
  @ApiProperty({ enum: FoodDateType }) @IsEnum(FoodDateType) foodDateType!: FoodDateType;
  @ApiProperty({ enum: StockLotCondition }) @IsEnum(StockLotCondition) condition!: StockLotCondition;
  @ApiProperty({ enum: StockLotSurplusReason }) @IsEnum(StockLotSurplusReason) surplusReason!: StockLotSurplusReason;
}

/** PATCH: only what is sent changes. `documentIds` is the full new list. */
export class UpdateLotDto extends LotFieldsDto {
  @ApiProperty() @IsInt() @Min(0) version!: number;
  @ApiPropertyOptional({ description: 'Can’t change; accepted when it is the same' }) @IsOptional() @IsString() @MaxLength(64) productId?: string;
  @ApiPropertyOptional({ description: 'Can’t change; accepted when it is the same' }) @IsOptional() @IsInt() siteId?: number;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @Length(1, 60) batchNumber?: string;
  @ApiPropertyOptional({ enum: FoodDateType }) @IsOptional() @IsEnum(FoodDateType) foodDateType?: FoodDateType;
  @ApiPropertyOptional({ enum: StockLotCondition }) @IsOptional() @IsEnum(StockLotCondition) condition?: StockLotCondition;
  @ApiPropertyOptional({ enum: StockLotSurplusReason }) @IsOptional() @IsEnum(StockLotSurplusReason) surplusReason?: StockLotSurplusReason;
}
