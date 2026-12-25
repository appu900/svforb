import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import type { SellMoreRequest } from '../common/sell-more-request';
import { actorOf, requireReason } from '../common/sell-more-request';
import { sendCsv } from '../reports/reports.controller';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { SellMoreReasonDto } from '../settings/admin-settings.dto';
import { AdminListingListDto, SellMoreAdminListingsService } from './admin-listings.service';
import { AdminOrderListDto, SellMoreAdminOrdersService } from './admin-orders.service';
import { AdminOverviewQueryDto, SellMoreAdminOverviewService } from './admin-overview.service';

/** D11: overview, listings and orders (CONTRACT §C). */
@ApiTags('Sell More admin')
@ApiBearerAuth('bearer')
@Controller('admin/sell-more')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard, PlatformAdminGuard)
@NoCache()
export class SellMoreAdminMarketplaceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly overviewService: SellMoreAdminOverviewService,
    private readonly listings: SellMoreAdminListingsService,
    private readonly orders: SellMoreAdminOrdersService,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: 'Sales, revenue, health checks and top sellers of one market' })
  overview(@Query() q: AdminOverviewQueryDto) {
    return this.overviewService.overview(q);
  }

  @Get('overview.csv')
  @ApiOperation({ summary: 'The overview as a CSV file' })
  async overviewCsv(@Query() q: AdminOverviewQueryDto, @Res() res: Response): Promise<void> {
    sendCsv(res, await this.overviewService.overviewCsv(q));
  }

  @Get('top-sellers.csv')
  @ApiOperation({ summary: 'Every seller of the period as a CSV file' })
  async topSellersCsv(@Query() q: AdminOverviewQueryDto, @Res() res: Response): Promise<void> {
    sendCsv(res, await this.overviewService.topSellersCsv(q));
  }

  @Get('listings')
  @ApiOperation({ summary: 'Published listings, newest first' })
  listListings(@Query() q: AdminListingListDto) {
    return this.listings.list(q);
  }

  @Post('listings/:id/remove')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take a listing off sale; the seller sees the reason' })
  @ApiResponse({ status: 409, description: 'SELL_MORE_WRONG_STATUS' })
  async removeListing(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: SellMoreReasonDto) {
    return this.listings.remove(id, requireReason(dto.reason), await actorOf(this.prisma, req));
  }

  @Get('orders')
  @ApiOperation({ summary: 'Every order; `check` shows the ones behind a health check' })
  listOrders(@Query() q: AdminOrderListDto) {
    return this.orders.list(q);
  }

  @Get('orders/:id')
  @ApiOperation({ summary: 'One order with its history, delivery report and charges' })
  getOrder(@Param('id') id: string) {
    return this.orders.get(id);
  }
}
