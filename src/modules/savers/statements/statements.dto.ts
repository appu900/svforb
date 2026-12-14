import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { SaversPaginationDto } from '../insights/insights.dto';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export class SaversStatementsQueryDto {
  @ApiPropertyOptional({ example: '2026-01', description: 'First month, YYYY-MM (inclusive)' })
  @IsOptional()
  @Matches(MONTH, { message: 'from must be YYYY-MM' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12', description: 'Last month, YYYY-MM (inclusive)' })
  @IsOptional()
  @Matches(MONTH, { message: 'to must be YYYY-MM' })
  to?: string;

  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class SaversStatementIdParamDto {
  @ApiProperty({ description: 'Statement id' }) @Matches(/^[a-z0-9]{20,40}$/, { message: 'id is not a statement id' }) id!: string;
}

export class SaversStatementRowDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '2026-11' }) period!: string;
  @ApiProperty({ example: 'AUD' }) currency!: string;
  @ApiProperty() grossMinor!: number;
  @ApiProperty() feesMinor!: number;
  @ApiProperty() commissionMinor!: number;
  @ApiProperty() refundsMinor!: number;
  @ApiProperty() netMinor!: number;
  @ApiProperty() donatedBySavefulMinor!: number;
}

export class SaversStatementsDto {
  @ApiProperty({ type: [SaversStatementRowDto] }) rows!: SaversStatementRowDto[];
  @ApiProperty({ type: SaversPaginationDto, description: 'Additive (S13)' }) pagination!: SaversPaginationDto;
}
