import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SellMoreBusinessType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, Equals, IsArray, IsBoolean, IsEmail, IsEnum, IsIn, IsOptional, IsString, Length, Matches, MaxLength, ValidateNested } from 'class-validator';
import { AU_STATES, AuState } from '../../marketplace-core/verification/verification.service';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : (value as unknown)));

export class SellMoreRolesDto {
  @ApiProperty() @IsBoolean() seller!: boolean;
  @ApiProperty() @IsBoolean() buyer!: boolean;
}

export class SellMoreFoodRegistrationDto {
  @ApiProperty({ enum: AU_STATES }) @IsIn(AU_STATES) state!: AuState;
  @ApiProperty() @trim() @IsString() @Length(1, 64) number!: string;
}

/** PUT /sell-more/setup */
export class SellMoreSetupDto {
  @ApiProperty({ type: SellMoreRolesDto }) @ValidateNested() @Type(() => SellMoreRolesDto) roles!: SellMoreRolesDto;
  @ApiProperty({ enum: SellMoreBusinessType }) @IsEnum(SellMoreBusinessType) businessType!: SellMoreBusinessType;
  @ApiProperty() @trim() @IsString() @Length(2, 100) contactName!: string;
  @ApiProperty() @trim() @IsString() @Matches(/^[+()\d\s-]{6,20}$/, { message: 'contactPhone must be a phone number' }) contactPhone!: string;
  @ApiProperty() @trim() @IsEmail() @MaxLength(200) contactEmail!: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(20) abn?: string;
  @ApiPropertyOptional({ type: [SellMoreFoodRegistrationDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => SellMoreFoodRegistrationDto)
  foodRegistrations?: SellMoreFoodRegistrationDto[];
}

export class SellMoreSubmitDto {
  @ApiProperty() @IsString() @Length(1, 40) termsVersion!: string;
  @ApiProperty() @Equals(true, { message: 'accepted must be true' }) accepted!: true;
}

export class SellMoreMemberDto {
  @ApiProperty() @IsBoolean() canSell!: boolean;
  @ApiProperty() @IsBoolean() canBuy!: boolean;
}
