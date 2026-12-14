import { Body, Controller, Get, Param, ParseIntPipe, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversRequest } from '../modules-admin/modules-caller';
import { ProductAccessPolicy } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { SaversSiteSettingsDto } from './site-settings.dto';
import { SiteSettingsService } from './site-settings.service';

/** Savers site defaults (S14b, CONTRACT B.3 site settings). */
@ApiTags('Savers site settings')
@ApiBearerAuth('bearer')
@Controller('savers/sites/:siteId/settings')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversSiteSettingsController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly settings: SiteSettingsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Savers defaults for a site (prefill B06): saved values, else the site’s collection hours and instructions' })
  @ApiResponse({ status: 200, description: '{ siteId, siteTimezone, defaultWindowStartLocal, defaultWindowEndLocal, collectionInstructions, collectionHours, updatedAt }' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  async get(@Req() req: SaversRequest, @Param('siteId', ParseIntPipe) siteId: number) {
    return this.settings.get(await this.policy.resolve(req.user), siteId);
  }

  @Put()
  @ApiOperation({ summary: 'Save Savers defaults (site admin or above). Fields left out are kept; null clears (falls back to the site)' })
  @ApiResponse({ status: 200, description: 'As GET' })
  @ApiResponse({ status: 400, description: 'Validation; hours end before start; STAFF (site admin or above only)' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  async put(@Req() req: SaversRequest, @Param('siteId', ParseIntPipe) siteId: number, @Body() dto: SaversSiteSettingsDto) {
    return this.settings.put(await this.policy.resolve(req.user), siteId, dto);
  }
}
