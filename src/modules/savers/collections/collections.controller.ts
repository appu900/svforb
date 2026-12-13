import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversRequest } from '../modules-admin/modules-caller';
import { ProductAccessPolicy } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import {
  IDEMPOTENCY_KEY,
  SaversAllowLateDto,
  SaversAllowLateResponseDto,
  SaversCollectionsDto,
  SaversCollectionsQueryDto,
  SaversHandoverDto,
  SaversPreparationDto,
  SaversRedemptionDto,
  SaversVerifiedOrderDto,
  SaversVerifyCodeDto,
} from './collections.dto';
import { CollectionsService } from './collections.service';

const STATE_ERRORS =
  'SAVERS_ALREADY_COLLECTED { collectedAt, method }, SAVERS_NO_SHOW_FINAL, SAVERS_ORDER_CANCELLED, SAVERS_ORDER_REFUNDED, SAVERS_NOT_IN_WINDOW { collectionStart, collectionEnd, lateUntil }';

function idempotencyKey(value: string | undefined): string {
  if (!value || !IDEMPOTENCY_KEY.test(value)) throw new BadRequestException('Idempotency-Key header (uuid) is required.');
  return value.toLowerCase();
}

/**
 * Savers collections, B11–B15 (CONTRACT B.5, S8). Reading needs the site in reach; verifying, handing over and
 * allowing late collection also need write access (not view-only). Responses carry no consumer PII (R-COL-11).
 */
@ApiTags('Savers collections')
@ApiBearerAuth('bearer')
@Controller('savers')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversCollectionsController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly collections: CollectionsService,
  ) {}

  @Get('collections')
  @ApiOperation({ summary: 'B11 collections for a site and local date: just collected, awaiting by window, after window' })
  @ApiResponse({ status: 200, type: SaversCollectionsDto })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  async view(@Req() req: SaversRequest, @Query() q: SaversCollectionsQueryDto) {
    return this.collections.view(await this.policy.resolve(req.user), q.siteId, q.date);
  }

  @Get('collections/preparation')
  @ApiOperation({ summary: 'B12 preparation summary: outstanding paid quantities by window and product' })
  @ApiResponse({ status: 200, type: SaversPreparationDto })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  async preparation(@Req() req: SaversRequest, @Query() q: SaversCollectionsQueryDto) {
    return this.collections.preparation(await this.policy.resolve(req.user), q.siteId, q.date);
  }

  @Post('collections/verify-code')
  @HttpCode(200)
  @ApiOperation({ summary: 'B13 verify a six-digit code at this site (never redeems; R-COL-03)' })
  @ApiResponse({ status: 200, type: SaversVerifiedOrderDto })
  @ApiResponse({ status: 400, description: 'Validation; SAVERS_CODE_INVALID; SAVERS_CODE_WRONG_SITE (another site of your organisation)' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  @ApiResponse({ status: 409, description: STATE_ERRORS })
  @ApiResponse({ status: 429, description: 'SAVERS_CODE_LOCKED { lockedUntil }: 5 wrong codes in 10 minutes at this site' })
  async verify(@Req() req: SaversRequest, @Body() dto: SaversVerifyCodeDto) {
    return this.collections.verifyCode(await this.policy.resolve(req.user), dto.siteId, dto.code);
  }

  @Post('orders/:orderId/handover')
  @HttpCode(200)
  @ApiOperation({ summary: 'B14 hand over food: redeems as RETAILER_CODE; the consumer later acknowledges receipt (R-COL-04)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'uuid; a retry returns the same result' })
  @ApiResponse({ status: 200, type: SaversRedemptionDto })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE (order not at this site); unknown or unpaid order' })
  @ApiResponse({ status: 409, description: STATE_ERRORS })
  async handover(
    @Req() req: SaversRequest,
    @Param('orderId') orderId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: SaversHandoverDto,
  ) {
    const k = idempotencyKey(key);
    return this.collections.handover(await this.policy.resolve(req.user), orderId, dto.siteId, k);
  }

  @Post('orders/:orderId/allow-late')
  @HttpCode(200)
  @ApiOperation({ summary: 'B11.1 allow late collection: lateUntil = max(now, window end) + minutes (R-ORD-31); audited' })
  @ApiResponse({ status: 200, type: SaversAllowLateResponseDto })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  @ApiResponse({ status: 409, description: 'SAVERS_ALREADY_COLLECTED, SAVERS_NO_SHOW_FINAL, SAVERS_ORDER_CANCELLED, SAVERS_ORDER_REFUNDED' })
  async allowLate(@Req() req: SaversRequest, @Param('orderId') orderId: string, @Body() dto: SaversAllowLateDto) {
    return this.collections.allowLate(await this.policy.resolve(req.user), orderId, dto.minutes);
  }
}
