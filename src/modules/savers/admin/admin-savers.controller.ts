import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { ModulesCallerPolicy, SaversRequest } from '../modules-admin/modules-caller';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { AdminBusinessesService } from './admin-businesses.service';
import { AdminMarketsService } from './admin-markets.service';
import { AdminOrdersService } from './admin-orders.service';
import { AdminOverviewService } from './admin-overview.service';
import { requireReason } from './admin-write';
import {
  SaversAddMarketDto,
  SaversAdminBusinessesDto,
  SaversAdminBusinessesQueryDto,
  SaversAdminCancelOrderDto,
  SaversAdminFlagReviewDto,
  SaversAdminFlagsQueryDto,
  SaversAdminIssuesQueryDto,
  SaversAdminListingsDto,
  SaversAdminListingsQueryDto,
  SaversAdminOrdersQueryDto,
  SaversAdminOverviewDto,
  SaversAdminOverviewQueryDto,
  SaversAdminProposeDto,
  SaversAdminReasonDto,
  SaversAdminRefundDto,
  SaversAdminRemoveListingDto,
  SaversAdminRemoveResultDto,
  SaversAdminResolveDto,
  SaversAdminSuspendResultDto,
  SaversMarketSettingsWriteDto,
} from './admin.dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const R400 = { status: 400, description: 'Validation; SAVERS_REASON_REQUIRED (reason missing, under 3 or over 500 characters)' };
const R403 = { status: 403, description: 'Not a platform admin' };

/**
 * Saveful admin for Savers (PB2, CONTRACT §E; portal PF3–PF5). Platform admins only; 404 while SAVERS_ENABLED=false.
 * Every write needs `reason` (3–500) and is audited in the same transaction as the change.
 */
@ApiTags('Savers admin')
@ApiBearerAuth('bearer')
@Controller('admin/savers')
@UseGuards(SaversEnabledGuard, JwtAuthGuard, PlatformAdminGuard)
@NoCache()
export class SaversAdminController {
  constructor(
    private readonly callers: ModulesCallerPolicy,
    private readonly overviewService: AdminOverviewService,
    private readonly businessesService: AdminBusinessesService,
    private readonly marketsService: AdminMarketsService,
    private readonly ordersService: AdminOrdersService,
  ) {}

  // ─── PB2a ────────────────────────────────────────────────────────────────

