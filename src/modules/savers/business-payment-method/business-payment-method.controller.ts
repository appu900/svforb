import { Controller, Delete, ForbiddenException, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { BusinessPaymentMethodService } from '../../payments/business-payment-method.service';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversRequest } from '../modules-admin/modules-caller';
import { ProductAccessPolicy, ProductCaller } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { viewOnly } from '../savers.errors';

/**
 * Saved business payment method (CONTRACT B.10, foundation #7): B00 "Backup card" and portal activation. Head office
 * manages it; the view-only Enterprise Admin can read it.
 */
@ApiTags('Savers activation')
@ApiBearerAuth('bearer')
@Controller('savers/business-payment-method')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversBusinessPaymentMethodController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly methods: BusinessPaymentMethodService,
  ) {}

  @Post('setup')
  @HttpCode(200)
  @ApiOperation({ summary: 'SetupIntent client secret; confirm it with Stripe in the app or portal' })
  @ApiResponse({ status: 200, description: '{ clientSecret }' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; not head office' })
  async setup(@Req() req: SaversRequest) {
    const caller = await this.policy.resolve(req.user);
    assertWrite(caller);
    return this.methods.setup(caller.organisationId);
  }

  @Get()
  @ApiOperation({ summary: 'The saved method: { brand, last4, expMonth, expYear } or null' })
  @ApiResponse({ status: 200, description: '{ brand, last4, expMonth, expYear } (exp null for direct debit), or JSON null' })
  @ApiResponse({ status: 403, description: 'Not head office or Enterprise Admin' })
  async get(@Req() req: SaversRequest, @Res() res: Response): Promise<void> {
    const caller = await this.policy.resolve(req.user);
    if (!caller.isHeadOffice && !caller.viewOnly) throw new ForbiddenException('Only head office can see the saved payment method.');
    // Sent directly: Nest replies to a `null` return with an empty body, and CONTRACT B.10 promises JSON `null`.
    res.status(200).json(await this.methods.get(caller.organisationId));
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove the saved method' })
  @ApiResponse({ status: 204, description: 'Removed (or there was none)' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; not head office' })
  async remove(@Req() req: SaversRequest): Promise<void> {
    const caller = await this.policy.resolve(req.user);
    assertWrite(caller);
    await this.methods.remove(caller.organisationId);
  }
}

function assertWrite(caller: ProductCaller): void {
  if (caller.viewOnly) throw viewOnly();
  if (!caller.isHeadOffice) throw new ForbiddenException('Only head office can change the saved payment method.');
}
