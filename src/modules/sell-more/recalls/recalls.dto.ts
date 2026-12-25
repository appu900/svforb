import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SellMoreSide } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsEnum, IsInt, IsOptional, IsString, Length, Matches, MaxLength, Min, ValidateNested } from 'class-validator';
import { SellMorePageDto } from '../common/paging';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : (value as unknown)));

export class RecallBatchDto {
  @ApiProperty() @IsString() @MaxLength(64) productId!: string;
  @ApiProperty({ example: 'L2391', description: 'Spaces and capitals don’t matter' }) @trim() @IsString() @Length(1, 60) batchNumber!: string;
}

export class RecallContactDto {
  @ApiProperty() @trim() @IsString() @Length(2, 100) name!: string;
  @ApiProperty() @trim() @IsString() @Matches(/^[+()\d\s-]{6,20}$/, { message: 'phone must be a phone number' }) phone!: string;
  @ApiProperty() @trim() @IsEmail() @MaxLength(200) email!: string;
}

export class RecallDto extends RecallBatchDto {
  @ApiProperty() @trim() @IsString() @Length(3, 500) reason!: string;
  @ApiProperty({ description: 'What buyers should do' }) @trim() @IsString() @Length(3, 1000) instructions!: string;
  @ApiProperty({ type: RecallContactDto }) @ValidateNested() @Type(() => RecallContactDto) contact!: RecallContactDto;
  @ApiProperty() @IsBoolean() legalConfirmed!: boolean;
}

export class AdminRecallBatchDto extends RecallBatchDto {
  @ApiProperty() @IsInt() @Min(1) organisationId!: number;
}

export class AdminRecallDto extends RecallDto {
  @ApiProperty() @IsInt() @Min(1) organisationId!: number;
}

export class RecallUpdateDto {
  @ApiProperty() @trim() @IsString() @Length(3, 1000) text!: string;
}

export class RecallsQueryDto extends SellMorePageDto {
  @ApiPropertyOptional({ enum: SellMoreSide, default: 'SELLER' }) @IsOptional() @IsEnum(SellMoreSide) role?: SellMoreSide;
}

export class AdminRecallsQueryDto extends SellMorePageDto {
  @ApiPropertyOptional({ description: 'Business, product or batch' }) @IsOptional() @trim() @IsString() @MaxLength(100) q?: string;
}
