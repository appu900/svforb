import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import type { SellMoreRequest } from '../common/sell-more-request';
import { actorOf, requireReason } from '../common/sell-more-request';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { SellMoreReasonDto } from '../settings/admin-settings.dto';
import { AdminBusinessListDto, BusinessDecision, SellMoreAdminBusinessesService } from './admin-businesses.service';

/** D11 "Businesses awaiting approval" (CONTRACT §C). */
@ApiTags('Sell More admin')
@ApiBearerAuth('bearer')
@Controller('admin/sell-more/businesses')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard, PlatformAdminGuard)
@NoCache()
export class SellMoreAdminBusinessesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: SellMoreAdminBusinessesService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Businesses by status; PENDING is the approval queue, oldest first' })
  list(@Query() q: AdminBusinessListDto) {
    return this.businesses.list(q);
  }

  @Get(':orgId')
  @ApiOperation({ summary: 'Everything needed to decide' })
  get(@Param('orgId', ParseIntPipe) orgId: number) {
    return this.businesses.get(orgId);
  }

  @Post(':orgId/approve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Approve; also switches the module on for sellers' })
  @ApiResponse({ status: 409, description: 'SELL_MORE_WRONG_STATUS' })
  approve(@Req() req: SellMoreRequest, @Param('orgId', ParseIntPipe) orgId: number, @Body() dto: SellMoreReasonDto) {
    return this.decide(req, orgId, 'APPROVE', dto);
  }

  @Post(':orgId/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reject; the business sees the reason' })
  reject(@Req() req: SellMoreRequest, @Param('orgId', ParseIntPipe) orgId: number, @Body() dto: SellMoreReasonDto) {
    return this.decide(req, orgId, 'REJECT', dto);
  }

  @Post(':orgId/suspend')
  @HttpCode(200)
  @ApiOperation({ summary: 'Suspend: pauses listings, closes open requests and offers; confirmed orders carry on' })
  suspend(@Req() req: SellMoreRequest, @Param('orgId', ParseIntPipe) orgId: number, @Body() dto: SellMoreReasonDto) {
    return this.decide(req, orgId, 'SUSPEND', dto);
  }

  @Post(':orgId/unsuspend')
  @HttpCode(200)
  @ApiOperation({ summary: 'Lift a suspension; listings paused by it come back' })
  unsuspend(@Req() req: SellMoreRequest, @Param('orgId', ParseIntPipe) orgId: number, @Body() dto: SellMoreReasonDto) {
    return this.decide(req, orgId, 'UNSUSPEND', dto);
  }

  private async decide(req: SellMoreRequest, orgId: number, decision: BusinessDecision, dto: SellMoreReasonDto) {
    return this.businesses.decide(orgId, decision, requireReason(dto.reason), await actorOf(this.prisma, req));
  }
}
