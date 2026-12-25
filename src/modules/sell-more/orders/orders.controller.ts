import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SellMoreSide } from '@prisma/client';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import { OptionalReasonDto, VersionDto } from '../buying/buying.dto';
import type { SellMoreRequest } from '../common/sell-more-request';
import { SellMoreHomeService } from '../reports/home.service';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { ConfirmOrderDto, DispatchDto, InvoiceDto, OrdersQueryDto, ReceiveDto, ReceivePreviewDto, RejectDto, ReturnsDto } from './orders.dto';
import { SellMoreOrdersService } from './orders.service';

/** M10, M14, M15 (CONTRACT B.6). Every POST except the preview needs an Idempotency-Key. */
@ApiTags('Sell More orders')
@ApiBearerAuth('bearer')
@Controller('sell-more/orders')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SellMoreOrdersController {
  constructor(
    private readonly access: SellMoreAccessService,
    private readonly orders: SellMoreOrdersService,
    private readonly home: SellMoreHomeService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Orders of one side, active or finished' })
  async list(@Req() req: SellMoreRequest, @Query() q: OrdersQueryDto) {
    const caller = await this.access.caller(req.user);
    const list = await this.orders.list(caller, q);
    // M14 "This month"
    return q.role === SellMoreSide.BUYER ? { ...list, month: await this.home.purchases(caller, q.siteId) } : list;
  }

  @Get(':id')
  @ApiOperation({ summary: 'One order, as this side sees it' })
  async get(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.orders.get(await this.access.caller(req.user), id);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'Seller: confirm a request, with an optional day and time' })
  async confirm(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: ConfirmOrderDto) {
    return this.orders.confirm(await this.access.caller(req.user), id, dto, req);
  }

  @Post(':id/decline')
  @HttpCode(200)
  @ApiOperation({ summary: 'Seller: decline a request' })
  async decline(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: OptionalReasonDto) {
    return this.orders.decline(await this.access.caller(req.user), id, dto, req);
  }

  @Put(':id/invoice')
  @ApiOperation({ summary: 'Seller: add or replace the invoice' })
  async invoice(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: InvoiceDto) {
    return this.orders.invoice(await this.access.caller(req.user), id, dto);
  }

  @Post(':id/collected')
  @HttpCode(200)
  @ApiOperation({ summary: 'Seller: the buyer collected it' })
  async collected(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: VersionDto) {
    return this.orders.collected(await this.access.caller(req.user), id, dto, req);
  }

  @Post(':id/dispatched')
  @HttpCode(200)
  @ApiOperation({ summary: 'Seller: on its way' })
  async dispatched(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: DispatchDto) {
    return this.orders.dispatched(await this.access.caller(req.user), id, dto, req);
  }

  @Post(':id/delivered')
  @HttpCode(200)
  @ApiOperation({ summary: 'Seller: delivered' })
  async delivered(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: VersionDto) {
    return this.orders.delivered(await this.access.caller(req.user), id, dto, req);
  }

  @Post(':id/returns')
  @HttpCode(200)
  @ApiOperation({ summary: 'Seller: what came back, and where the rest went' })
  async returns(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: ReturnsDto) {
    return this.orders.returns(await this.access.caller(req.user), id, dto, req);
  }

  @Post(':id/receive/preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'Buyer: value of what is accepted' })
  async preview(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: ReceivePreviewDto) {
    return this.orders.receivePreview(await this.access.caller(req.user), id, dto);
  }

  @Post(':id/receive')
  @HttpCode(200)
  @ApiOperation({ summary: 'Buyer: confirm the delivery, in full or in part' })
  async receive(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: ReceiveDto) {
    return this.orders.receive(await this.access.caller(req.user), id, dto, req);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'Buyer: reject the whole delivery' })
  async reject(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: RejectDto) {
    return this.orders.reject(await this.access.caller(req.user), id, dto, req);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Either side: cancel before dispatch or collection' })
  async cancel(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: OptionalReasonDto) {
    return this.orders.cancel(await this.access.caller(req.user), id, dto, req);
  }
}
