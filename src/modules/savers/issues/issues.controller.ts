import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversRequest } from '../modules-admin/modules-caller';
import { ProductAccessPolicy } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { SaversBusinessIssueDto, SaversBusinessIssuePageDto, SaversIssueListQueryDto, SaversIssueReplyDto } from './issues.dto';
import { IssuesService } from './issues.service';

const NOT_FOUND = 'Unknown issue, another organisation, or a site out of reach (SAVERS_FORBIDDEN_SITE for ?siteId)';

/**
 * B24 Customer issues (CONTRACT B.6, S11c; SPEC §2): SITE_ADMIN or above at the issue's site; staff 403. The view-only
 * Enterprise Admin reads its reach but cannot reply or accept (403 SAVERS_VIEW_ONLY). The consumer's contact details
 * are never returned.
 */
@ApiTags('Savers issues')
@ApiBearerAuth('bearer')
@Controller('savers/issues')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversIssuesController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly issues: IssuesService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'B24 issues of the sites in reach, newest first; paginated' })
  @ApiResponse({ status: 200, type: SaversBusinessIssuePageDto })
  @ApiResponse({ status: 403, description: 'Staff (SITE_ADMIN or above only)' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  async list(@Req() req: SaversRequest, @Query() query: SaversIssueListQueryDto) {
    return this.issues.list(await this.policy.resolve(req.user), query);
  }

  @Post(':id/reply')
  @HttpCode(200)
  @ApiOperation({ summary: 'B24 "Send reply": OPEN or AWAITING_BUSINESS → AWAITING_ADMIN; emits savers.issue.updated' })
  @ApiResponse({ status: 200, type: SaversBusinessIssueDto })
  @ApiResponse({ status: 400, description: 'Validation (message 1–1000 characters)' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; staff' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({ status: 409, description: 'SAVERS_ISSUE_NOT_ACTIONABLE: waiting for Saveful, or resolved' })
  async reply(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversIssueReplyDto) {
    return this.issues.reply(await this.policy.resolve(req.user), id, dto.message);
  }

  @Post(':id/accept-refund')
  @HttpCode(200)
  @ApiOperation({
    summary:
      "B24 \"Accept refund\" of Saveful's proposal: AWAITING_BUSINESS → AWAITING_ADMIN; Saveful pays it when resolving. A repeat returns the issue",
  })
  @ApiResponse({ status: 200, type: SaversBusinessIssueDto })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; staff' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({ status: 409, description: 'SAVERS_ISSUE_NOT_ACTIONABLE: no refund proposed, or resolved' })
  async acceptRefund(@Req() req: SaversRequest, @Param('id') id: string) {
    return this.issues.acceptRefund(await this.policy.resolve(req.user), id);
  }
}
