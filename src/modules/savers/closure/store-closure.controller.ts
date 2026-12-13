import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { IDEMPOTENCY_KEY } from '../collections/collections.dto';
import { ModulesCallerPolicy, SaversRequest } from '../modules-admin/modules-caller';
import { ProductAccessPolicy } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { SaversClosePreviewDto, SaversCloseResultDto, SaversCloseTodayDto } from './store-closure.dto';
import { StoreClosureService } from './store-closure.service';

/**
 * Close Savers for today, B10.1 (CONTRACT B.4, SPEC §5.9, S9b). SITE_ADMIN or above at a site in reach (R-PERM-04):
 * staff 403; view-only roles 403 SAVERS_VIEW_ONLY; out of reach 404 SAVERS_FORBIDDEN_SITE.
 */
@ApiTags('Savers store closure')
@ApiBearerAuth('bearer')
@Controller('savers/sites')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversStoreClosureController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly actors: ModulesCallerPolicy,
    private readonly closure: StoreClosureService,
  ) {}

  @Get(':siteId/close-preview')
  @ApiOperation({ summary: "B10.1 what closing today does: orders refunded, listings paused, the fees charged to you" })
  @ApiResponse({ status: 200, type: SaversClosePreviewDto })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; staff (R-PERM-04)' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  async preview(@Req() req: SaversRequest, @Param('siteId', ParseIntPipe) siteId: number) {
    return this.closure.preview(await this.policy.resolve(req.user), siteId);
  }

  @Post(':siteId/close-today')
  @HttpCode(200)
  @ApiOperation({ summary: "B10.1 close Savers for today (R-CLS-01): pause today's listings, cancel and refund today's orders; once per site and day" })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'uuid; a repeat the same day returns the first result' })
  @ApiResponse({ status: 200, type: SaversCloseResultDto })
  @ApiResponse({ status: 400, description: 'Validation (reason required)' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; staff (R-PERM-04)' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  async closeToday(
    @Req() req: SaversRequest,
    @Param('siteId', ParseIntPipe) siteId: number,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: SaversCloseTodayDto,
  ) {
    if (!key || !IDEMPOTENCY_KEY.test(key)) throw new BadRequestException('Idempotency-Key header (uuid) is required.');
    const caller = await this.policy.resolve(req.user);
    return this.closure.closeToday(caller, siteId, { reason: dto.reason, note: dto.note?.trim() || null }, key.toLowerCase(), await this.actors.actor(req));
  }
}
