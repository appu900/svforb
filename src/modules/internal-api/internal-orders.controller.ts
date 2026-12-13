import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Consumer } from '@prisma/client';
import { SkipSubscriptionCheck } from '../subscriptions/decorators/skip-subscription-check.decorator';
import { IDEMPOTENCY_KEY, SaversRedemptionDto } from '../savers/collections/collections.dto';
import { RedemptionService } from '../savers/collections/redemption.service';
import { ConsumerCardsService } from '../savers/orders/consumer-cards.service';
import { OrderPaymentService } from '../savers/orders/order-payment.service';
import { internalAuthInvalid } from '../savers/savers.errors';
import { SaversEnabledGuard } from '../savers/savers-enabled.guard';
import { InternalHmacGuard, InternalRequest } from './hmac.guard';
import { InternalClient } from './internal-client.decorator';
import {
  SaversCancelOrderDto,
  SaversCancelPreviewDto,
  SaversCancelResultDto,
  SaversConsumerOrderStatusDto,
  SaversPaymentStatusDto,
  SaversReceiptAckDto,
  SaversSavedCardDto,
} from './internal-orders.dto';
import { OrderCancellationService } from '../savers/orders/order-cancellation.service';
import { ApiHmacHeaders } from './internal-savers.controller';

const STATE_ERRORS =
  'SAVERS_ALREADY_COLLECTED { collectedAt, method }, SAVERS_NO_SHOW_FINAL, SAVERS_ORDER_CANCELLED, SAVERS_ORDER_REFUNDED, SAVERS_NOT_IN_WINDOW { collectionStart, collectionEnd, lateUntil }';

function idempotencyKey(value: string | undefined): string {
  if (!value || !IDEMPOTENCY_KEY.test(value)) throw new BadRequestException('Idempotency-Key header (uuid) is required.');
  return value.toLowerCase();
}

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
    private readonly redemption: RedemptionService,
    private readonly cancellation: OrderCancellationService,
  ) {}

  @Get('orders/:publicId/status')
  @ApiOperation({ summary: 'C10 polling: live status and whether the caller can swipe now (CONTRACT C.4)' })
  @ApiResponse({ status: 200, type: SaversConsumerOrderStatusDto })
  @ApiResponse({ status: 404, description: 'Unknown order, or the caller is neither purchaser nor an authorised collector' })
  orderStatus(@Req() req: InternalRequest, @Param('publicId') publicId: string) {
    return this.redemption.status(consumerOf(req), publicId);
  }

  @Post('orders/:publicId/redeem')
  @HttpCode(200)
  @ApiOperation({ summary: 'C10 swipe: atomic redemption (R-COL-05); exactly one of any concurrent redemptions wins' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'uuid; a retry of the winning swipe returns the same 200' })
  @ApiResponse({ status: 200, type: SaversRedemptionDto })
  @ApiResponse({ status: 403, description: 'SAVERS_NOT_AUTHORISED_COLLECTOR (authorisation revoked)' })
  @ApiResponse({ status: 404, description: 'Unknown order, or the caller has nothing to do with it' })
  @ApiResponse({ status: 409, description: STATE_ERRORS })
  redeem(@Req() req: InternalRequest, @Param('publicId') publicId: string, @Headers('idempotency-key') key: string | undefined) {
    const consumer = consumerOf(req);
    return this.redemption.redeem(publicId, { type: 'CONSUMER', consumer }, idempotencyKey(key));
  }

  @Post('orders/:publicId/acknowledge-receipt')
  @HttpCode(200)
  @ApiOperation({ summary: 'C11 "I received my food" after a staff handover (R-COL-04); idempotent' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'uuid' })
  @ApiResponse({ status: 200, type: SaversReceiptAckDto })
  @ApiResponse({ status: 403, description: 'SAVERS_NOT_AUTHORISED_COLLECTOR (not the food recipient)' })
  @ApiResponse({ status: 404, description: 'Unknown order, or not the caller’s' })
  @ApiResponse({ status: 409, description: 'SAVERS_RECEIPT_ACK_NOT_REQUIRED (swipe-collected or not collected yet)' })
  acknowledgeReceipt(@Req() req: InternalRequest, @Param('publicId') publicId: string, @Headers('idempotency-key') key: string | undefined) {
    const consumer = consumerOf(req);
    idempotencyKey(key);
    return this.redemption.acknowledgeReceipt(consumer, publicId);
  }

  @Get('orders/:publicId/cancel-preview')
  @ApiOperation({ summary: 'C12.1: can the purchaser cancel now, until when, and the refund (CONTRACT C.5)' })
  @ApiResponse({ status: 200, type: SaversCancelPreviewDto })
  @ApiResponse({ status: 404, description: 'Unknown order, or the caller is not its purchaser' })
  cancelPreview(@Req() req: InternalRequest, @Param('publicId') publicId: string) {
    return this.cancellation.preview(consumerOf(req), publicId);
  }

  @Post('orders/:publicId/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'C12.1 cancel by the purchaser: full refund, Saveful absorbs the fee (R-ORD-20); a repeat returns the same 200' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'uuid' })
  @ApiResponse({ status: 200, type: SaversCancelResultDto })
  @ApiResponse({ status: 404, description: 'Unknown order, or the caller is not its purchaser' })
  @ApiResponse({ status: 409, description: `SAVERS_CANCEL_TOO_LATE { cancelCutoffAt }; ${STATE_ERRORS}` })
  cancel(@Req() req: InternalRequest, @Param('publicId') publicId: string, @Headers('idempotency-key') key: string | undefined, @Body() body: SaversCancelOrderDto) {
    const consumer = consumerOf(req);
    idempotencyKey(key);
    return this.cancellation.cancelByConsumer(consumer, publicId, body.reason?.trim() || null);
  }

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
