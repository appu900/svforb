import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';
import { RECURRING_WEEKDAYS } from '../recurring/recurring.schedule';

const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Savers collection hours (R-LST-03 warning). */
export class SaversCollectionHoursDto {
  @ApiPropertyOptional({ enum: RECURRING_WEEKDAYS, isArray: true, example: ['MON', 'TUE', 'WED', 'THU', 'FRI'] })
  @IsArray()
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsIn(RECURRING_WEEKDAYS, { each: true })
  days!: string[];

  @ApiPropertyOptional({ example: '15:00', description: 'Site-local HH:mm' })
  @Matches(LOCAL_TIME, { message: 'start must be HH:mm' })
  start!: string;

  @ApiPropertyOptional({ example: '19:00', description: 'Site-local HH:mm, after start' })
  @Matches(LOCAL_TIME, { message: 'end must be HH:mm' })
  end!: string;
}

/** PUT /savers/sites/:siteId/settings (CONTRACT B.3 site defaults). Fields left out keep their value; null clears. */
export class SaversSiteSettingsDto {
  @ApiPropertyOptional({ nullable: true, example: '16:00', description: 'Site-local HH:mm prefilled as the collection start (B06)' })
  @IsOptional()
  @Matches(LOCAL_TIME, { message: 'defaultWindowStartLocal must be HH:mm' })
  defaultWindowStartLocal?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '18:00', description: 'Site-local HH:mm; at or before the start = the next day' })
  @IsOptional()
  @Matches(LOCAL_TIME, { message: 'defaultWindowEndLocal must be HH:mm' })
  defaultWindowEndLocal?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 500, description: 'Prefilled storage & collection instructions' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  collectionInstructions?: string | null;

  @ApiPropertyOptional({ nullable: true, type: SaversCollectionHoursDto, description: 'null = use the site’s collection hours' })
  @IsOptional()
  @ValidateNested()
  @Type(() => SaversCollectionHoursDto)
  collectionHours?: SaversCollectionHoursDto | null;
}
