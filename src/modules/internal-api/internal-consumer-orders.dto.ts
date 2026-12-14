import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  FoodType,
  FulfilmentType,
  GiftState,
  OrderIssueState,
  OrderRefundState,
  ProductKind,
  ReceiptAckState,
  SaversOrderStatus,
} from '@prisma/client';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { CONSUMER_STATUS_LABELS } from '../savers/orders/consumer-status-label';
import { SaversPaginationDto } from './internal-savers.dto';

const SCOPES = ['ACTIVE', 'PAST', 'GIFTS'] as const;
const ROLES = ['PURCHASER', 'NOMINEE', 'GIFT_RECIPIENT'] as const;
const RECIPIENT_NOTE = 'Left out for a gift recipient (R-GFT-03)';

/** CONTRACT §C C.7 My Orders query. */
export class SaversConsumerOrdersQueryDto {
  @ApiProperty({ enum: SCOPES }) @IsIn(SCOPES) scope!: (typeof SCOPES)[number];
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

/** CONTRACT §C C.8 rating request. */
export class SaversRatingDto {
  @ApiProperty({ minimum: 1, maximum: 5, description: 'Five-fork rating' }) @IsInt() @Min(1) @Max(5) score!: number;
}

class SaversOrderRowLineDto {
  @ApiProperty() name!: string;
  @ApiProperty() quantity!: number;
}

class SaversOrderRowGiftDto {
  @ApiProperty({ enum: GiftState }) state!: GiftState;
  @ApiProperty({ nullable: true, type: String }) recipientName!: string | null;
}

/** CONTRACT §C C.7 list row. */
export class SaversConsumerOrderRowDto {
  @ApiProperty() orderId!: string;
  @ApiProperty({ example: 'SV-7K4D2Q' }) reference!: string;
  @ApiProperty({ enum: SaversOrderStatus }) status!: SaversOrderStatus;
  @ApiProperty({ enum: CONSUMER_STATUS_LABELS }) consumerStatusLabel!: string;
  @ApiProperty({ enum: ROLES }) role!: string;
  @ApiProperty({ enum: FulfilmentType }) fulfilmentType!: FulfilmentType;
  @ApiProperty() siteName!: string;
  @ApiProperty({ example: 'Australia/Melbourne' }) siteTimezone!: string;
  @ApiProperty({ format: 'date-time' }) collectionStart!: string;
  @ApiProperty({ format: 'date-time' }) collectionEnd!: string;
  @ApiProperty({ type: [SaversOrderRowLineDto] }) lines!: SaversOrderRowLineDto[];
  @ApiPropertyOptional({ description: RECIPIENT_NOTE }) totalMinor?: number;
  @ApiPropertyOptional({ example: 'AUD', description: RECIPIENT_NOTE }) currency?: string;
  @ApiProperty({ type: SaversOrderRowGiftDto, nullable: true, description: 'Null unless the order is or was a gift; null for a nominee' })
  gift!: SaversOrderRowGiftDto | null;
  @ApiProperty({ enum: ReceiptAckState }) receiptAckState!: ReceiptAckState;
}

export class SaversConsumerOrdersPageDto {
  @ApiProperty({ type: [SaversConsumerOrderRowDto] }) rows!: SaversConsumerOrderRowDto[];
  @ApiProperty({ type: SaversPaginationDto }) pagination!: SaversPaginationDto;
}

class SaversOrderSiteDto {
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) address!: string | null;
  @ApiProperty({ nullable: true, type: Number }) lat!: number | null;
  @ApiProperty({ nullable: true, type: Number }) lng!: number | null;
  @ApiProperty({ example: 'Australia/Melbourne' }) siteTimezone!: string;
}

