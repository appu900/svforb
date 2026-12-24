import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { AU_STATES } from '../../marketplace-core/verification/verification.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SaversFoodRegistrationDto {
  @ApiProperty({ enum: AU_STATES }) @IsIn(AU_STATES) state!: (typeof AU_STATES)[number];

  @ApiProperty({ maxLength: 64 }) @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(64) number!: string;
}

/** POST /savers/activation/food-safety (CONTRACT B.1). */
export class SaversFoodSafetyDto {
  @ApiProperty({ type: [SaversFoodRegistrationDto], description: 'One per state; replaces the stored list' })
  @IsArray()
  @ArrayMaxSize(AU_STATES.length)
  @ValidateNested({ each: true })
  @Type(() => SaversFoodRegistrationDto)
  foodRegistrations!: SaversFoodRegistrationDto[];

  @ApiProperty({ enum: [true], description: 'Public & product liability insurance confirmed' })
  @IsIn([true], { message: 'insuranceConfirmed must be true' })
  insuranceConfirmed!: true;

  @ApiProperty({ maxLength: 2000, description: 'The declaration text exactly as shown (stored verbatim)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  declarationText!: string;
}

/** PUT /savers/activation/sites. */
export class SaversActivationSitesDto {
  @ApiProperty({ type: [Number] })
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  siteIds!: number[];
}

/** PUT /savers/activation/business-details (B00 step 1). */
export class SaversBusinessDetailsDto {
  @ApiProperty({ example: '53 004 085 616', description: '11 digits; spaces allowed' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  abn!: string;
}

export const SITE_WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** PUT /savers/activation/sites/:siteId/details (B00 step 4, R-ACT-05): everything a site needs besides its address. */
export class SaversSiteDetailsDto {
  @ApiProperty({ enum: SITE_WEEKDAYS, isArray: true, example: ['mon', 'tue', 'wed', 'thu', 'fri'] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(SITE_WEEKDAYS, { each: true })
  collectionDays!: string[];

  @ApiProperty({ example: '15:00', description: 'Site-local HH:mm' })
  @Matches(LOCAL_TIME, { message: 'collectionStartTime must be HH:mm' })
  collectionStartTime!: string;

  @ApiProperty({ example: '18:00', description: 'Site-local HH:mm, after the start' })
  @Matches(LOCAL_TIME, { message: 'collectionEndTime must be HH:mm' })
  collectionEndTime!: string;

  @ApiProperty({ maxLength: 500, example: 'Collect at the front counter.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  collectionInstructions!: string;

  @ApiProperty({ example: 'Australia/Melbourne', description: 'IANA timezone' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  timezone!: string;
}

export const PAYOUT_LINK_TARGETS = ['APP', 'PORTAL'] as const;
export type PayoutLinkTarget = (typeof PAYOUT_LINK_TARGETS)[number];

/** POST /savers/activation/payout-link. */
export class SaversPayoutLinkDto {
  @ApiProperty({ enum: PAYOUT_LINK_TARGETS }) @IsIn(PAYOUT_LINK_TARGETS) target!: PayoutLinkTarget;
}

/** GET /savers/activation/stripe-return (public). */
export class SaversStripeReturnQueryDto {
  @ApiProperty({ enum: PAYOUT_LINK_TARGETS }) @IsIn(PAYOUT_LINK_TARGETS) target!: PayoutLinkTarget;

  @ApiProperty({ enum: ['RETURN', 'REFRESH'] }) @IsIn(['RETURN', 'REFRESH']) result!: 'RETURN' | 'REFRESH';
}

/** POST /savers/activation/activate. */
export class SaversActivateDto {
  @ApiProperty({ example: 'savers-business-2026-12' }) @IsString() @IsNotEmpty() @MaxLength(100) termsVersion!: string;

  @ApiProperty({ description: 'The terms box was ticked' }) @IsBoolean() accepted!: boolean;
}
