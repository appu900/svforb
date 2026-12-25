import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { ModuleSwitchService } from '../../marketplace-core/modules/module-switch.service';
import { MarketplaceEnabledGuard } from '../marketplace-enabled.guard';
import { UpdateModulesDto } from './modules-admin.dto';
import { ModulesCallerPolicy, SaversRequest } from './modules-caller';
import { ModulesViewService } from './modules-view.service';

/** D07: enterprise module switches and the monthly fee preview (CONTRACT B.8). */
@ApiTags('Savers modules')
@ApiBearerAuth('bearer')
@Controller('savers/modules')
@UseGuards(MarketplaceEnabledGuard, JwtAuthGuard)
export class SaversModulesController {
  constructor(
    private readonly policy: ModulesCallerPolicy,
    private readonly view: ModulesViewService,
    private readonly switches: ModuleSwitchService,
  ) {}

  @Get()
  @NoCache()
  @ApiOperation({ summary: 'Module switches per site and the monthly fee from the 1st of next month' })
  @ApiResponse({ status: 403, description: 'Not an enterprise organisation, or role cannot see modules' })
  async get(@Req() req: SaversRequest) {
    const { organisationId, siteIds } = await this.policy.forRead(req.user);
    return this.view.modulesView(organisationId, siteIds);
  }

  @Put()
  @ApiOperation({ summary: 'Switch modules for the organisation or per site; returns the recalculated preview' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY for Enterprise Admins; other roles 403' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE: site of another organisation' })
  async put(@Req() req: SaversRequest, @Body() dto: UpdateModulesDto) {
    const { organisationId } = await this.policy.forWrite(req.user);
    const result = await this.switches.apply(organisationId, { org: dto.org, sites: dto.sites }, await this.policy.actor(req));
    const view = await this.view.modulesView(organisationId);
    // S16: under module billing, what was invoiced now for modules switched on.
    return result.billingModel === 'MODULES' ? { ...view, chargedNowMinor: result.chargedNowMinor ?? 0 } : view;
  }
}