class SaversOrderLineDto {
  @ApiProperty({ description: 'Order line public id (rating route)' }) lineId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() quantity!: number;
  @ApiProperty({ enum: ProductKind }) kind!: ProductKind;
  @ApiProperty({ enum: FoodType }) foodType!: FoodType;
  @ApiProperty() categoryKey!: string;
  @ApiPropertyOptional({ description: RECIPIENT_NOTE }) unitPriceMinor?: number;
  @ApiProperty({ nullable: true, type: Number, description: 'The caller’s rating (1–5) of this line' }) rating!: number | null;
}

class SaversOrderGiftDto extends SaversOrderRowGiftDto {
  @ApiProperty({ nullable: true, type: String }) message!: string | null;
}

class SaversOrderRefundDto {
  @ApiProperty({ enum: OrderRefundState }) state!: OrderRefundState;
  @ApiProperty() refundedMinor!: number;
}

class SaversOrderIssueDto {
  @ApiProperty({ enum: OrderIssueState }) state!: OrderIssueState;
}

class SaversOrderRatingDto {
  @ApiProperty({ description: 'The caller is the food recipient of a collected order' }) allowed!: boolean;
}

/** CONTRACT §C order detail (C.7). */
export class SaversConsumerOrderDetailDto {
  @ApiProperty() orderId!: string;
  @ApiProperty({ example: 'SV-7K4D2Q' }) reference!: string;
  @ApiProperty({ enum: SaversOrderStatus }) status!: SaversOrderStatus;
  @ApiProperty({ enum: CONSUMER_STATUS_LABELS }) consumerStatusLabel!: string;
  @ApiProperty({ enum: FulfilmentType }) fulfilmentType!: FulfilmentType;
  @ApiProperty({ enum: ROLES }) role!: string;
  @ApiProperty({ type: SaversOrderSiteDto }) site!: SaversOrderSiteDto;
  @ApiProperty({ type: [SaversOrderLineDto] }) lines!: SaversOrderLineDto[];
  @ApiPropertyOptional({ description: RECIPIENT_NOTE }) totalMinor?: number;
  @ApiPropertyOptional({ example: 'AUD', description: RECIPIENT_NOTE }) currency?: string;
  @ApiPropertyOptional({ description: 'Purchaser only' }) savingMinor?: number;
  @ApiProperty({ format: 'date-time' }) collectionStart!: string;
  @ApiProperty({ format: 'date-time' }) collectionEnd!: string;
  @ApiProperty() canSwipeNow!: boolean;
  @ApiProperty({ description: 'Purchaser only; false for others' }) canCancel!: boolean;
  @ApiProperty({ format: 'date-time', nullable: true, type: String, description: 'Purchaser only' }) cancelCutoffAt!: string | null;
  @ApiProperty({ nullable: true, type: String, example: '482913', description: 'Only for a caller with an active authorisation while awaiting collection' })
  code!: string | null;
  @ApiProperty({ type: SaversOrderGiftDto, nullable: true }) gift!: SaversOrderGiftDto | null;
  @ApiProperty({ type: SaversOrderRefundDto, nullable: true, description: 'Null for a gift recipient' }) refund!: SaversOrderRefundDto | null;
  @ApiProperty({ type: SaversOrderIssueDto }) issue!: SaversOrderIssueDto;
  @ApiProperty({ enum: ReceiptAckState }) receiptAckState!: ReceiptAckState;
  @ApiProperty({ type: SaversOrderRatingDto }) rating!: SaversOrderRatingDto;
  @ApiProperty({ nullable: true, type: String, description: 'Always null for now: the app builds the receipt from these fields' })
  receiptUrl!: string | null;
}

/** CONTRACT §C C.8 rating response. */
export class SaversRatingResultDto {
  @ApiProperty() lineId!: string;
  @ApiProperty({ minimum: 1, maximum: 5 }) score!: number;
}

/** CONTRACT §C C.9 anonymise response. */
export class SaversAnonymiseResultDto {
  @ApiProperty({ format: 'date-time' }) anonymisedAt!: string;
  @ApiProperty({ description: 'Upcoming orders cancelled and refunded because of the deletion' }) cancelledOrders!: number;
}
