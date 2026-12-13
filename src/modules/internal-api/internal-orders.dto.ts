import { ApiProperty } from '@nestjs/swagger';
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
