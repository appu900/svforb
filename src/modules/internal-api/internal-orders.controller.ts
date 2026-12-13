import { Controller, Delete, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Consumer } from '@prisma/client';
import { SkipSubscriptionCheck } from '../subscriptions/decorators/skip-subscription-check.decorator';
import { ConsumerCardsService } from '../savers/orders/consumer-cards.service';
import { OrderPaymentService } from '../savers/orders/order-payment.service';
import { internalAuthInvalid } from '../savers/savers.errors';
import { SaversEnabledGuard } from '../savers/savers-enabled.guard';
import { InternalHmacGuard, InternalRequest } from './hmac.guard';
import { InternalClient } from './internal-client.decorator';
import { SaversPaymentStatusDto, SaversSavedCardDto } from './internal-orders.dto';
import { ApiHmacHeaders } from './internal-savers.controller';

function consumerOf(req: InternalRequest): Consumer {
  if (!req.consumer) throw internalAuthInvalid();
  return req.consumer;
}

/** sv1 → svforb consumer order payment routes (CONTRACT §C, S7b). X-Saveful-Consumer is required. */
@ApiTags('Savers internal (sv1)')
@ApiSecurity('internal-hmac')
@ApiHmacHeaders()
@ApiResponse({ status: 401, description: 'INTERNAL_AUTH_INVALID (also when X-Saveful-Consumer is missing)' })
@Controller('internal/savers')
@UseGuards(SaversEnabledGuard, InternalHmacGuard)
@InternalClient('SV1')
@SkipSubscriptionCheck()
export class InternalOrdersController {
  constructor(
    private readonly payments: OrderPaymentService,
    private readonly cards: ConsumerCardsService,
  ) {}

  @Post('orders/:publicId/payment-status')
  @HttpCode(200)
  @ApiOperation({ summary: 'C07.1 return: checks the PaymentIntent with the provider and confirms or fails the order (R-ORD-07)' })
  @ApiResponse({ status: 200, type: SaversPaymentStatusDto })
  @ApiResponse({ status: 404, description: 'Unknown order, or not the caller’s' })
  paymentStatus(@Req() req: InternalRequest, @Param('publicId') publicId: string) {
    return this.payments.paymentStatus(consumerOf(req), publicId);
  }

  @Get('payment-methods')
  @ApiOperation({ summary: 'Account: the consumer’s saved cards (R-ORD-09). Not paginated (CONTRACT §C)' })
  @ApiResponse({ status: 200, type: [SaversSavedCardDto] })
  listCards(@Req() req: InternalRequest) {
    return this.cards.list(consumerOf(req));
  }

  @Delete('payment-methods/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Account: remove a saved card (only the caller’s own)' })
  @ApiResponse({ status: 204, description: 'Removed' })
  @ApiResponse({ status: 404, description: 'Unknown card, or another consumer’s' })
  async removeCard(@Req() req: InternalRequest, @Param('id') id: string): Promise<void> {
    await this.cards.remove(consumerOf(req), id);
  }
}
