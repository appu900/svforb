import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { PaymentFailureReason, ReceiptAckState, RedemptionMethod, SaversOrderStatus } from '@prisma/client';

/** CONTRACT §C payment-status response (C.3). */
export class SaversPaymentStatusDto {
  @ApiProperty() orderId!: string;
  @ApiProperty({ example: 'SV-7K4D2Q' }) reference!: string;
  @ApiProperty({ enum: SaversOrderStatus, description: 'Stored order status; PAID is never returned (it becomes AWAITING_COLLECTION at once)' })
  status!: SaversOrderStatus;
  @ApiProperty({ enum: PaymentFailureReason, nullable: true, description: 'Set when status is PAYMENT_FAILED' })
  failureReason!: PaymentFailureReason | null;
}

/** CONTRACT §C saved card. */
export class SaversSavedCardDto {
  @ApiProperty({ example: 'pm_…' }) id!: string;
  @ApiProperty({ example: 'visa' }) brand!: string;
  @ApiProperty({ example: '4821' }) last4!: string;
  @ApiProperty({ nullable: true, type: Number }) expMonth!: number | null;
  @ApiProperty({ nullable: true, type: Number }) expYear!: number | null;
}

/** CONTRACT §C C.4 order status (C10 polling). */
export class SaversConsumerOrderStatusDto {
  @ApiProperty() orderId!: string;
  @ApiProperty({ enum: SaversOrderStatus }) status!: SaversOrderStatus;
  @ApiProperty({ description: 'Caller holds an active authorisation and now is inside the window (incl. allowed late time)' })
  canSwipeNow!: boolean;
  @ApiProperty({ format: 'date-time' }) collectionStart!: string;
  @ApiProperty({ format: 'date-time' }) collectionEnd!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) lateUntil!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) collectedAt!: string | null;
  @ApiProperty({ enum: RedemptionMethod, nullable: true }) redemptionMethod!: RedemptionMethod | null;
  @ApiProperty({ enum: ReceiptAckState }) receiptAckState!: ReceiptAckState;
}

export class SaversReceiptAckDto {
  @ApiProperty({ example: 'ACKNOWLEDGED' }) receiptAckState!: string;
}

/** CONTRACT §C C.5 cancel request (S9). */
export class SaversCancelOrderDto {
  @ApiPropertyOptional({ maxLength: 500, description: 'Optional reason from the consumer' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/** CONTRACT §C C.5 cancel-preview response (S9). */
export class SaversCancelPreviewDto {
  @ApiProperty() orderId!: string;
  @ApiProperty() canCancel!: boolean;
  @ApiProperty({ format: 'date-time', description: 'collectionStart − the cancellation cut-off (show in siteTimezone)' }) cancelCutoffAt!: string;
  @ApiProperty({ description: 'What a cancel now refunds (0 when it cannot be cancelled)' }) refundMinor!: number;
  @ApiProperty({ example: 'AUD' }) currency!: string;
  @ApiProperty({ example: 'Australia/Melbourne' }) siteTimezone!: string;
  @ApiProperty({ enum: ['TOO_LATE', 'NOT_CANCELLABLE'], nullable: true, type: String }) blockedReason!: 'TOO_LATE' | 'NOT_CANCELLABLE' | null;
}

/** CONTRACT §C C.5 cancel response (S9). */
export class SaversCancelResultDto {
  @ApiProperty() orderId!: string;
  @ApiProperty({ example: 'CANCELLED_BY_CONSUMER' }) status!: string;
  @ApiProperty() refundMinor!: number;
  @ApiProperty({ example: 'AUD' }) currency!: string;
}
