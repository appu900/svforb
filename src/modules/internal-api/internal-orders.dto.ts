import { ApiProperty } from '@nestjs/swagger';
import { PaymentFailureReason, SaversOrderStatus } from '@prisma/client';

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
