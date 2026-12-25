import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ProductKind } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Matches, Min } from 'class-validator';
import { ALLOW_LATE_MINUTES } from './collections.constants';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const IDEMPOTENCY_KEY = UUID;

export class SaversCollectionsQueryDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) siteId!: number;

  @ApiPropertyOptional({ example: '2026-11-30', description: 'Local date at the site; default today there' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;
}

export class SaversVerifyCodeDto {
  @ApiProperty() @IsInt() @Min(1) siteId!: number;
  @ApiProperty({ example: '482761', description: 'Six digits' }) @Matches(/^\d{6}$/) code!: string;
}

export class SaversHandoverDto {
  @ApiProperty() @IsInt() @Min(1) siteId!: number;
}

export class SaversAllowLateDto {
  @ApiProperty({ enum: ALLOW_LATE_MINUTES }) @IsIn([...ALLOW_LATE_MINUTES]) minutes!: number;
}

// ─── responses (CONTRACT B.5) ─────────────────────────────────────────────────

export class SaversCollectionLineDto {
  @ApiProperty() name!: string;
  @ApiProperty() quantity!: number;
  @ApiProperty({ enum: ProductKind }) kind!: ProductKind;
  @ApiProperty({ nullable: true, type: String, description: "The listing's picture" }) imageUrl!: string | null;
}

export class SaversCollectionOrderDto {
  @ApiProperty() orderId!: string;
  @ApiProperty({ example: '#A7D4' }) shortRef!: string;
  @ApiProperty({ type: [SaversCollectionLineDto] }) lines!: SaversCollectionLineDto[];
  @ApiProperty({ example: 'PAID' }) paymentStatus!: string;
  @ApiProperty() giftOrNominee!: boolean;
}

export class SaversVerifiedOrderDto extends SaversCollectionOrderDto {
  @ApiProperty({ format: 'date-time' }) collectionStart!: string;
  @ApiProperty({ format: 'date-time' }) collectionEnd!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) lateUntil!: string | null;
}

export class SaversJustCollectedDto {
  @ApiProperty() orderId!: string;
  @ApiProperty() shortRef!: string;
  @ApiProperty({ type: [SaversCollectionLineDto] }) lines!: SaversCollectionLineDto[];
  @ApiProperty({ format: 'date-time' }) collectedAt!: string;
  @ApiProperty({ enum: ['CONSUMER_SWIPE', 'RETAILER_CODE'] }) method!: string;
}

export class SaversCollectionWindowDto {
  @ApiProperty({ format: 'date-time' }) windowStart!: string;
  @ApiProperty({ format: 'date-time' }) windowEnd!: string;
  @ApiProperty({ type: [SaversCollectionOrderDto] }) orders!: SaversCollectionOrderDto[];
}

export class SaversInGraceDto {
  @ApiProperty() orderId!: string;
  @ApiProperty() shortRef!: string;
  @ApiProperty({ type: [SaversCollectionLineDto] }) lines!: SaversCollectionLineDto[];
  @ApiProperty({ format: 'date-time' }) graceEndsAt!: string;
  @ApiProperty({ format: 'date-time' }) windowStart!: string;
  @ApiProperty({ format: 'date-time' }) windowEnd!: string;
}

export class SaversNoShowRowDto {
  @ApiProperty() orderId!: string;
  @ApiProperty() shortRef!: string;
  @ApiProperty({ type: [SaversCollectionLineDto] }) lines!: SaversCollectionLineDto[];
  @ApiProperty({ format: 'date-time' }) windowStart!: string;
  @ApiProperty({ format: 'date-time' }) windowEnd!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Opens Remaining Food (B16)' }) listingId!: string | null;
}

export class SaversAfterWindowDto {
  @ApiProperty({ type: [SaversInGraceDto] }) inGrace!: SaversInGraceDto[];
  @ApiProperty({ type: [SaversNoShowRowDto] }) noShows!: SaversNoShowRowDto[];
}

export class SaversCollectionCountsDto {
  @ApiProperty() awaitingOrders!: number;
  @ApiProperty() itemsToPrepare!: number;
}

export class SaversCollectionsDto {
  @ApiProperty({ example: 'Australia/Melbourne' }) siteTimezone!: string;
  @ApiProperty({ type: [SaversJustCollectedDto] }) justCollected!: SaversJustCollectedDto[];
  @ApiProperty({ type: [SaversCollectionWindowDto] }) awaiting!: SaversCollectionWindowDto[];
  @ApiProperty({ type: SaversAfterWindowDto }) afterWindow!: SaversAfterWindowDto;
  @ApiProperty({ type: SaversCollectionCountsDto }) counts!: SaversCollectionCountsDto;
}

export class SaversPreparationWindowDto {
  @ApiProperty({ format: 'date-time' }) windowStart!: string;
  @ApiProperty({ format: 'date-time' }) windowEnd!: string;
  @ApiProperty() items!: number;
  @ApiProperty({ type: [SaversCollectionLineDto] }) products!: SaversCollectionLineDto[];
}

export class SaversPreparationDto {
  @ApiProperty() orders!: number;
  @ApiProperty() items!: number;
  @ApiProperty({ type: [SaversPreparationWindowDto] }) windows!: SaversPreparationWindowDto[];
}

export class SaversRedemptionDto {
  @ApiProperty({ example: 'COLLECTED' }) status!: string;
  @ApiProperty({ format: 'date-time' }) collectedAt!: string;
}

export class SaversAllowLateResponseDto {
  @ApiProperty() orderId!: string;
  @ApiProperty({ format: 'date-time' }) lateUntil!: string;
}
