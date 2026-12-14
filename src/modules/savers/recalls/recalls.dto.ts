import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';

/** CONTRACT B.6 `POST /savers/recalls` (S11c, R-ORD-36). */
export class SaversRecallDto {
  @ApiProperty({ example: 'L2391', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  batchNumber!: string;

  @ApiPropertyOptional({ description: 'Product public id: only that product’s listings and lines' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  productId?: string;

  @ApiProperty({ maxLength: 500, description: 'Required (SAVERS_REASON_REQUIRED when blank)' })
  @IsString()
  @MaxLength(500)
  reason!: string;

  @ApiProperty({ maxLength: 1000, description: 'What customers should do, sent in the recall alert' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  instructions!: string;
}

/** CONTRACT §E `POST /admin/savers/recalls`: the same, for an organisation chosen by Saveful. */
export class SaversAdminRecallDto extends SaversRecallDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  organisationId!: number;
}

export class SaversRecallResultDto {
  @ApiProperty() recallId!: string;
  @ApiProperty({ description: 'Paid orders with a line of the batch (alerted)' }) affectedOrders!: number;
  @ApiProperty({ description: 'Listings of the batch taken off sale (REMOVED)' }) removedListings!: number;
  @ApiProperty({ description: 'Of the affected orders, those awaiting collection: cancelled with a full refund' })
  cancelledOrders!: number;
}
