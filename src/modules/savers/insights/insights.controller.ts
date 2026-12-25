import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ProductKind } from '@prisma/client';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversRequest } from '../modules-admin/modules-caller';
import { ProductAccessPolicy } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import {
  SaversCategoriesDto,
  SaversCustomersDto,
  SaversDonationsDto,
  SaversInsightsOverviewDto,
  SaversInsightsQueryDto,
  SaversInsightsTypesDto,
  SaversPagedInsightsQueryDto,
  SaversPaymentsDto,
  SaversSalesActivityDto,
  SaversSalesActivityQueryDto,
  SaversTopSellersDto,
  SaversWeeksDto,
} from './insights.dto';
import { InsightsService } from './insights.service';
import { InsightsScopeService } from './insights-scope';
import { priorScope } from './portal/portal-insights.service';

const ERR_400 = 'Validation (dates, period > 366 days, from after to); SAVERS_ENTERPRISE_ONLY: group/cluster/territory on a non-enterprise org';
const ERR_403 = 'Staff (SITE_ADMIN or above, or the view-only Enterprise Admin, only)';
const ERR_404 = 'SAVERS_FORBIDDEN_SITE: siteId out of reach; a group/cluster/territory of another organisation';

function errors() {
  return (target: object, key: string, descriptor: PropertyDescriptor) => {
    ApiResponse({ status: 400, description: ERR_400 })(target, key, descriptor);
    ApiResponse({ status: 403, description: ERR_403 })(target, key, descriptor);
    ApiResponse({ status: 404, description: ERR_404 })(target, key, descriptor);
  };
}

/**
 * B17–B23 (CONTRACT B.7, SPEC §12). Read-only; every route resolves the caller's scope on the server through
 * InsightsScopeService and reads through InsightsQuery, the same layer the portal D-tabs (PB1) use.
 */
@ApiTags('Savers insights')
@ApiBearerAuth('bearer')
@Controller('savers')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversInsightsController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly scopes: InsightsScopeService,
    private readonly insights: InsightsService,
  ) {}

  private async scope(req: SaversRequest, query: SaversInsightsQueryDto) {
    return this.scopes.forBusiness(await this.policy.resolve(req.user), query);
  }

  @Get('insights/overview')
  @ApiOperation({ summary: 'B17 overview: sales, retail value, sold/listed, bags/items, top sellers, buyers, net earnings, donated kg' })
  @ApiResponse({ status: 200, type: SaversInsightsOverviewDto })
  @errors()
  async overview(@Req() req: SaversRequest, @Query() query: SaversInsightsQueryDto) {
    const scope = await this.scope(req, query);
    const out = await this.insights.overview(scope);
    return query.prior ? { ...out, prior: await this.insights.overview(priorScope(scope)) } : out;
  }

  @Get('insights/sales-activity')
  @ApiOperation({ summary: 'B18 listed vs sold by day of week (DAY) or collection window (WINDOW), same cohort as B17' })
  @ApiResponse({ status: 200, type: SaversSalesActivityDto })
  @errors()
  async salesActivity(@Req() req: SaversRequest, @Query() query: SaversSalesActivityQueryDto) {
    return this.insights.salesActivity(await this.scope(req, query), query.view ?? 'DAY');
  }

  @Get('insights/types')
  @ApiOperation({ summary: 'B19 Saver Bags vs Saver Items' })
  @ApiResponse({ status: 200, type: SaversInsightsTypesDto })
  @errors()
  async types(@Req() req: SaversRequest, @Query() query: SaversInsightsQueryDto) {
    return this.insights.types(await this.scope(req, query));
  }

  @Get('insights/weeks')
  @ApiOperation({ summary: 'D01 sales by week (Monday weeks), same cohort as the overview' })
  @ApiResponse({ status: 200, type: SaversWeeksDto })
  @errors()
  async weeks(@Req() req: SaversRequest, @Query() query: SaversInsightsQueryDto) {
    return this.insights.weeks(await this.scope(req, query));
  }

  @Get('insights/categories')
  @ApiOperation({ summary: 'D01 sell-through by category, best first' })
  @ApiResponse({ status: 200, type: SaversCategoriesDto })
  @errors()
  async categories(@Req() req: SaversRequest, @Query() query: SaversInsightsQueryDto) {
    return this.insights.categories(await this.scope(req, query));
  }

  @Get('insights/top-sellers')
  @ApiOperation({ summary: 'B20 top 10 by quantity sold for kind=BAG (default) or ITEM; kind=ALL ranks both together (D01)' })
  @ApiResponse({ status: 200, type: SaversTopSellersDto })
  @errors()
  async topSellers(@Req() req: SaversRequest, @Query() query: SaversInsightsQueryDto) {
    const kind = query.kind === 'ALL' ? undefined : query.kind === 'ITEM' ? ProductKind.ITEM : ProductKind.BAG;
    return this.insights.topSellers(await this.scope(req, query), kind);
  }

  @Get('insights/customers')
  @ApiOperation({ summary: 'B21 unique buyers, first-time vs repeat (R-RPT-07), averages; aggregates only' })
  @ApiResponse({ status: 200, type: SaversCustomersDto })
  @errors()
  async customers(@Req() req: SaversRequest, @Query() query: SaversInsightsQueryDto) {
    const scope = await this.scope(req, query);
    const out = await this.insights.customers(scope);
    return query.prior ? { ...out, prior: await this.insights.customers(priorScope(scope)) } : out;
  }

  @Get('insights/donations')
  @ApiOperation({ summary: 'B23 completed Connect donations from Savers listings, newest first; paginated' })
  @ApiResponse({ status: 200, type: SaversDonationsDto })
  @errors()
  async donations(@Req() req: SaversRequest, @Query() query: SaversPagedInsightsQueryDto) {
    const scope = await this.scope(req, query);
    const out = await this.insights.donations(scope, query);
    if (!query.prior) return out;
    const prior = await this.insights.donations(priorScope(scope), { page: 1, pageSize: 1 });
    return { ...out, prior: { totalKg: prior.totalKg, completedCount: prior.completedCount } };
  }

  @Get('payments')
  @ApiOperation({
    summary:
      'B22/D02 net earnings, totals, Saveful donation line and payment history (final outcome in the period), newest first; `status` narrows the rows only; paginated',
  })
  @ApiResponse({ status: 200, type: SaversPaymentsDto })
  @errors()
  async payments(@Req() req: SaversRequest, @Query() query: SaversPagedInsightsQueryDto) {
    const scope = await this.scope(req, query);
    const out = await this.insights.payments(scope, query);
    if (!query.prior) return out;
    const prior = await this.insights.paymentTotals(priorScope(scope));
    return { ...out, prior };
  }
}
