import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CollectionInviteKind, CollectionInviteStatus, FoodDateType, FoodType, ProductKind } from '@prisma/client';
import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { INVITE_MESSAGE_MAX, INVITE_RECIPIENT_NAME_MAX } from '../savers/orders/invite.service';

/** A 32-byte base64url token is 43 characters; anything far longer is not one of ours. */
const TOKEN_MAX = 128;

/** CONTRACT §C C.6 create request (C08B / C08C). */
export class SaversCreateInviteDto {
  @ApiProperty({ enum: CollectionInviteKind })
  @IsEnum(CollectionInviteKind)
  kind!: CollectionInviteKind;

  @ApiPropertyOptional({ maxLength: INVITE_RECIPIENT_NAME_MAX, description: 'Required for GIFT (R-GFT-02); optional for NOMINEE' })
  @ValidateIf((o: SaversCreateInviteDto) => o.kind === CollectionInviteKind.GIFT || (o.recipientName !== undefined && o.recipientName !== null))
  @IsString()
  @IsNotEmpty()
  @MaxLength(INVITE_RECIPIENT_NAME_MAX)
  recipientName?: string;

  @ApiPropertyOptional({ maxLength: INVITE_MESSAGE_MAX, description: 'Optional message (R-GFT-02)' })
  @IsOptional()
  @IsString()
  @MaxLength(INVITE_MESSAGE_MAX)
  message?: string;
}

/** CONTRACT §C C.6 accept / decline request. */
export class SaversInviteTokenDto {
  @ApiProperty({ description: 'The token from the share URL' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(TOKEN_MAX)
  token!: string;
}

/** CONTRACT §C C.6 resolve query. */
export class SaversResolveInviteQueryDto extends SaversInviteTokenDto {}

/** CONTRACT §C C.6 create response (201). */
export class SaversInviteCreatedDto {
  @ApiProperty() inviteId!: string;
  @ApiProperty({ enum: CollectionInviteKind }) kind!: CollectionInviteKind;
  @ApiProperty({ example: 'https://admin.saveful.app/savers/gift/…', description: 'Share link; sv1 builds the share text around it' }) url!: string;
  @ApiProperty({ format: 'date-time', description: 'collectionEnd + the no-show grace' }) expiresAt!: string;
}

/** CONTRACT §C C.6 revoke / decline response. */
export class SaversInviteStatusDto {
  @ApiProperty() inviteId!: string;
  @ApiProperty({ enum: CollectionInviteStatus }) status!: CollectionInviteStatus;
}

/** CONTRACT §C C.6 accept response. */
export class SaversInviteAcceptedDto {
  @ApiProperty({ description: 'Order publicId; the recipient opens it with the order routes' }) orderId!: string;
  @ApiProperty({ enum: ['NOMINEE', 'GIFT_RECIPIENT'] }) role!: 'NOMINEE' | 'GIFT_RECIPIENT';
}

class SaversInviteSiteDto {
  @ApiProperty() name!: string;
  @ApiProperty() businessName!: string;
  @ApiProperty({ nullable: true, type: String }) address!: string | null;
  @ApiProperty({ nullable: true, type: Number }) lat!: number | null;
  @ApiProperty({ nullable: true, type: Number }) lng!: number | null;
  @ApiProperty({ nullable: true, type: String }) collectionInstructions!: string | null;
}

class SaversInviteLineDto {
  @ApiProperty() name!: string;
  @ApiProperty() quantity!: number;
  @ApiProperty({ enum: ProductKind }) kind!: ProductKind;
  @ApiProperty({ enum: FoodType }) foodType!: FoodType;
  @ApiProperty() categoryKey!: string;
  @ApiProperty({ type: [String] }) allergens!: string[];
  @ApiProperty() mayContainAllergens!: boolean;
  @ApiProperty({ type: [String] }) dietary!: string[];
  @ApiProperty({ enum: FoodDateType }) foodDateType!: FoodDateType;
  @ApiProperty({ nullable: true, type: String, example: '2026-11-30' }) foodDate!: string | null;
}

/** CONTRACT §C C.6 resolve response (C09). Never a price (R-GFT-03). */
export class SaversInviteResolvedDto {
  @ApiProperty() inviteId!: string;
  @ApiProperty({ enum: CollectionInviteKind }) kind!: CollectionInviteKind;
  @ApiProperty({ enum: CollectionInviteStatus, description: 'READY, or ACCEPTED when the caller already accepted it' }) status!: CollectionInviteStatus;
  @ApiProperty({ nullable: true, type: String, description: 'Purchaser first name' }) senderName!: string | null;
  @ApiProperty({ nullable: true, type: String }) recipientName!: string | null;
  @ApiProperty({ nullable: true, type: String }) message!: string | null;
  @ApiProperty({ example: 'SV-7K4D2Q' }) orderReference!: string;
  @ApiProperty({ format: 'date-time' }) collectionStart!: string;
  @ApiProperty({ format: 'date-time' }) collectionEnd!: string;
  @ApiProperty({ example: 'Australia/Melbourne' }) siteTimezone!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
  @ApiProperty({ type: SaversInviteSiteDto }) site!: SaversInviteSiteDto;
  @ApiProperty({ type: [SaversInviteLineDto] }) lines!: SaversInviteLineDto[];
}
