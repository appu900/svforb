import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Consumer } from '@prisma/client';
import { SkipSubscriptionCheck } from '../subscriptions/decorators/skip-subscription-check.decorator';
import { InviteService } from '../savers/orders/invite.service';
import { internalAuthInvalid } from '../savers/savers.errors';
import { SaversEnabledGuard } from '../savers/savers-enabled.guard';
import { InternalHmacGuard, InternalRequest } from './hmac.guard';
import { InternalClient } from './internal-client.decorator';
import {
  SaversCreateInviteDto,
  SaversInviteAcceptedDto,
  SaversInviteCreatedDto,
  SaversInviteResolvedDto,
  SaversInviteStatusDto,
  SaversInviteTokenDto,
  SaversResolveInviteQueryDto,
} from './internal-invites.dto';
import { ApiHmacHeaders } from './internal-savers.controller';

const STATE_ERRORS =
  'SAVERS_ALREADY_COLLECTED { collectedAt, method }, SAVERS_NO_SHOW_FINAL, SAVERS_ORDER_CANCELLED, SAVERS_ORDER_REFUNDED, SAVERS_NOT_IN_WINDOW { collectionStart, collectionEnd, lateUntil } (past the collection deadline)';
const INVITE_ERRORS = {
  invalid: 'SAVERS_INVITE_INVALID: unknown, revoked or declined link; the purchaser’s own link; or the order can no longer be collected',
  expired: 'SAVERS_INVITE_EXPIRED: past expiresAt',
  claimed: 'SAVERS_INVITE_ALREADY_CLAIMED: someone else accepted it',
};

function consumerOf(req: InternalRequest): Consumer {
  if (!req.consumer) throw internalAuthInvalid();
  return req.consumer;
}

/** sv1 → svforb nominated collectors and gifts (CONTRACT §C C.6, S10a; SPEC R-GFT-01..08). X-Saveful-Consumer is required. */
@ApiTags('Savers internal (sv1)')
@ApiSecurity('internal-hmac')
@ApiHmacHeaders()
@ApiResponse({ status: 401, description: 'INTERNAL_AUTH_INVALID (also when X-Saveful-Consumer is missing)' })
@Controller('internal/savers')
@UseGuards(SaversEnabledGuard, InternalHmacGuard)
@InternalClient('SV1')
@SkipSubscriptionCheck()
export class InternalInvitesController {
  constructor(private readonly invites: InviteService) {}

  @Post('orders/:publicId/invites')
  @ApiOperation({
    summary: 'C08B/C08C: share link for a nominee or a gift; revokes any previous invite and switches the order (R-GFT-01, R-GFT-08)',
  })
  @ApiResponse({ status: 201, type: SaversInviteCreatedDto })
  @ApiResponse({ status: 400, description: 'Validation (recipientName required for GIFT, message ≤ 150)' })
  @ApiResponse({ status: 404, description: 'Unknown order, or the caller is not its purchaser' })
  @ApiResponse({ status: 409, description: STATE_ERRORS })
  create(@Req() req: InternalRequest, @Param('publicId') publicId: string, @Body() body: SaversCreateInviteDto) {
    return this.invites.create(consumerOf(req), publicId, body);
  }

  @Post('invites/:inviteId/revoke')
  @HttpCode(200)
  @ApiOperation({ summary: 'Purchaser revokes access (or "Collect it myself" after a decline); the order becomes self-collect. A repeat returns the current status' })
  @ApiResponse({ status: 200, type: SaversInviteStatusDto })
  @ApiResponse({ status: 404, description: 'Unknown invite, or the caller is not the order’s purchaser' })
  @ApiResponse({ status: 409, description: 'SAVERS_ALREADY_COLLECTED, SAVERS_NO_SHOW_FINAL, SAVERS_ORDER_CANCELLED, SAVERS_ORDER_REFUNDED' })
  revoke(@Req() req: InternalRequest, @Param('inviteId') inviteId: string) {
    return this.invites.revoke(consumerOf(req), inviteId);
  }

  @Get('invites/resolve')
  @ApiOperation({ summary: 'C09 landing for a signed-in consumer: sender, message, food, shop, window. Never a price (R-GFT-03)' })
  @ApiResponse({ status: 200, type: SaversInviteResolvedDto })
  @ApiResponse({ status: 404, description: INVITE_ERRORS.invalid })
  @ApiResponse({ status: 409, description: INVITE_ERRORS.claimed })
  @ApiResponse({ status: 410, description: INVITE_ERRORS.expired })
  resolve(@Req() req: InternalRequest, @Query() query: SaversResolveInviteQueryDto) {
    return this.invites.resolve(consumerOf(req), query.token);
  }

  @Post('invites/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'C09.1 claim (once): the caller may collect; for a gift only they may, and the food is theirs (R-GFT-03, R-GFT-07)' })
  @ApiResponse({ status: 200, type: SaversInviteAcceptedDto, description: 'Also for a repeat by the same consumer' })
  @ApiResponse({ status: 404, description: INVITE_ERRORS.invalid })
  @ApiResponse({ status: 409, description: INVITE_ERRORS.claimed })
  @ApiResponse({ status: 410, description: INVITE_ERRORS.expired })
  accept(@Req() req: InternalRequest, @Body() body: SaversInviteTokenDto) {
    return this.invites.accept(consumerOf(req), body.token);
  }

  @Post('invites/decline')
  @HttpCode(200)
  @ApiOperation({ summary: 'C09.2 "No thanks", before acceptance (R-GFT-05); the purchaser is notified and can resend or collect' })
  @ApiResponse({ status: 200, type: SaversInviteStatusDto, description: 'Also for a repeat' })
  @ApiResponse({ status: 404, description: INVITE_ERRORS.invalid })
  @ApiResponse({ status: 409, description: `${INVITE_ERRORS.claimed} (also when the caller accepted it)` })
  @ApiResponse({ status: 410, description: INVITE_ERRORS.expired })
  decline(@Req() req: InternalRequest, @Body() body: SaversInviteTokenDto) {
    return this.invites.decline(consumerOf(req), body.token);
  }
}
