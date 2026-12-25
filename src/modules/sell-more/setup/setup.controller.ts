import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import type { SellMoreRequest } from '../common/sell-more-request';
import { actorOf } from '../common/sell-more-request';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { SellMoreMemberDto, SellMoreSetupDto, SellMoreSubmitDto } from './setup.dto';
import { SellMoreSetupService } from './setup.service';

/** Set-up, permissions and the saved card (CONTRACT B.1). */
@ApiTags('Sell More setup')
@ApiBearerAuth('bearer')
@Controller('sell-more')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SellMoreSetupController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly setup: SellMoreSetupService,
  ) {}

  @Get('setup')
  @ApiOperation({ summary: 'Where the business stands, what is missing and what this person can do' })
  @ApiResponse({ status: 404, description: 'SELL_MORE_NOT_FOUND: charities, farmer consumers and drivers' })
  async get(@Req() req: SellMoreRequest) {
    return this.setup.view(await this.access.caller(req.user));
  }

  @Put('setup')
  @ApiOperation({ summary: 'Save the details (head office)' })
  async save(@Req() req: SellMoreRequest, @Body() dto: SellMoreSetupDto) {
    return this.setup.save(await this.access.caller(req.user), dto, await actorOf(this.prisma, req));
  }

  @Post('setup/submit')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Accept the terms and send for approval; also accepts a new version of the terms' })
  async submit(@Req() req: SellMoreRequest, @Body() dto: SellMoreSubmitDto) {
    return this.setup.submit(await this.access.caller(req.user), dto, req, await actorOf(this.prisma, req));
  }

  @Post('payment-method/setup')
  @HttpCode(200)
  @ApiOperation({ summary: 'Client secret for saving a card with Stripe (head office)' })
  async cardSetup(@Req() req: SellMoreRequest) {
    return this.setup.cardSetup(await this.access.caller(req.user));
  }

  @Get('payment-method')
  @ApiOperation({ summary: 'The saved card, or JSON null' })
  async card(@Req() req: SellMoreRequest, @Res() res: Response): Promise<void> {
    // Sent directly: Nest replies to a `null` return with an empty body.
    res.status(200).json(await this.setup.card(await this.access.caller(req.user)));
  }

  @Get('members')
  @ApiOperation({ summary: 'People and their sell and buy permission (head office)' })
  async members(@Req() req: SellMoreRequest) {
    return this.setup.members(await this.access.caller(req.user));
  }

  @Put('members/:userId')
  @ApiOperation({ summary: 'Change one person’s permission (head office)' })
  async setMember(@Req() req: SellMoreRequest, @Param('userId', ParseIntPipe) userId: number, @Body() dto: SellMoreMemberDto) {
    return this.setup.setMember(await this.access.caller(req.user), userId, dto, await actorOf(this.prisma, req));
  }
}
