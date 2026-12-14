import { Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { EnterpriseRole, OrgRole } from '@prisma/client';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { EnterpriseScopeService } from '../../enterprise/services/enterprise-scope.service';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { requiresBilling } from '../../subscriptions/subscription.constants';
import { requireReason } from '../admin/admin-write';
import { viewOnly } from '../savers.errors';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { ModuleBillingService } from './module-billing.service';
import {
  SaversAdminModuleBillingSwitchDto,
  SaversBillingCodeDto,
  SaversBillingCodeResponseDto,
  SaversModuleBillingSwitchDto,
  SaversModuleBillingSwitchResponseDto,
  SaversPastDueQueryDto,
  SaversPastDueResponseDto,
} from './modules-admin.dto';
import { ModulesCallerPolicy, SaversRequest } from './modules-caller';

/** S16 task 3: an organisation moves itself to module billing (opt-in only, client Q1). */
@ApiTags('Module billing')
@ApiBearerAuth('bearer')
@Controller('billing/modules')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
export class ModuleBillingController {
  constructor(
    private readonly billing: ModuleBillingService,
    private readonly policy: ModulesCallerPolicy,
    private readonly enterprise: EnterpriseScopeService,
  ) {}

  @Post('switch')
  @HttpCode(200)
  @NoCache()
  @ApiOperation({
    summary: 'Move to module billing: confirm=false previews (plan vs modules), confirm=true switches from the 1st',
    description:
      'Org admin (SUPER_ADMIN) or Enterprise Super Admin. Billing per site and module starts on the 1st of next month ' +
      '(org timezone); the plan runs until then and its unused part is credited on that invoice.',
  })
  @ApiOkResponse({ type: SaversModuleBillingSwitchResponseDto })
  @ApiResponse({ status: 403, description: 'Not an org admin / Enterprise Super Admin; SAVERS_VIEW_ONLY for Enterprise Admins' })
  @ApiResponse({
    status: 409,
    description:
      'SAVERS_ALREADY_MODULE_BILLING, or SAVERS_MODULE_BILLING_UNAVAILABLE with details.reason ' +
      '(NO_SUBSCRIPTION, NOT_CARD_BILLED, TRIALING, PAST_DUE, NOT_ACTIVE, CURRENCY_MISMATCH, PRICES_INCOMPLETE)',
  })
  async switch(@Req() req: SaversRequest, @Body() dto: SaversModuleBillingSwitchDto) {
    const caller = req.user;
    if (!caller.orgId) throw new ForbiddenException('Not part of an organisation');
    if (!requiresBilling(caller.orgType)) throw new ForbiddenException('Your organisation is not billed.');
    if (caller.orgRole !== OrgRole.SUPER_ADMIN) {
      const role = await this.enterprise.getEnterpriseRole(caller);
      if (role === EnterpriseRole.ENTERPRISE_ADMIN) throw viewOnly();
      if (role !== EnterpriseRole.SUPER_ADMIN) throw new ForbiddenException('Only an organisation admin can change billing.');
    }
    return this.billing.switchToModules(caller.orgId, await this.policy.actor(req), {
      confirm: dto.confirm === true,
      via: 'SELF',
    });
  }
}

/** S16 tasks 2, 3 and 7: Saveful admin. Every write needs a reason and is audited (area MODULES). */
@ApiTags('Module billing (admin)')
@ApiBearerAuth('bearer')
@Controller('admin')
@UseGuards(SaversEnabledGuard, JwtAuthGuard, PlatformAdminGuard)
@SkipSubscriptionCheck()
export class AdminModuleBillingController {
  constructor(
    private readonly billing: ModuleBillingService,
    private readonly policy: ModulesCallerPolicy,
  ) {}

  @Put('sites/:siteId/billing-code')
  @ApiOperation({ summary: "Set a site's billing code (printed on its invoice lines); empty clears it" })
  @ApiOkResponse({ type: SaversBillingCodeResponseDto })
  @ApiResponse({ status: 400, description: 'SAVERS_REASON_REQUIRED, or billingCode over 40 characters' })
  @ApiResponse({ status: 404, description: 'Site not found' })
  async setBillingCode(
    @Req() req: SaversRequest,
    @Param('siteId', ParseIntPipe) siteId: number,
    @Body() dto: SaversBillingCodeDto,
  ) {
    const reason = requireReason(dto.reason);
    return this.billing.setBillingCode(siteId, dto.billingCode ?? null, reason, await this.policy.actor(req));
  }

  @Post('organisations/:orgId/billing/modules-switch')
  @HttpCode(200)
  @NoCache()
  @ApiOperation({ summary: 'Move an organisation to module billing on its request (confirm=false previews)' })
  @ApiOkResponse({ type: SaversModuleBillingSwitchResponseDto })
  @ApiResponse({ status: 400, description: 'SAVERS_REASON_REQUIRED' })
  @ApiResponse({ status: 409, description: 'SAVERS_ALREADY_MODULE_BILLING or SAVERS_MODULE_BILLING_UNAVAILABLE' })
  async switch(
    @Req() req: SaversRequest,
    @Param('orgId', ParseIntPipe) orgId: number,
    @Body() dto: SaversAdminModuleBillingSwitchDto,
  ) {
    const reason = requireReason(dto.reason);
    return this.billing.switchToModules(orgId, await this.policy.actor(req), {
      confirm: dto.confirm !== false,
      reason,
      via: 'ADMIN',
    });
  }

  @Get('billing/past-due')
  @NoCache()
  @ApiOperation({ summary: 'Organisations whose subscription payment failed (PAST_DUE), for follow-up' })
  @ApiOkResponse({ type: SaversPastDueResponseDto })
  pastDue(@Query() q: SaversPastDueQueryDto) {
    return this.billing.pastDue(q.page ?? 1, q.pageSize ?? 25);
  }
}
