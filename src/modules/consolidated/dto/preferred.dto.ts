import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength, ValidateNested,
} from 'class-validator';

/**
 * Preferred charities (docs/preferred-charities/SPEC.md §9).
 *
 * The 3-charity limit (BR3) is enforced in the service so it answers with
 * PC_TOO_MANY_CHARITIES rather than a generic validation message.
 */

/** `?siteIds=812,640` or `?siteIds=812&siteIds=640` → [812, 640]. */
function toIntList({ value }: { value: unknown }): number[] | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = Array.isArray(value) ? value : String(value).split(',');
  return raw
    .map((v) => String(v).trim())
    .filter(Boolean)
    .map((v) => Number(v));
}

/** `GET /consolidated/groups/:groupId/charity-options` (SPEC §9.1). */
export class CharityOptionsQueryDto {
  @Type(() => Number) @IsInt() @IsOptional() pointId?: number;
  @IsString() @IsOptional() @MaxLength(100) q?: string;
  @Transform(toIntList) @IsArray() @IsOptional() @IsInt({ each: true }) @ArrayMaxSize(20)
  siteIds?: number[];
}

/** `GET /consolidated/charity/invitations?status=open|all` (SPEC §9.5). */
export class InvitationListQueryDto {
  @IsIn(['open', 'all']) @IsOptional() status?: 'open' | 'all';
}

export class ChilledFoodAnswerDto {
  @Type(() => Number) @IsInt() siteId!: number;
  /** Boolean only — a string "true" is rejected rather than coerced. */
  @IsBoolean() acceptsChilledFood!: boolean;
}

/** `PUT /consolidated/charity/chilled-food` (SPEC §9.6). */
export class SaveChilledFoodDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ChilledFoodAnswerDto)
  sites!: ChilledFoodAnswerDto[];
}
