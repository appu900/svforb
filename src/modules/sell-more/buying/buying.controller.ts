import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import { SellMoreRateLimit } from '../common/rate-limit';
import type { SellMoreRequest } from '../common/sell-more-request';
import { SellMoreThreadsService } from '../messages/threads.service';
import { SellMoreOffersService } from '../offers/offers.service';
import { SellMoreOrdersService } from '../orders/orders.service';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { AcceptDto, BuyDto, CounterDto, MakeOfferDto, MessageDto, OffersQueryDto, OptionalReasonDto, QuestionDto, ThreadQueryDto, ThreadsQueryDto, VersionDto } from './buying.dto';

/** M09, M12, M13 (CONTRACT B.5). Every POST except `read` needs an Idempotency-Key. */
@ApiTags('Sell More buying')
@ApiBearerAuth('bearer')
@Controller('sell-more')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SellMoreBuyingController {
  constructor(
    private readonly access: SellMoreAccessService,
    private readonly orders: SellMoreOrdersService,
    private readonly offers: SellMoreOffersService,
    private readonly threads: SellMoreThreadsService,
    private readonly limit: SellMoreRateLimit,
  ) {}

  @Post('market/:id/buy')
  @ApiOperation({ summary: 'Buy Now: a request that holds the stock until the seller answers' })
  async buy(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: BuyDto) {
    this.limit.hit('buy', req.user.sub, 30);
    return this.orders.buy(await this.access.caller(req.user), id, dto, req);
  }

  @Post('market/:id/offers')
  @ApiOperation({ summary: 'Make an offer; it holds the stock while open' })
  async offer(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: MakeOfferDto) {
    this.limit.hit('buy', req.user.sub, 30);
    return this.offers.make(await this.access.caller(req.user), id, dto, req);
  }

  @Post('market/:id/question')
  @ApiOperation({ summary: 'Ask the seller a question' })
  async question(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: QuestionDto) {
    this.limit.hit('message', req.user.sub, 30);
    return this.threads.ask(await this.access.caller(req.user), id, dto, req);
  }

  @Get('offers')
  @ApiOperation({ summary: 'Offers made or received; open ones by deadline' })
  async listOffers(@Req() req: SellMoreRequest, @Query() q: OffersQueryDto) {
    return this.offers.list(await this.access.caller(req.user), q);
  }

  @Get('offers/:id')
  @ApiOperation({ summary: 'One offer with every price' })
  async getOffer(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.offers.get(await this.access.caller(req.user), id);
  }

  @Post('offers/:id/counter')
  @HttpCode(200)
  @ApiOperation({ summary: 'Send another price' })
  async counter(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: CounterDto) {
    return this.offers.counter(await this.access.caller(req.user), id, dto, req);
  }

  @Post('offers/:id/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept: becomes a confirmed order' })
  async accept(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: AcceptDto) {
    return this.offers.accept(await this.access.caller(req.user), id, dto, req);
  }

  @Post('offers/:id/decline')
  @HttpCode(200)
  @ApiOperation({ summary: 'Decline the last price; the offer closes' })
  async decline(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: OptionalReasonDto) {
    return this.offers.decline(await this.access.caller(req.user), id, dto, req);
  }

  @Post('offers/:id/withdraw')
  @HttpCode(200)
  @ApiOperation({ summary: 'The buyer takes the offer back' })
  async withdraw(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: VersionDto) {
    return this.offers.withdraw(await this.access.caller(req.user), id, dto, req);
  }

  @Get('threads')
  @ApiOperation({ summary: 'Conversations, latest first' })
  async listThreads(@Req() req: SellMoreRequest, @Query() q: ThreadsQueryDto) {
    return this.threads.list(await this.access.caller(req.user), q);
  }

  @Get('threads/:id')
  @ApiOperation({ summary: 'One conversation: the latest 50 messages, or 50 older than `before`' })
  async getThread(@Req() req: SellMoreRequest, @Param('id') id: string, @Query() q: ThreadQueryDto) {
    return this.threads.get(await this.access.caller(req.user), id, q.before);
  }

  @Post('threads/:id/messages')
  @ApiOperation({ summary: 'Reply' })
  async message(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: MessageDto) {
    this.limit.hit('message', req.user.sub, 30);
    return this.threads.send(await this.access.caller(req.user), id, dto, req);
  }

  @Post('threads/:id/read')
  @HttpCode(204)
  @ApiOperation({ summary: 'Mark as read for this business' })
  async read(@Req() req: SellMoreRequest, @Param('id') id: string): Promise<void> {
    await this.threads.read(await this.access.caller(req.user), id);
  }
}
