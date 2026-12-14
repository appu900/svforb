import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { OutboxAdminService } from '../../outbox/outbox-admin.service';
import { ModulesCallerPolicy, SaversRequest } from '../modules-admin/modules-caller';
import { reasonRequired } from '../savers.errors';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { SaversOutboxEventDto, SaversOutboxReplayDto } from './outbox-admin.dto';

/** PF4 Replay button: re-send a DEAD outbox event to sv1 (CONTRACT §E). */
@ApiTags('Savers admin: outbox')
@ApiBearerAuth('bearer')
@Controller('admin/savers/outbox')
@UseGuards(SaversEnabledGuard, JwtAuthGuard, PlatformAdminGuard)
export class SaversOutboxAdminController {
  constructor(
    private readonly outbox: OutboxAdminService,
    private readonly policy: ModulesCallerPolicy,
  ) {}

  @Post(':id/replay')
  @HttpCode(200)
  @ApiOperation({ summary: 'Re-send a DEAD outbox event (reason required, audited)' })
  @ApiResponse({ status: 200, type: SaversOutboxEventDto })
  @ApiResponse({ status: 400, description: 'SAVERS_REASON_REQUIRED' })
  @ApiResponse({ status: 403, description: 'Not a platform admin' })
  @ApiResponse({ status: 404, description: 'No event with this id' })
  @ApiResponse({ status: 409, description: 'The event is not DEAD' })
  async replay(@Req() req: SaversRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SaversOutboxReplayDto) {
    const reason = dto.reason?.trim();
    if (!reason) throw reasonRequired();
    return this.outbox.replay(id, reason, await this.policy.actor(req));
  }
}
