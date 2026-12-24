import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { ModulesCallerPolicy, SaversRequest } from '../modules-admin/modules-caller';
import { ProductAccessPolicy } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { SaversActivateDto, SaversActivationSitesDto, SaversBusinessDetailsDto, SaversFoodSafetyDto, SaversPayoutLinkDto, SaversSiteDetailsDto } from './activation.dto';
import { ActivationService } from './activation.service';

/**
 * B00 activation (CONTRACT B.1). Everyone in the business can read the checklist; the owner / head office writes.
 * Savers needs no paid plan, so writes skip the subscription gate. Not cached: payout status changes by webhook.
 */
@ApiTags('Savers activation')
@ApiBearerAuth('bearer')
@Controller('savers/activation')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversActivationController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly actors: ModulesCallerPolicy,
    private readonly activation: ActivationService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Activation checklist: business details, payout account, food safety, sites, terms' })
  @ApiResponse({ status: 404, description: 'Charity, farmer-consumer or driver caller' })
  @ApiResponse({ status: 409, description: 'SAVERS_MARKET_NOT_LIVE: the organisation has no market' })
  async get(@Req() req: SaversRequest) {
    return this.activation.view(await this.policy.resolve(req.user));
  }

  @Post('food-safety')
  @HttpCode(200)
  @ApiOperation({ summary: 'Food safety declaration, insurance confirmation and food registrations per state' })
  @ApiResponse({ status: 200, description: 'The checklist, recalculated' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; not head office' })
  async foodSafety(@Req() req: SaversRequest, @Body() dto: SaversFoodSafetyDto) {
    return this.activation.saveFoodSafety(await this.policy.resolve(req.user), dto);
  }

  @Put('business-details')
  @ApiOperation({ summary: 'ABN for step 1; an ABN that is not valid is stored and stays in `missing`' })
  @ApiResponse({ status: 200, description: 'The checklist, recalculated' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; not head office' })
  async businessDetails(@Req() req: SaversRequest, @Body() dto: SaversBusinessDetailsDto) {
    return this.activation.saveBusinessDetails(await this.policy.resolve(req.user), dto.abn);
  }

  @Get('sites/:siteId/details')
  @ApiOperation({ summary: 'One site: collection days and hours, instructions, timezone' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE: a site of another organisation' })
  async siteDetails(@Req() req: SaversRequest, @Param('siteId', ParseIntPipe) siteId: number) {
    return this.activation.siteDetails(await this.policy.resolve(req.user), siteId);
  }

  @Put('sites/:siteId/details')
  @ApiOperation({ summary: 'Save one site’s collection days and hours, instructions and timezone' })
  @ApiResponse({ status: 200, description: 'The checklist, recalculated' })
  @ApiResponse({ status: 400, description: 'End not after start; unknown timezone' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; not head office' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE: a site of another organisation' })
  async saveSiteDetails(
    @Req() req: SaversRequest,
    @Param('siteId', ParseIntPipe) siteId: number,
    @Body() dto: SaversSiteDetailsDto,
  ) {
    return this.activation.saveSiteDetails(await this.policy.resolve(req.user), siteId, dto);
  }

  @Put('sites')
  @ApiOperation({ summary: 'Sites selling on Savers (replaces the list)' })
  @ApiResponse({ status: 200, description: 'The checklist, recalculated' })
  @ApiResponse({ status: 403, description: 'SAVERS_MODULE_OFF (Savers not switched on at a site); SAVERS_VIEW_ONLY; not head office' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE: a site of another organisation' })
  async sites(@Req() req: SaversRequest, @Body() dto: SaversActivationSitesDto) {
    return this.activation.setSites(await this.policy.resolve(req.user), dto.siteIds);
  }

  @Post('payout-link')
  @HttpCode(200)
  @ApiOperation({ summary: 'Stripe Connect onboarding link; returns to the app (APP) or portal (PORTAL)' })
  @ApiResponse({ status: 200, description: '{ url, expiresAt }' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; not head office' })
  @ApiResponse({ status: 409, description: 'SAVERS_MARKET_NOT_LIVE' })
  async payoutLink(@Req() req: SaversRequest, @Body() dto: SaversPayoutLinkDto) {
    return this.activation.payoutLink(await this.policy.resolve(req.user), dto.target, req.user.email ?? null);
  }

  @Post('activate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept the terms and activate Saveful Savers (R-ACT-01/02); also re-accepts new terms' })
  @ApiResponse({ status: 200, description: 'The checklist, recalculated (status ACTIVE)' })
  @ApiResponse({ status: 400, description: 'SAVERS_TERMS_REQUIRED (box not ticked or old terms version); steps incomplete' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; not head office; suspended' })
  @ApiResponse({ status: 409, description: 'SAVERS_PAYOUT_NOT_READY; SAVERS_MARKET_NOT_LIVE' })
  async activate(@Req() req: SaversRequest, @Body() dto: SaversActivateDto) {
    const caller = await this.policy.resolve(req.user);
    return this.activation.activate(caller, dto, await this.actors.actor(req));
  }
}
