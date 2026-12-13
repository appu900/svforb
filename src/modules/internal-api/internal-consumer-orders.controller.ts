import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Consumer } from '@prisma/client';
import { SkipSubscriptionCheck } from '../subscriptions/decorators/skip-subscription-check.decorator';
import { AnonymiseService } from '../savers/orders/anonymise.service';
import { ConsumerOrdersService } from '../savers/orders/consumer-orders.service';
import { RatingService } from '../savers/orders/rating.service';
import { internalAuthInvalid } from '../savers/savers.errors';
import { SaversEnabledGuard } from '../savers/savers-enabled.guard';
import { InternalHmacGuard, InternalRequest } from './hmac.guard';
import { InternalClient } from './internal-client.decorator';
import {
  SaversAnonymiseResultDto,
  SaversConsumerOrderDetailDto,
  SaversConsumerOrdersPageDto,
  SaversConsumerOrdersQueryDto,
  SaversRatingDto,
  SaversRatingResultDto,
} from './internal-consumer-orders.dto';
import { ApiHmacHeaders } from './internal-savers.controller';

function consumerOf(req: InternalRequest): Consumer {
  if (!req.consumer) throw internalAuthInvalid();
  return req.consumer;
}

/** sv1 → svforb My Orders, ratings and account deletion (CONTRACT §C C.7–C.9, S10b). X-Saveful-Consumer is required. */
@ApiTags('Savers internal (sv1)')
@ApiSecurity('internal-hmac')
@ApiHmacHeaders()
@ApiResponse({ status: 401, description: 'INTERNAL_AUTH_INVALID (also when X-Saveful-Consumer is missing)' })
@Controller('internal/savers')
@UseGuards(SaversEnabledGuard, InternalHmacGuard)
@InternalClient('SV1')
@SkipSubscriptionCheck()
export class InternalConsumerOrdersController {
  constructor(
    private readonly orders: ConsumerOrdersService,
    private readonly ratings: RatingService,
    private readonly anonymiser: AnonymiseService,
  ) {}

  @Get('orders')
  @ApiOperation({ summary: 'C12 My Orders: ACTIVE / PAST / GIFTS (sent and received), with the C12 label; paginated (CONTRACT C.7)' })
  @ApiResponse({ status: 200, type: SaversConsumerOrdersPageDto })
  @ApiResponse({ status: 400, description: 'Validation (scope required; pageSize ≤ 100)' })
  list(@Req() req: InternalRequest, @Query() query: SaversConsumerOrdersQueryDto) {
    return this.orders.list(consumerOf(req), query.scope, query.page ?? 1, query.pageSize ?? 25);
  }

  @Get('orders/:publicId')
  @ApiOperation({ summary: 'Order detail, role-aware: no money for a gift recipient; code only for an active authorisation holder (CONTRACT C.7)' })
  @ApiResponse({ status: 200, type: SaversConsumerOrderDetailDto })
  @ApiResponse({ status: 404, description: 'Unknown or unpaid order, or the caller neither bought it nor holds access to it' })
  detail(@Req() req: InternalRequest, @Param('publicId') publicId: string) {
    return this.orders.detail(consumerOf(req), publicId);
  }

  @Put('order-lines/:lineId/rating')
  @ApiOperation({ summary: 'Five-fork rating of a collected line by its food recipient; editable (R-PST-02, CONTRACT C.8)' })
  @ApiResponse({ status: 200, type: SaversRatingResultDto })
  @ApiResponse({ status: 400, description: 'Validation (score 1–5)' })
  @ApiResponse({ status: 403, description: 'SAVERS_RATING_NOT_ALLOWED: not collected, or the caller is not the food recipient (nominees, a gift’s purchaser)' })
  @ApiResponse({ status: 404, description: 'Unknown line, or the caller has nothing to do with its order' })
  rate(@Req() req: InternalRequest, @Param('lineId') lineId: string, @Body() body: SaversRatingDto) {
    return this.ratings.rate(consumerOf(req), lineId, body.score);
  }

  @Post('consumers/anonymise')
  @HttpCode(200)
  @ApiOperation({ summary: 'Account deletion (R-SEC-02): personal fields cleared, orders kept, upcoming orders cancelled per policy; a repeat returns the same' })
  @ApiResponse({ status: 200, type: SaversAnonymiseResultDto })
  anonymise(@Req() req: InternalRequest) {
    return this.anonymiser.anonymise(consumerOf(req));
  }
}
