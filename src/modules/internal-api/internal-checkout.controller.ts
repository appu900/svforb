import { BadRequestException, Body, Controller, Headers, HttpCode, Post, Req, UseGuards, applyDecorators } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { SkipSubscriptionCheck } from '../subscriptions/decorators/skip-subscription-check.decorator';
import { CheckoutService } from '../savers/checkout/checkout.service';
import { internalAuthInvalid } from '../savers/savers.errors';
import { SaversEnabledGuard } from '../savers/savers-enabled.guard';
import { InternalHmacGuard, InternalRequest } from './hmac.guard';
import { InternalClient } from './internal-client.decorator';
import { SaversCheckoutDto, SaversCheckoutResponseDto } from './internal-checkout.dto';
import { ApiHmacHeaders } from './internal-savers.controller';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** sv1 → svforb checkout (CONTRACT §C, S7). Consumer-scoped: X-Saveful-Consumer is required. */
@ApiTags('Savers internal (sv1)')
@ApiSecurity('internal-hmac')
@ApiHmacHeaders()
@ApiResponse({ status: 401, description: 'INTERNAL_AUTH_INVALID (also when X-Saveful-Consumer is missing)' })
@Controller('internal/savers')
@UseGuards(SaversEnabledGuard, InternalHmacGuard)
@InternalClient('SV1')
@SkipSubscriptionCheck()
export class InternalCheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Post('checkout')
  @HttpCode(201)
  @ApiOperation({ summary: 'C07 create order (PENDING_PAYMENT, units reserved) + PaymentIntent (R-ORD-01..07)' })
  @ApplyCheckoutDocs()
  create(@Req() req: InternalRequest, @Headers('idempotency-key') idempotencyKey: string | undefined, @Body() dto: SaversCheckoutDto) {
    if (!req.consumer) throw internalAuthInvalid();
    if (!idempotencyKey || !UUID.test(idempotencyKey)) throw new BadRequestException('Idempotency-Key header (uuid) is required.');
    return this.checkout.checkout(req.consumer, idempotencyKey.toLowerCase(), dto);
  }
}

function ApplyCheckoutDocs() {
  return applyDecorators(
    ApiHeader({ name: 'Idempotency-Key', required: true, description: 'uuid; same key + same body → same order (R-ORD-05)' }),
    ApiResponse({ status: 201, type: SaversCheckoutResponseDto }),
    ApiResponse({ status: 400, description: 'Validation, SAVERS_TERMS_REQUIRED, SAVERS_DELIVERY_NOT_SUPPORTED, SAVERS_INCOMPATIBLE_LINES' }),
    ApiResponse({
      status: 409,
      description:
        'SAVERS_INSUFFICIENT_STOCK { listingId, available }, SAVERS_LISTING_NOT_AVAILABLE { listingId }, SAVERS_PURCHASE_LIMIT, SAVERS_PRICE_CHANGED { totalMinor }, SAVERS_IDEMPOTENCY_CONFLICT',
    }),
    ApiResponse({ status: 503, description: 'SAVERS_PAYMENT_FAILED: provider unavailable; retry with the same Idempotency-Key' }),
  );
}
