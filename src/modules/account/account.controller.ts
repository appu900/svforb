import { Controller, Delete, HttpCode, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiResponse } from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { InvalidatesCache } from '../../infra/http-cache/http-cache.decorators';
import { Jwtpayload } from '../auth/interface/jwt.interface';
import { SkipSubscriptionCheck } from '../subscriptions/decorators/skip-subscription-check.decorator';
import { AccountDeletionService } from './account-deletion.service';

/** Account management stays reachable regardless of billing state. */
@Controller('auth')
@SkipSubscriptionCheck()
export class AccountController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Delete('account')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('bearer')
  // Closing an organisation also deactivates its sites and cancels its listings.
  @InvalidatesCache('identity', 'structure', 'billing', 'activity')
  @ApiResponse({ status: 200, description: 'Account anonymised and locked; the token stops working.' })
  @ApiResponse({
    status: 409,
    description:
      'Refused, body { code, message }. code: OWNER_HAS_MEMBERS (owner, others still in the org), ' +
      'ENTERPRISE_OWNER (contact support), WORK_IN_PROGRESS (open pickup, claim, shared collection or Savers order).',
  })
  deleteAccount(@Req() req: Request & { user: Jwtpayload }) {
    return this.deletion.deleteOwnAccount(req.user, req);
  }
}
