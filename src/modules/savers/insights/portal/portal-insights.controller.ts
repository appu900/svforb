import { Controller, Get, NotFoundException, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiProduces, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversRequest } from '../../modules-admin/modules-caller';
import { ProductAccessPolicy } from '../../products/product-access';
import { SaversEnabledGuard } from '../../savers-enabled.guard';
import { CSV_CONTENT_TYPE } from '../csv';
import { SaversInsightsQueryDto } from '../insights.dto';
import { InsightsScopeService } from '../insights-scope';
import { CsvFile, PortalExportsService } from './portal-exports.service';
import { EXPORT_SECTIONS, SaversExportSection, SaversNeedsAttentionDto, SaversOutcomesDto, SaversSitesDto } from './portal-insights.dto';
import { PortalInsightsService, priorScope } from './portal-insights.service';

const ERR_400 = 'Validation (dates, period > 366 days, from after to); SAVERS_ENTERPRISE_ONLY: group/cluster/territory on a non-enterprise org';
const ERR_403 = 'Staff (SITE_ADMIN or above, or the view-only Enterprise Admin, only)';
const ERR_404 = 'SAVERS_FORBIDDEN_SITE: siteId out of reach; a group/cluster/territory of another organisation';

function errors(extra403?: string) {
  return (target: object, key: string, descriptor: PropertyDescriptor) => {
    ApiResponse({ status: 400, description: ERR_400 })(target, key, descriptor);
    ApiResponse({ status: 403, description: extra403 ? `${ERR_403}; ${extra403}` : ERR_403 })(target, key, descriptor);
    ApiResponse({ status: 404, description: ERR_404 })(target, key, descriptor);
  };
}

/** Sent directly (like S13 statements), so no JSON interceptor touches the body. */
function sendCsv(res: Response, file: CsvFile): void {
  res
    .status(200)
    .setHeader('Content-Type', CSV_CONTENT_TYPE)
    .setHeader('Content-Disposition', `attachment; filename="${file.filename}"`)
    .setHeader('Cache-Control', 'no-store')
    .setHeader('X-Content-Type-Options', 'nosniff')
    .send(file.body);
}

/**
 * PB1 portal D-tabs (CONTRACT B.7): D01 food by outcome and needs attention, D03 sites, and the CSV exports. Same
 * caller rules and filters as B17–B23 (InsightsScopeService): SITE_ADMIN and above for their sites, head office and the
 * view-only Enterprise Admin for their reach; staff 403; another site 404.
 */
@ApiTags('Savers insights (portal)')
@ApiBearerAuth('bearer')
@Controller('savers')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversPortalInsightsController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly scopes: InsightsScopeService,
    private readonly portal: PortalInsightsService,
    private readonly exports: PortalExportsService,
  ) {}

  @Get('insights/outcomes')
  @ApiOperation({ summary: 'D01 food by outcome (kg): sold to customers, sold to businesses, donated, recorded (MFC); `prior=true` adds `prior`' })
  @ApiResponse({ status: 200, type: SaversOutcomesDto })
  @errors()
  async outcomes(@Req() req: SaversRequest, @Query() query: SaversInsightsQueryDto): Promise<SaversOutcomesDto> {
    const scope = await this.scopes.forBusiness(await this.policy.resolve(req.user), query);
    const out = await this.portal.outcomes(scope);
    return query.prior ? { ...out, prior: await this.portal.outcomes(priorScope(scope)) } : out;
  }

  @Get('insights/needs-attention')
  @ApiOperation({ summary: 'D01 needs attention: counts in scope as of now (period filters do not apply)' })
  @ApiResponse({ status: 200, type: SaversNeedsAttentionDto })
  @errors()
  async needsAttention(@Req() req: SaversRequest, @Query() query: SaversInsightsQueryDto): Promise<SaversNeedsAttentionDto> {
    return this.portal.needsAttention(await this.scopes.forBusiness(await this.policy.resolve(req.user), query));
  }

  @Get('insights/sites')
  @ApiOperation({ summary: 'D03 per-site performance and summary (multi-site organisations); `sort=SALES|SELL_THROUGH|FOOD_SAVED`; `prior=true` adds `prior`' })
  @ApiResponse({ status: 200, type: SaversSitesDto })
  @errors('SAVERS_MULTI_SITE_ONLY: the organisation has one site')
  async sites(@Req() req: SaversRequest, @Query() query: SaversInsightsQueryDto): Promise<SaversSitesDto> {
    const caller = await this.policy.resolve(req.user);
    const scope = await this.scopes.forBusiness(caller, query);
    await this.portal.assertMultiSite(caller.organisationId);
    const out = await this.portal.sites(scope, query.sort);
    return query.prior ? { ...out, prior: await this.portal.sites(priorScope(scope), query.sort) } : out;
  }

  @Get('payments/export.csv')
  @ApiOperation({ summary: 'D02 payments CSV: every row of the period (`status` narrows rows), same numbers as GET /savers/payments' })
  @ApiProduces('text/csv')
  @ApiResponse({ status: 200, description: 'text/csv (UTF-8 with BOM); Content-Disposition saveful-savers-payments-<from>-<to>.csv' })
  @errors()
  async paymentsCsv(@Req() req: SaversRequest, @Query() query: SaversInsightsQueryDto, @Res() res: Response): Promise<void> {
    const scope = await this.scopes.forBusiness(await this.policy.resolve(req.user), query);
    sendCsv(res, await this.exports.payments(scope, query));
  }

  @Get('insights/:section/export.csv')
  @ApiOperation({ summary: 'D-tab CSV export: overview | outcomes | sites | customers | donations | listings (same numbers as the JSON)' })
  @ApiParam({ name: 'section', enum: EXPORT_SECTIONS })
  @ApiProduces('text/csv')
  @ApiResponse({ status: 200, description: 'text/csv (UTF-8 with BOM); Content-Disposition saveful-savers-<section>-<from>-<to>.csv' })
  @errors('SAVERS_MULTI_SITE_ONLY: sites export for a one-site organisation')
  async sectionCsv(
    @Req() req: SaversRequest,
    @Param('section') section: string,
    @Query() query: SaversInsightsQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    if (!(EXPORT_SECTIONS as readonly string[]).includes(section)) throw new NotFoundException();
    const caller = await this.policy.resolve(req.user);
    const scope = await this.scopes.forBusiness(caller, query);
    if (section === 'sites') await this.portal.assertMultiSite(caller.organisationId);
    sendCsv(res, await this.exports.section(section as SaversExportSection, scope, query));
  }
}
