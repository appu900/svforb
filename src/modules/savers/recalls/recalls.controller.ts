import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { ModulesCallerPolicy, SaversRequest } from '../modules-admin/modules-caller';
import { SiteAdminScope } from '../issues/site-admin-scope';
import { ProductAccessPolicy } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { viewOnly } from '../savers.errors';
import { SaversAdminRecallDto, SaversRecallDto, SaversRecallResultDto } from './recalls.dto';
import { RecallService } from './recall.service';

const EFFECT =
  'Listings of the batch that have not ended are REMOVED; paid orders with a line of the batch are alerted (outbox ' +
  'savers.recall.issued); those awaiting collection are cancelled with a full refund (reason RECALL). Audited.';

/** R-ORD-36 business recall (CONTRACT B.6, S11c): SITE_ADMIN or above; covers the sites the caller manages. */
@ApiTags('Savers recalls')
@ApiBearerAuth('bearer')
@Controller('savers/recalls')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversRecallsController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly callers: ModulesCallerPolicy,
    private readonly recalls: RecallService,
    private readonly siteAdmins: SiteAdminScope,
  ) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: `Recall a batch at the sites the caller manages (SITE_ADMIN or above). ${EFFECT}` })
  @ApiResponse({ status: 200, type: SaversRecallResultDto })
  @ApiResponse({ status: 400, description: 'Validation; SAVERS_REASON_REQUIRED' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; staff (SITE_ADMIN or above only)' })
  @ApiResponse({ status: 404, description: 'Unknown product; charity, farmer and driver callers' })
  async recall(@Req() req: SaversRequest, @Body() dto: SaversRecallDto) {
    const caller = await this.policy.resolve(req.user);
    if (caller.viewOnly) throw viewOnly();
    const sites = await this.siteAdmins.requireSites(caller, 'recall a batch');
    return this.recalls.recall(
      { organisationId: caller.organisationId, batchNumber: dto.batchNumber, productId: dto.productId, reason: dto.reason, instructions: dto.instructions },
      { by: 'BUSINESS', userId: caller.userId, reach: sites, actor: await this.callers.actor(req) },
    );
  }
}

/** R-ORD-36 Saveful-initiated recall (CONTRACT §E, S11c): any site of the organisation. */
@ApiTags('Savers admin: recalls')
@ApiBearerAuth('bearer')
@Controller('admin/savers/recalls')
@UseGuards(SaversEnabledGuard, JwtAuthGuard, PlatformAdminGuard)
export class SaversAdminRecallsController {
  constructor(
    private readonly callers: ModulesCallerPolicy,
    private readonly recalls: RecallService,
  ) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: `Saveful recalls a batch for an organisation (reason required). ${EFFECT}` })
  @ApiResponse({ status: 200, type: SaversRecallResultDto })
  @ApiResponse({ status: 400, description: 'Validation; SAVERS_REASON_REQUIRED' })
  @ApiResponse({ status: 403, description: 'Not a platform admin' })
  @ApiResponse({ status: 404, description: 'Unknown organisation or product' })
  async recall(@Req() req: SaversRequest, @Body() dto: SaversAdminRecallDto) {
    return this.recalls.recall(
      { organisationId: dto.organisationId, batchNumber: dto.batchNumber, productId: dto.productId, reason: dto.reason, instructions: dto.instructions },
      { by: 'ADMIN', userId: req.user.sub, reach: null, actor: await this.callers.actor(req) },
    );
  }
}
