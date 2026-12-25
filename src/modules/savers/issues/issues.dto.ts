import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SupportIssueReason, SupportIssueStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/** C12.2 (CONTRACT §C, S11c). */
export class SaversIssueCreateDto {
  @ApiProperty({
    enum: SupportIssueReason,
    description:
      'NOT_AS_DESCRIBED (Food not as described) · MISSING_ITEMS · QUALITY_OR_SAFETY (Quality or food safety) · ' +
      "SHOP_CLOSED_OR_NOT_FOUND (Shop closed or couldn't find my order) · OTHER (Something else)",
  })
  @IsEnum(SupportIssueReason)
  reason!: SupportIssueReason;

  @ApiProperty({ maxLength: 1000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  details!: string;

  @ApiPropertyOptional({ type: [String], maxItems: 3, description: '`uploadId`s from POST /internal/savers/uploads/presign' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  photoUploadIds?: string[];
}

export class SaversIssueView {
  @ApiProperty() id!: string;
  @ApiProperty() orderId!: string;
  @ApiProperty({ enum: SupportIssueStatus }) status!: SupportIssueStatus;
  @ApiProperty({ enum: SupportIssueReason }) reason!: SupportIssueReason;
  @ApiProperty() reportedAt!: string;
}

export class SaversIssuePresignDto {
  @ApiProperty({ example: 'image/jpeg', description: 'JPEG, PNG, WebP, HEIC/HEIF' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  contentType!: string;
}

export class SaversIssuePresignResultDto {
  @ApiProperty({ description: 'Put in photoUploadIds when reporting the issue' }) uploadId!: string;
  @ApiProperty({ description: 'Presigned S3 PUT, valid 5 minutes; send the same Content-Type' }) uploadUrl!: string;
}

/** B24 list (CONTRACT B.6). */
export class SaversIssueListQueryDto {
  @ApiPropertyOptional({ enum: ['OPEN', 'RESOLVED'], description: 'OPEN = not resolved yet (OPEN, AWAITING_BUSINESS, AWAITING_ADMIN)' })
  @IsOptional()
  @IsIn(['OPEN', 'RESOLVED'])
  status?: 'OPEN' | 'RESOLVED';

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) siteId?: number;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class SaversIssueReplyDto {
  @ApiProperty({ maxLength: 1000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  message!: string;
}

class SaversIssueLineDto {
  @ApiProperty() name!: string;
  @ApiProperty() quantity!: number;
}

export class SaversBusinessIssueDto {
  @ApiProperty() id!: string;
  @ApiProperty() orderId!: string;
  @ApiProperty({ example: '#7Q2K' }) orderShortRef!: string;
  @ApiProperty() siteId!: number;
  @ApiProperty({ type: [SaversIssueLineDto] }) lines!: SaversIssueLineDto[];
  @ApiProperty({ enum: SupportIssueReason }) reason!: SupportIssueReason;
  @ApiProperty() details!: string;
  @ApiProperty({ type: [String], description: 'Presigned links, valid 15 minutes' }) photoUrls!: string[];
  @ApiProperty() reportedAt!: string;
  @ApiProperty({ nullable: true, type: Number, description: "Saveful's suggested refund (minor units)" })
  proposedRefundMinor!: number | null;
  @ApiProperty({ nullable: true, type: Number, example: 50, description: 'That refund as a whole percent of what the customer paid' })
  proposedRefundPercent!: number | null;
  @ApiProperty() currency!: string;
  @ApiProperty({ enum: SupportIssueStatus }) status!: SupportIssueStatus;
  @ApiProperty({ nullable: true, type: String }) businessReply!: string | null;
  @ApiProperty({ nullable: true, type: String }) businessRepliedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) businessAcceptedAt!: string | null;
  @ApiProperty({ nullable: true, enum: ['FULL_REFUND', 'PARTIAL_REFUND', 'NO_REFUND'], description: 'Once RESOLVED' }) outcome!: string | null;
  @ApiProperty({ nullable: true, type: Number, description: 'What was refunded (minor units)' }) refundMinor!: number | null;
  @ApiProperty({ nullable: true, type: String }) resolvedAt!: string | null;
}

class SaversPaginationDto {
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}

export class SaversBusinessIssuePageDto {
  @ApiProperty({ type: [SaversBusinessIssueDto] }) rows!: SaversBusinessIssueDto[];
  @ApiProperty({ type: SaversPaginationDto }) pagination!: SaversPaginationDto;
}
