import { ApiPropertyOptional, OmitType, PartialType, ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { SaversCreateListingDto } from '../listings/listings.dto';
import { RECURRING_WEEKDAYS } from './recurring.schedule';

const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * The listing fields a rule repeats: CONTRACT B.3 create body without the site-specific times, the food date (worked
 * out per occurrence), the batch number and saveAsProduct.
 */
class SaversRecurringTemplateDto extends OmitType(SaversCreateListingDto, [
  'availableFrom',
  'collectionStart',
  'collectionEnd',
  'foodDate',
  'batchNumber',
  'saveAsProduct',
] as const) {}

/** POST /savers/recurring-rules (S14a, SPEC §5.8). */
export class SaversCreateRecurringRuleDto extends SaversRecurringTemplateDto {
  @ApiProperty({ enum: RECURRING_WEEKDAYS, isArray: true, example: ['MON', 'TUE', 'WED', 'THU', 'FRI'], description: 'Site-local weekdays' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsIn(RECURRING_WEEKDAYS, { each: true })
  daysOfWeek!: string[];

  @ApiProperty({ example: '16:00', description: 'Site-local HH:mm' })
  @Matches(LOCAL_TIME, { message: 'windowStartLocal must be HH:mm' })
  windowStartLocal!: string;

  @ApiProperty({ example: '18:00', description: 'Site-local HH:mm; at or before the start = the next day (at most 24 h)' })
  @Matches(LOCAL_TIME, { message: 'windowEndLocal must be HH:mm' })
  windowEndLocal!: string;

  @ApiPropertyOptional({ nullable: true, example: '10:00', description: 'Site-local HH:mm on the day; null = as soon as published' })
  @IsOptional()
  @Matches(LOCAL_TIME, { message: 'availableFromLocal must be HH:mm' })
  availableFromLocal?: string | null;

  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 30, description: 'USE_BY / BEST_BEFORE: food date = collection day + this many days' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(30)
  foodDateOffsetDays?: number;

  @ApiPropertyOptional({ default: false, description: 'Publish generated listings without asking, while the declaration is under 7 days old' })
  @IsOptional()
  @IsBoolean()
  autoPublish?: boolean;

  @ApiPropertyOptional({ description: 'The rule declaration (R-LST-07); required with autoPublish. Sending it renews it for 7 days' })
  @IsOptional()
  @IsBoolean()
  declarationAccepted?: boolean;

  @ApiPropertyOptional({ example: 'savers-business-2026-12', description: 'With declarationAccepted' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  termsVersion?: string;

  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() active?: boolean;
}

/** PATCH /savers/recurring-rules/:id: any field except siteId, productId and kind. Applies to occurrences not yet generated. */
export class SaversUpdateRecurringRuleDto extends PartialType(OmitType(SaversCreateRecurringRuleDto, ['siteId', 'productId', 'kind'] as const)) {}

/** GET /savers/recurring-rules. */
export class SaversRecurringRuleListQueryDto {
  @ApiPropertyOptional({ description: 'Leave out for every site in reach' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  siteId?: number;

  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