  @Get('overview')
  @ApiOperation({ summary: 'Marketplace KPIs per currency for a period, food outcomes, and what needs Saveful now' })
  @ApiResponse({ status: 200, type: SaversAdminOverviewDto })
  @ApiResponse({ status: 400, description: 'Validation (dates, period > 366 days)' })
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'Unknown market' })
  overview(@Query() q: SaversAdminOverviewQueryDto) {
    return this.overviewService.overview(q);
  }

  @Get('businesses')
  @ApiOperation({ summary: 'Businesses on Savers by activation status (SUSPENDED = suspended by Saveful); paginated' })
  @ApiResponse({ status: 200, type: SaversAdminBusinessesDto })
  @ApiResponse(R403)
  businesses(@Query() q: SaversAdminBusinessesQueryDto) {
    return this.businessesService.businesses(q);
  }

  @Post('businesses/:orgId/suspend')
  @HttpCode(200)
  @ApiOperation({ summary: "Suspend: blocks publishing and pauses the org's listings (ADMIN_SUSPENDED); paid orders stay collectable" })
  @ApiResponse({ status: 200, type: SaversAdminSuspendResultDto })
  @ApiResponse(R400)
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'The organisation has not started Savers' })
  async suspend(@Req() req: SaversRequest, @Param('orgId', ParseIntPipe) orgId: number, @Body() dto: SaversAdminReasonDto) {
    return this.businessesService.suspend(orgId, requireReason(dto.reason), await this.callers.actor(req));
  }

  @Post('businesses/:orgId/unsuspend')
  @HttpCode(200)
  @ApiOperation({ summary: 'Lift a suspension; listings Saveful paused are resumed when still valid' })
  @ApiResponse({ status: 200, type: SaversAdminSuspendResultDto })
  @ApiResponse(R400)
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'The organisation has not started Savers' })
  async unsuspend(@Req() req: SaversRequest, @Param('orgId', ParseIntPipe) orgId: number, @Body() dto: SaversAdminReasonDto) {
    return this.businessesService.unsuspend(orgId, requireReason(dto.reason), await this.callers.actor(req));
  }

  @Get('listings')
  @ApiOperation({ summary: 'Listings across Savers (`q` = name, organisation or listing id; `status`; `orgId`); newest first' })
  @ApiResponse({ status: 200, type: SaversAdminListingsDto })
  @ApiResponse(R403)
  listings(@Query() q: SaversAdminListingsQueryDto) {
    return this.businessesService.listingsPage(q);
  }

  @Post('listings/:id/remove')
  @HttpCode(200)
  @ApiOperation({ summary: 'Remove a listing (REMOVED); its open paid orders are cancelled by ADMIN with a full refund' })
  @ApiResponse({ status: 200, type: SaversAdminRemoveResultDto })
  @ApiResponse(R400)
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'Unknown listing' })
  @ApiResponse({ status: 409, description: 'The listing has already ended' })
  async removeListing(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversAdminRemoveListingDto) {
    return this.businessesService.removeListing(id, requireReason(dto.reason), dto.businessCaused ?? false, await this.callers.actor(req));
  }

  // ─── PB2b markets (D05) ────────────────────────────────────────────────────

  @Get('markets')
  @ApiOperation({ summary: 'Markets with status LIVE | DRAFT | NOT_SET_UP and the version in effect' })
  @ApiResponse(R403)
  markets() {
    return this.marketsService.list();
  }

  @Post('markets')
  @HttpCode(201)
  @ApiOperation({ summary: 'D05 add a market in DRAFT; plan its settings next (POST …/markets/:code/settings)' })
  @ApiResponse(R400)
  @ApiResponse(R403)
  async addMarket(@Req() req: SaversRequest, @Body() dto: SaversAddMarketDto) {
    return this.marketsService.add(dto, requireReason(dto.reason), await this.callers.actor(req));
  }

  @Get('markets/:code')
  @ApiOperation({ summary: 'One market: settings in effect, scheduled changes, and the $10 order preview' })
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'Unknown market' })
  market(@Param('code') code: string) {
    return this.marketsService.get(code);
  }

  @Post('markets/:code/settings')
  @HttpCode(201)
  @ApiOperation({ summary: 'Schedule new settings (a new version, effective from a local date ≥ tomorrow); returns the $10 preview' })
  @ApiResponse(R400)
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'Unknown market' })
  async marketSettings(@Req() req: SaversRequest, @Param('code') code: string, @Body() dto: SaversMarketSettingsWriteDto) {
    return this.marketsService.write(code, dto, requireReason(dto.reason), await this.callers.actor(req));
  }

  @Get('markets/:code/history')
  @ApiOperation({ summary: 'D05 change history: every version with who, when, why and what changed, newest first' })
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'Unknown market' })
  marketHistory(@Param('code') code: string) {
    return this.marketsService.history(code);
  }

  // ─── PB2c orders, issues, flags ────────────────────────────────────────────

  @Get('orders')
  @ApiOperation({ summary: 'Find orders by full reference (SV-XXXXXX), short ref (#7Q2K) or order id; newest first' })
  @ApiResponse(R403)
  orders(@Query() q: SaversAdminOrdersQueryDto) {
    return this.ordersService.search(q);
  }

  @Get('orders/:id')
  @ApiOperation({ summary: 'Order detail: lines, refunds, timeline (OrderEvent, personal details removed) and outbox events to sv1' })
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'Unknown order' })
  order(@Param('id') id: string) {
    return this.ordersService.detail(id);
  }

  @Post('orders/:id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel an order awaiting collection (by ADMIN), full refund of what is left' })
  @ApiResponse(R400)
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'Unknown order' })
  @ApiResponse({ status: 409, description: 'Already collected, cancelled or refunded' })
  async cancel(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversAdminCancelOrderDto) {
    return this.ordersService.cancel(id, requireReason(dto.reason), dto.businessCaused ?? false, await this.callers.actor(req));
  }

  @Post('orders/:id/refund')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'uuid; a retry with the same key makes no second refund' })
  @ApiOperation({ summary: 'Refund part or all of what is left on a paid order (R-PAY-03/04)' })
  @ApiResponse({ status: 400, description: 'Validation; SAVERS_REASON_REQUIRED; SAVERS_REFUND_EXCEEDS_REMAINING' })
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'Unknown order' })
  @ApiResponse({ status: 409, description: 'Not a paid order; SAVERS_IDEMPOTENCY_CONFLICT' })
  async refund(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversAdminRefundDto, @Headers('idempotency-key') key?: string) {
    if (key !== undefined && !UUID.test(key)) throw new BadRequestException('Idempotency-Key must be a uuid.');
    return this.ordersService.refund(id, dto.amountMinor, dto.businessCaused, requireReason(dto.reason), await this.callers.actor(req), key ?? null);
  }

  @Get('issues')
  @ApiOperation({ summary: 'Customer issues by status, newest first (photos as 15-minute links; no customer contact details)' })
  @ApiResponse(R403)
  issues(@Query() q: SaversAdminIssuesQueryDto) {
    return this.ordersService.issueList(q);
  }

  @Post('issues/:id/propose')
  @HttpCode(200)
  @ApiOperation({ summary: 'Suggest a refund to the business (B24 shows it; status AWAITING_BUSINESS)' })
  @ApiResponse({ status: 400, description: 'Validation; SAVERS_REASON_REQUIRED; SAVERS_REFUND_EXCEEDS_REMAINING' })
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'Unknown issue' })
  @ApiResponse({ status: 409, description: 'Already resolved' })
  async propose(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversAdminProposeDto) {
    return this.ordersService.propose(id, dto.refundMinor, requireReason(dto.reason), await this.callers.actor(req));
  }

  @Post('issues/:id/resolve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Resolve with REFUND (refunded now) or NO_REFUND; the customer is told through sv1' })
  @ApiResponse({ status: 400, description: 'Validation; SAVERS_REASON_REQUIRED; SAVERS_REFUND_EXCEEDS_REMAINING' })
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'Unknown issue' })
  @ApiResponse({ status: 409, description: 'Already resolved; refundMinor missing for REFUND; order not paid' })
  async resolve(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversAdminResolveDto) {
    return this.ordersService.resolve(id, dto, requireReason(dto.reason), await this.callers.actor(req));
  }

  @Get('flags')
  @ApiOperation({ summary: 'Consumer flags (repeated no-shows or issues), OPEN by default; consumerRef only' })
  @ApiResponse(R403)
  flags(@Query() q: SaversAdminFlagsQueryDto) {
    return this.ordersService.flagList(q);
  }

  @Post('flags/:id/review')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark a flag reviewed with a note (the note is the reason, 3–500 characters)' })
  @ApiResponse(R400)
  @ApiResponse(R403)
  @ApiResponse({ status: 404, description: 'Unknown flag' })
  @ApiResponse({ status: 409, description: 'Already reviewed' })
  async reviewFlag(@Req() req: SaversRequest, @Param('id', ParseIntPipe) id: number, @Body() dto: SaversAdminFlagReviewDto) {
    return this.ordersService.reviewFlag(id, requireReason(dto.note), await this.callers.actor(req));
  }
}
