import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SellMoreDeliveryReason, SellMoreDisposal, SellMoreFormatKey, SellMoreSide } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { VersionDto } from '../buying/buying.dto';
import { MAX_UNITS } from '../common/packaging';
import { SellMorePageDto } from '../common/paging';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : (value as unknown)));

export class OrdersQueryDto extends SellMorePageDto {
  @ApiProperty({ enum: SellMoreSide }) @IsEnum(SellMoreSide) role!: SellMoreSide;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'COMPLETED'], default: 'ACTIVE' }) @IsOptional() @IsIn(['ACTIVE', 'COMPLETED']) tab?: 'ACTIVE' | 'COMPLETED';
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) siteId?: number;
  @ApiPropertyOptional({ description: 'Only orders of this listing (rows and counts)' }) @IsOptional() @IsString() @MaxLength(64) listingId?: string;
}

export class ConfirmOrderDto extends VersionDto {
  @ApiPropertyOptional({ example: '2026-12-16', description: 'Agreed collection or delivery day; a full date-time also works' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}(T.*)?$/) @MaxLength(40) agreedFor?: string;
  @ApiPropertyOptional({ example: '08:00' }) @IsOptional() @Matches(TIME) agreedFrom?: string;
  @ApiPropertyOptional({ example: '10:00' }) @IsOptional() @Matches(TIME) agreedTo?: string;
}

export class InvoiceDto extends VersionDto {
  @ApiProperty({ example: 'INV-2207' }) @trim() @IsString() @Length(1, 60) number!: string;
  @ApiProperty({ example: '14-day terms' }) @trim() @IsString() @Length(1, 100) terms!: string;
  @ApiProperty() @IsString() @MaxLength(64) documentId!: string;
}

export class DispatchDto extends VersionDto {
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(100) carrier?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(100) tracking?: string;
}

class DeliveryReportDto extends VersionDto {
  @ApiPropertyOptional({ nullable: true, type: String }) @IsOptional() @IsString() @MaxLength(1000) details?: string | null;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) @MaxLength(64, { each: true }) photoIds?: string[];
}

export class ReceiveDto extends DeliveryReportDto {
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_UNITS) acceptedQuantity!: number;
  @ApiProperty({ enum: SellMoreFormatKey }) @IsEnum(SellMoreFormatKey) format!: SellMoreFormatKey;
  @ApiPropertyOptional({ enum: SellMoreDeliveryReason, nullable: true }) @IsOptional() @IsEnum(SellMoreDeliveryReason) reason?: SellMoreDeliveryReason | null;
}

export class ReceivePreviewDto {
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_UNITS) acceptedQuantity!: number;
  @ApiProperty({ enum: SellMoreFormatKey }) @IsEnum(SellMoreFormatKey) format!: SellMoreFormatKey;
}

export class RejectDto extends DeliveryReportDto {
  @ApiPropertyOptional({ enum: SellMoreDeliveryReason }) @IsOptional() @IsEnum(SellMoreDeliveryReason) reason?: SellMoreDeliveryReason;
}

export class NotReturnedDto {
  @ApiProperty() @IsInt() @Min(1) @Max(MAX_UNITS) units!: number;
  @ApiProperty({ enum: SellMoreDisposal }) @IsEnum(SellMoreDisposal) reason!: SellMoreDisposal;
}

export class ReturnsDto extends VersionDto {
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_UNITS) returnedUnits!: number;
  @ApiProperty({ type: [NotReturnedDto] }) @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => NotReturnedDto) notReturned!: NotReturnedDto[];
}
