import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import type { SellMoreRequest } from '../common/sell-more-request';
import { actorOf, requireReason } from '../common/sell-more-request';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { AdminChargesQueryDto, ChargeReasonDto, ChargesQueryDto, CreditDto, FeesQueryDto, SellMoreFeesService } from './fees.service';

/** D08 "Fees & invoices" (CONTRACT B.7). */
@ApiTags('Sell More fees')
@ApiBearerAuth('bearer')
@Controller('sell-more/fees')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SellMoreFeesController {
  constructor(
    private readonly access: SellMoreAccessService,
    private readonly feesService: SellMoreFeesService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'One month: commission, monthly fee and what is overdue' })
  async fees(@Req() req: SellMoreRequest, @Query() q: FeesQueryDto) {
    return this.feesService.fees(await this.access.caller(req.user), q.month);
  }

  @Get('charges')
  @ApiOperation({ summary: 'Every fee with its tax invoice, newest first' })
  async charges(@Req() req: SellMoreRequest, @Query() q: ChargesQueryDto) {
    return this.feesService.list(await this.access.caller(req.user), q);
  }

  @Post('pay-now')
  @HttpCode(200)
  @ApiOperation({ summary: 'Head office: try every overdue fee again now' })
  async payNow(@Req() req: SellMoreRequest) {
    return this.feesService.payNow(await this.access.caller(req.user), req);
  }
}

/** Saveful's side of the same charges (CONTRACT §C). */
@ApiTags('Sell More admin')
@ApiBearerAuth('bearer')
@Controller('admin/sell-more/charges')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard, PlatformAdminGuard)
@NoCache()
export class SellMoreAdminChargesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fees: SellMoreFeesService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Charges of every business' })
  list(@Query() q: AdminChargesQueryDto) {
    return this.fees.adminList(q);
  }

  @Post(':id/retry')
  @HttpCode(200)
  @ApiOperation({ summary: 'Try the saved card again now' })
  async retry(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: ChargeReasonDto) {
    return this.fees.adminRetry(id, requireReason(dto.reason), await actorOf(this.prisma, req));
  }

  @Post(':id/waive')
  @HttpCode(200)
  @ApiOperation({ summary: 'Don’t collect a fee that is not paid yet' })
  async waive(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: ChargeReasonDto) {
    return this.fees.waive(id, requireReason(dto.reason), await actorOf(this.prisma, req));
  }

  @Post(':id/credit')
  @HttpCode(200)
  @ApiOperation({ summary: 'Give back part or all of an invoiced fee' })
  async credit(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: CreditDto) {
    return this.fees.credit(id, dto, requireReason(dto.reason), await actorOf(this.prisma, req));
  }
}
