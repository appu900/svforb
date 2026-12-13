import { ApiProperty } from '@nestjs/swagger';
import { FulfilmentType } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsInt, IsString, Matches, Max, Min, MinLength, ValidateNested } from 'class-validator';
import { CHECKOUT_MAX_LINES, CHECKOUT_MAX_QUANTITY } from '../savers/checkout/checkout.constants';

export class SaversCheckoutLineDto {
  @ApiProperty({ description: 'Listing publicId' })
  @IsString()
  @MinLength(1)
  listingId!: string;

  @ApiProperty({ minimum: 1, maximum: CHECKOUT_MAX_QUANTITY })
  @IsInt()
  @Min(1)
  @Max(CHECKOUT_MAX_QUANTITY)
  quantity!: number;
}

/** CONTRACT §C checkout request. */
export class SaversCheckoutDto {
  @ApiProperty({ example: 'site_12' })
  @IsString()
  @Matches(/^site_\d+$/)
  siteRef!: string;

  @ApiProperty({ type: [SaversCheckoutLineDto], minItems: 1, maxItems: CHECKOUT_MAX_LINES, description: 'One site; each listing at most once' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CHECKOUT_MAX_LINES)
  @ArrayUnique((l: SaversCheckoutLineDto) => l.listingId, { message: 'Each listing may appear only once in lines.' })
  @ValidateNested({ each: true })
  @Type(() => SaversCheckoutLineDto)
  lines!: SaversCheckoutLineDto[];

  @ApiProperty({ enum: FulfilmentType, description: 'Only SELF_COLLECT in Phase 1; DELIVERY → 400 SAVERS_DELIVERY_NOT_SUPPORTED' })
  @IsEnum(FulfilmentType)
  fulfilmentType!: FulfilmentType;

  @ApiProperty({ description: 'Consumer purchase terms ticked (R-ORD-02); false → 400 SAVERS_TERMS_REQUIRED' })
  @IsBoolean()
  termsAccepted!: boolean;

  @ApiProperty({ description: 'Save the card for later (Stripe setup_future_usage=off_session)' })
  @IsBoolean()
  saveCard!: boolean;

  @ApiProperty({ description: 'Total the app showed, minor units; mismatch → 409 SAVERS_PRICE_CHANGED { totalMinor }' })
  @IsInt()
  @Min(0)
  expectedTotalMinor!: number;
}

export class SaversCheckoutPaymentDto {
  @ApiProperty({ example: 'STRIPE' }) provider!: string;
  @ApiProperty() clientSecret!: string;
  @ApiProperty() customerId!: string;
  @ApiProperty() ephemeralKeySecret!: string;
  @ApiProperty({ example: 'AU' }) merchantCountry!: string;
}

/** CONTRACT §C checkout response 201. */
export class SaversCheckoutResponseDto {
  @ApiProperty() orderId!: string;
  @ApiProperty({ example: 'SV-7K4D2Q' }) reference!: string;
  @ApiProperty() totalMinor!: number;
  @ApiProperty({ example: 'AUD' }) currency!: string;
  @ApiProperty() savingMinor!: number;
  @ApiProperty({ format: 'date-time' }) reservationExpiresAt!: string;
  @ApiProperty({ type: SaversCheckoutPaymentDto }) payment!: SaversCheckoutPaymentDto;
}
