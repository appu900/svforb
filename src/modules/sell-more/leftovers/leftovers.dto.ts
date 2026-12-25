import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SellMoreDisposal } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDate, IsDefined, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { MAX_UNITS } from '../common/packaging';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : (value as unknown)));

export class SellAgainDto {
  @ApiProperty({ description: 'Single products as a number, or { format, amount }', oneOf: [{ type: 'number' }, { type: 'object' }] })
  @IsDefined()
  quantity!: unknown;

  @ApiPropertyOptional({ description: 'Only part of what is left; the rest stays here' }) @IsOptional() @IsBoolean() split?: boolean;
}

export class LeftoverToSaversDto {
  @ApiProperty({ description: 'Single products; for cartons a whole number of cartons' }) @IsInt() @Min(1) @Max(MAX_UNITS) units!: number;
  @ApiProperty({ enum: ['UNIT', 'CARTON'] }) @IsIn(['UNIT', 'CARTON']) format!: 'UNIT' | 'CARTON';
  @ApiProperty({ description: 'Where the public collects it' }) @IsInt() @Min(1) siteId!: number;
  @ApiProperty({ description: 'Allergens, name and address, and dates are on every pack' }) @IsBoolean() retailLabelsConfirmed!: boolean;
  @ApiPropertyOptional({ description: 'Needed when the listing had a resale limit' }) @IsOptional() @IsBoolean() resaleLimitConfirmed?: boolean;
}

export class LeftoverDonateDto {
  @ApiProperty() @IsInt() @Min(1) @Max(MAX_UNITS) units!: number;
  @ApiProperty({ example: 480 }) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(1_000_000) weightKg!: number;
  @ApiProperty() @Type(() => Date) @IsDate() pickupFrom!: Date;
  @ApiProperty() @Type(() => Date) @IsDate() pickupBy!: Date;
  @ApiProperty() @IsBoolean() declarationAccepted!: boolean;
}

export class LeftoverEntryDto {
  @ApiProperty() @IsInt() @Min(1) @Max(MAX_UNITS) units!: number;
  @ApiProperty({ enum: SellMoreDisposal }) @IsEnum(SellMoreDisposal) outcome!: SellMoreDisposal;
  @ApiPropertyOptional({ nullable: true, type: String }) @IsOptional() @trim() @IsString() @MaxLength(500) note?: string | null;
}

export class LeftoverRecordDto {
  @ApiProperty({ type: [LeftoverEntryDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => LeftoverEntryDto) entries!: LeftoverEntryDto[];
}
