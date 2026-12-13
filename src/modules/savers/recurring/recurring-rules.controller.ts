import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Query, Req, UseGuards, BadRequestException } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversRequest } from '../modules-admin/modules-caller';
import { ProductAccessPolicy } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { RecurringGeneratorService } from './recurring-generator.service';
import { RecurringRulesService } from './recurring-rules.service';
import { SaversCreateRecurringRuleDto, SaversRecurringRuleListQueryDto, SaversUpdateRecurringRuleDto } from './recurring.dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND = 'Not found, deleted, other organisation, out of reach; charity/farmer/driver callers';
const RULE_ERRORS =
  'Validation; SAVERS_INVALID_PRICE, SAVERS_DISCOUNT_TOO_LOW, SAVERS_INVALID_QUANTITY, SAVERS_INVALID_WINDOW, SAVERS_WINDOW_AFTER_USE_BY (checked against the next occurrence); SAVERS_DECLARATION_REQUIRED (autoPublish without a declaration); SAVERS_TERMS_REQUIRED';

/**
 * Recurring listing rules (S14a, SPEC §5.8, CONTRACT B.3 recurring). Same "Who" as listings. A rule generates a draft
 * 24 h before each collection window (site timezone); the business confirms it (POST /savers/listings/:id/confirm)
 * unless the rule auto-publishes under a declaration renewed in the last 7 days.
 */
@ApiTags('Savers recurring rules')
@ApiBearerAuth('bearer')
@Controller('savers/recurring-rules')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversRecurringRulesController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly rules: RecurringRulesService,
    private readonly generator: RecurringGeneratorService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Recurring rules in reach, newest first' })
  @ApiResponse({ status: 200, description: '{ rows: RecurringRule[], pagination }' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  async list(@Req() req: SaversRequest, @Query() query: SaversRecurringRuleListQueryDto) {
    return this.rules.list(await this.policy.resolve(req.user), query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One recurring rule' })
  @ApiResponse({ status: 200, description: 'RecurringRule' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  async get(@Req() req: SaversRequest, @Param('id') id: string) {
    return this.rules.get(await this.policy.resolve(req.user), id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a recurring rule; a draft for a window starting within 24 h is generated straight away' })
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'uuid; a retry with the same key and body returns the same rule (other body → 409)' })
  @ApiResponse({ status: 201, description: 'RecurringRule' })
  @ApiResponse({ status: 400, description: RULE_ERRORS })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE; product not found' })
  @ApiResponse({ status: 409, description: 'SAVERS_IDEMPOTENCY_CONFLICT; SAVERS_MARKET_NOT_LIVE' })
  async create(@Req() req: SaversRequest, @Body() dto: SaversCreateRecurringRuleDto, @Headers('idempotency-key') key: string | undefined) {
    if (key !== undefined && !UUID.test(key)) throw new BadRequestException('Idempotency-Key must be a uuid.');
    const caller = await this.policy.resolve(req.user);
    const rule = await this.rules.create(caller, dto, key ? key.toLowerCase() : null);
    await this.generator.generateRuleNow(rule.id);
    return this.rules.get(caller, rule.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change a rule (dates not yet generated). declarationAccepted + termsVersion renews the declaration for 7 days' })
  @ApiResponse({ status: 200, description: 'RecurringRule' })
  @ApiResponse({ status: 400, description: RULE_ERRORS })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  async update(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversUpdateRecurringRuleDto) {
    const caller = await this.policy.resolve(req.user);
    await this.rules.update(caller, id, dto);
    await this.generator.generateRuleNow(id);
    return this.rules.get(caller, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a rule: no more listings; drafts still awaiting confirmation are removed' })
  @ApiResponse({ status: 204, description: 'Deleted' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  async remove(@Req() req: SaversRequest, @Param('id') id: string): Promise<void> {
    await this.rules.remove(await this.policy.resolve(req.user), id);
  }
}
