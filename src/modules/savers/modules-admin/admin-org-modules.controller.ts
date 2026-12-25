import { BadRequestException, Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { ModuleSwitchService } from '../../marketplace-core/modules/module-switch.service';
import { reasonRequired } from '../savers.errors';
import { MarketplaceEnabledGuard } from '../marketplace-enabled.guard';
import { AdminUpdateModulesDto, CreatePricesDto, FeePreviewQueryDto } from './modules-admin.dto';
import { ModulesCallerPolicy, SaversRequest } from './modules-caller';
import { ModulePricesService } from './module-prices.service';
import { ModulesViewService } from './modules-view.service';

/** D06: Saveful admin view of any organisation's modules and prices (CONTRACT §E). */
@ApiTags('Savers admin: modules & prices')
@ApiBearerAuth('bearer')
@Controller('admin/organisations/:orgId')
@UseGuards(MarketplaceEnabledGuard, JwtAuthGuard, PlatformAdminGuard)
export class AdminOrgModulesController {
  constructor(
    private readonly policy: ModulesCallerPolicy,
    private readonly view: ModulesViewService,
    private readonly switches: ModuleSwitchService,
    private readonly prices: ModulePricesService,
  ) {}

  @Get('modules')
  @ApiOperation({ summary: 'Module switches and fee preview for one organisation' })
  getModules(@Param('orgId', ParseIntPipe) orgId: number) {
    return this.view.modulesView(orgId);
  }

  @Put('modules')
  @ApiOperation({ summary: 'Switch modules (reason required, audited)' })
  @ApiResponse({ status: 400, description: 'SAVERS_REASON_REQUIRED' })
  async putModules(
    @Req() req: SaversRequest,
    @Param('orgId', ParseIntPipe) orgId: number,
    @Body() dto: AdminUpdateModulesDto,
  ) {
    const reason = dto.reason?.trim();
    if (!reason) throw reasonRequired();
    const result = await this.switches.apply(orgId, { org: dto.org, sites: dto.sites }, await this.policy.actor(req), reason);
    const view = await this.view.modulesView(orgId);
    // S16: under module billing, what was invoiced now for modules switched on.
    return result.billingModel === 'MODULES' ? { ...view, chargedNowMinor: result.chargedNowMinor ?? 0 } : view;
  }

  @Get('prices')
  @ApiOperation({ summary: 'Prices, commission override and Sell More terms: current and scheduled' })
  getPrices(@Param('orgId', ParseIntPipe) orgId: number) {
    return this.prices.list(orgId);
  }

  @Post('prices')
  @ApiOperation({ summary: 'Schedule new prices from the 1st of a future month (append-only, audited)' })
  @ApiResponse({ status: 400, description: 'SAVERS_INVALID_PRICE or SAVERS_REASON_REQUIRED' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE: site of another organisation' })
  async postPrices(
    @Req() req: SaversRequest,
    @Param('orgId', ParseIntPipe) orgId: number,
    @Body() dto: CreatePricesDto,
  ) {
    return this.prices.create(orgId, dto, await this.policy.actor(req));
  }

  @Get('monthly-fee-preview')
  @ApiOperation({ summary: 'Monthly fee per site: current month vs from the 1st of next month' })
  preview(@Param('orgId', ParseIntPipe) orgId: number, @Query() query: FeePreviewQueryDto) {
    const asOf = query.asOf ? new Date(query.asOf) : undefined;
    if (asOf && Number.isNaN(asOf.getTime())) throw new BadRequestException('asOf is not a valid date');
    return this.view.adminPreview(orgId, asOf);
  }
}
