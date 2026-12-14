import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StoreClosureReason } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

/** CONTRACT B.4 close-today request (S9b). */
export class SaversCloseTodayDto {
  @ApiProperty({ enum: StoreClosureReason, description: 'Required (SPEC §5.9)' })
  @IsEnum(StoreClosureReason)
  reason!: StoreClosureReason;

  @ApiPropertyOptional({ maxLength: 500, description: 'Optional detail, kept for the business and Saveful (not sent to customers)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class SaversCloseOrderLineDto {
  @ApiProperty() name!: string;
  @ApiProperty() quantity!: number;
}

export class SaversCloseOrderDto {
  @ApiProperty() orderId!: string;
  @ApiProperty({ example: 'SV-7K2M9Q' }) reference!: string;
  @ApiProperty({ example: '#M9Q' }) shortRef!: string;
  @ApiProperty({ type: [SaversCloseOrderLineDto] }) lines!: SaversCloseOrderLineDto[];
  @ApiProperty({ description: 'What the customer gets back (minor units)' }) grossMinor!: number;
}

export class SaversCloseListingDto {
  @ApiProperty({ description: 'Listing public id' }) id!: string;
  @ApiProperty() name!: string;
}

/** CONTRACT B.4 close-preview response. */
export class SaversClosePreviewDto {
  @ApiProperty({ type: [SaversCloseOrderDto], description: "Today's paid orders still awaiting collection: cancelled and refunded in full" })
  ordersToRefund!: SaversCloseOrderDto[];

  @ApiProperty({ type: [SaversCloseListingDto], description: "Today's listings that will be paused (scheduled ones are withdrawn)" })
  listingsToPause!: SaversCloseListingDto[];

  @ApiProperty({ description: 'Processing fees on those refunds, charged to the business (R-PAY-04), minor units' })
  feeChargedToBusinessMinorEstimate!: number;
}

/** CONTRACT B.4 close-today response. */
export class SaversCloseResultDto {
  @ApiProperty({ description: 'Orders cancelled and refunded' }) refundedOrders!: number;
  @ApiProperty({ description: 'Listings paused or withdrawn' }) pausedListings!: number;
}
