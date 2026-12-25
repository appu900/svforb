import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SellMoreRequest, actorOf, requireReason } from '../common/sell-more-request';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { SellMoreAddMarketDto, SellMoreOrgTermsDto, SellMoreSettingsWriteDto } from './admin-settings.dto';
import { SellMoreAdminSettingsService } from './admin-settings.service';

/** D09 fees and settings (CONTRACT §C). Platform admins only. */
@ApiTags('Sell More admin')
@ApiBearerAuth('bearer')
@Controller('admin')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard, PlatformAdminGuard)
@NoCache()
export class SellMoreAdminSettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SellMoreAdminSettingsService,
  ) {}

  @Get('sell-more/markets')
  @ApiOperation({ summary: 'Markets with the Sell More settings and fees in force and planned' })
  markets() {
    return this.settings.list();
  }

  @Post('sell-more/markets')
  @ApiOperation({ summary: 'Add a market (DRAFT)' })
  async addMarket(@Req() req: SellMoreRequest, @Body() dto: SellMoreAddMarketDto) {
    return this.settings.addMarket(dto, requireReason(dto.reason), await actorOf(this.prisma, req));
  }

  @Get('sell-more/markets/:code/settings')
  @ApiOperation({ summary: 'One market' })
  market(@Param('code') code: string) {
    return this.settings.get(code);
  }

  @Post('sell-more/markets/:code/settings')
  @ApiOperation({ summary: 'Plan new settings or fees from a date (tomorrow at the earliest)' })
  @ApiResponse({ status: 400, description: 'SELL_MORE_REASON_REQUIRED, SELL_MORE_INVALID_DATES, SELL_MORE_INVALID_PRICE' })
  async write(@Req() req: SellMoreRequest, @Param('code') code: string, @Body() dto: SellMoreSettingsWriteDto) {
    return this.settings.write(code, dto, requireReason(dto.reason), await actorOf(this.prisma, req));
  }

  @Get('sell-more/markets/:code/history')
  @ApiOperation({ summary: 'Who changed what, when and why; newest first' })
  history(@Param('code') code: string) {
    return this.settings.history(code);
  }

  @Get('sell-more/overrides')
  @ApiOperation({ summary: 'Organisations with their own terms' })
  overrides() {
    return this.settings.overrides();
  }

  @Post('organisations/:orgId/sell-more-terms')
  @HttpCode(201)
  @ApiOperation({ summary: "An organisation's own monthly fee, commission, onboarding fee or monthly invoicing, from a date" })
  async terms(@Req() req: SellMoreRequest, @Param('orgId', ParseIntPipe) orgId: number, @Body() dto: SellMoreOrgTermsDto) {
    return this.settings.setOrgTerms(orgId, dto, requireReason(dto.reason), await actorOf(this.prisma, req));
  }
}
