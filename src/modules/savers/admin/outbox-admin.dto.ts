import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OutboxStatus } from '@prisma/client';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class SaversOutboxReplayDto {
  @ApiPropertyOptional({ example: 'sv1 was down for maintenance; re-sending', description: 'Required (SAVERS_REASON_REQUIRED when blank)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/** CONTRACT §E outbox item. */
export class SaversOutboxEventDto {
  @ApiProperty({ example: '7d3e0c52-1f7a-4b39-9a51-2f0f4f7a1b10', description: 'eventId' }) id!: string;
  @ApiProperty({ example: 'savers.listing.published' }) type!: string;
  @ApiProperty({ enum: OutboxStatus, example: OutboxStatus.PENDING }) status!: OutboxStatus;
  @ApiProperty({ example: 0 }) attempts!: number;
  @ApiProperty({ nullable: true, type: String, example: null }) lastError!: string | null;
}
