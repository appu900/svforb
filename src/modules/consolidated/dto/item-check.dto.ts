import { ConsolidatedProblemReason, ConsolidatedRejectionReason } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty, IsArray, IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max,
  MaxLength, Min, ValidateIf, IsNotEmpty, ValidateNested,
} from 'class-validator';
import { DeclarationAcceptanceDto } from './contribution.dto';

export class ItemCheckLineDto {
  /** The master listing's FoodItem, which is what the charity actually sees. */
  @Type(() => Number) @IsInt() masterFoodItemId!: number;

  @Type(() => Number) @IsNumber() @Min(0) acceptedQtyKg!: number;
  @Type(() => Number) @IsNumber() @Min(0) rejectedQtyKg!: number;
  /** Listed and verified, but not actually there at pickup. */
  @Type(() => Number) @IsNumber() @Min(0) unavailableQtyKg!: number;

  /** Required whenever anything is rejected. */
  @IsEnum(ConsolidatedRejectionReason) @IsOptional()
  rejectionReason?: ConsolidatedRejectionReason;

  /** Required when the reason is OTHER. */
  @IsString() @IsOptional() @MaxLength(500) rejectionNote?: string;
}

export class SubmitItemCheckDto {
  @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => ItemCheckLineDto)
  items!: ItemCheckLineDto[];

  @ValidateNested() @Type(() => DeclarationAcceptanceDto)
  declaration!: DeclarationAcceptanceDto;

  /** The existing collection rating, carried through unchanged. */
  @Type(() => Number) @IsInt() @Min(1) @Max(5) @IsOptional() rating?: number;
  @IsString() @IsOptional() @MaxLength(500) ratingNote?: string;
}

/**
 * A charity reporting a problem with a collection. Sent as multipart form data
 * (photos ride along as files), so every field arrives as a string.
 */
export class ReportProblemDto {
  @IsEnum(ConsolidatedProblemReason) reason!: ConsolidatedProblemReason;

  /** Required for "Something else". */
  @ValidateIf((dto: ReportProblemDto) => dto.reason === ConsolidatedProblemReason.OTHER)
  @IsString() @IsNotEmpty() @MaxLength(1000)
  details?: string;

  /** On (default): Saveful support settles the collection. Off: the charity still confirms it. */
  @Transform(({ value }) => (value === undefined ? true : value === true || value === 'true'))
  @IsBoolean()
  supportHandles: boolean = true;
}
