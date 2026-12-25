import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import type { SellMoreRequest } from '../common/sell-more-request';
import { actorOf } from '../common/sell-more-request';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { AdminRecallBatchDto, AdminRecallDto, AdminRecallsQueryDto, RecallBatchDto, RecallDto, RecallUpdateDto, RecallsQueryDto } from './recalls.dto';
import { SellMoreRecallsService } from './recalls.service';

/** M17A, M17B (CONTRACT B.8). */
@ApiTags('Sell More recalls')
@ApiBearerAuth('bearer')
@Controller('sell-more/recalls')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SellMoreRecallsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly recalls: SellMoreRecallsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Recalls sent (SELLER) or received (BUYER)' })
  async list(@Req() req: SellMoreRequest, @Query() q: RecallsQueryDto) {
    return this.recalls.list(await this.access.caller(req.user), q);
  }

  @Post('preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'How many buyers and cartons a recall reaches; changes nothing' })
  async preview(@Req() req: SellMoreRequest, @Body() dto: RecallBatchDto) {
    return this.recalls.preview(await this.sender(req), dto);
  }

  @Post()
  @ApiOperation({ summary: 'Head office or a site admin: recall a batch and alert every buyer' })
  async send(@Req() req: SellMoreRequest, @Body() dto: RecallDto) {
    const id = await this.recalls.send(await this.sender(req), dto, req);
    return this.recalls.get(await this.access.caller(req.user), id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One recall, as the seller or as an affected buyer' })
  async get(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.recalls.get(await this.access.caller(req.user), id);
  }

  @Post(':id/acknowledge')
  @HttpCode(200)
  @ApiOperation({ summary: 'Buyer: “I’ve isolated the stock”' })
  async acknowledge(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.recalls.acknowledge(await this.access.caller(req.user), id, req);
  }

  @Post(':id/updates')
  @HttpCode(200)
  @ApiOperation({ summary: 'Seller: a correction or news, sent to every buyer of the recall' })
  async update(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: RecallUpdateDto) {
    await this.recalls.update(await this.sender(req), id, dto, req);
    return this.recalls.get(await this.access.caller(req.user), id);
  }

  private async sender(req: SellMoreRequest) {
    return this.recalls.sender(await this.access.caller(req.user), await actorOf(this.prisma, req));
  }
}

/** Saveful recalls for a business (CONTRACT §C). */
@ApiTags('Sell More admin')
@ApiBearerAuth('bearer')
@Controller('admin/sell-more/recalls')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard, PlatformAdminGuard)
@NoCache()
export class SellMoreAdminRecallsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly recalls: SellMoreRecallsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Every recall, with who has not confirmed yet' })
  list(@Query() q: AdminRecallsQueryDto) {
    return this.recalls.adminList(q);
  }

  @Post('preview')
  @HttpCode(200)
  async preview(@Req() req: SellMoreRequest, @Body() dto: AdminRecallBatchDto) {
    return this.recalls.preview(await this.sender(req, dto.organisationId), dto);
  }

  @Post()
  async send(@Req() req: SellMoreRequest, @Body() dto: AdminRecallDto) {
    return this.recalls.adminGet(await this.recalls.send(await this.sender(req, dto.organisationId), dto, req));
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.recalls.adminGet(id);
  }

  @Post(':id/updates')
  @HttpCode(200)
  async update(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: RecallUpdateDto) {
    await this.recalls.update(await this.sender(req, await this.recalls.organisationOf(id)), id, dto, req);
    return this.recalls.adminGet(id);
  }

  private async sender(req: SellMoreRequest, organisationId: number) {
    return this.recalls.adminSender(organisationId, req.user.sub, await actorOf(this.prisma, req));
  }
}
