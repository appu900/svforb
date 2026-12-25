import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import type { SellMoreRequest } from '../common/sell-more-request';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { LeftoverDonateDto, LeftoverRecordDto, LeftoverToSaversDto, SellAgainDto } from './leftovers.dto';
import { SellMoreLeftoversService } from './leftovers.service';

/** M16 (CONTRACT B.8). Every POST needs an Idempotency-Key. */
@ApiTags('Sell More leftovers')
@ApiBearerAuth('bearer')
@Controller('sell-more/listings/:id/leftover')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SellMoreLeftoversController {
  constructor(
    private readonly access: SellMoreAccessService,
    private readonly leftovers: SellMoreLeftoversService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'What is left of an ended listing, and what can be done with it' })
  async get(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.leftovers.view(await this.access.caller(req.user), id);
  }

  @Post('sell-again')
  @HttpCode(200)
  @ApiOperation({ summary: 'A new draft with the same details' })
  async sellAgain(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: SellAgainDto) {
    return this.leftovers.sellAgain(await this.access.caller(req.user), id, dto, req);
  }

  @Post('savers')
  @HttpCode(200)
  @ApiOperation({ summary: 'Fills in the Savers form; the units move when that listing is published' })
  async savers(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: LeftoverToSaversDto) {
    return this.leftovers.toSavers(await this.access.caller(req.user), id, dto, req);
  }

  @Post('donate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Offer it to charities through Saveful Connect' })
  async donate(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: LeftoverDonateDto) {
    return this.leftovers.donate(await this.access.caller(req.user), req.user, id, dto, req);
  }

  @Post('record')
  @HttpCode(200)
  @ApiOperation({ summary: 'Record where it went' })
  async record(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: LeftoverRecordDto) {
    return this.leftovers.record(await this.access.caller(req.user), id, dto, req);
  }
}
