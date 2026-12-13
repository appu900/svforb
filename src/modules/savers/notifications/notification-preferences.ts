import { BadRequestException, Body, Controller, Get, Injectable, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IsObject } from 'class-validator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversRequest } from '../modules-admin/modules-caller';
import { ProductAccessPolicy, ProductCaller } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import {
  DEFAULT_SAVERS_NOTIFICATION_CHANNEL,
  SAVERS_BUSINESS_NOTIFICATION_TYPES,
  SAVERS_NOTIFICATION_CHANNELS,
  SaversBusinessNotificationType,
  SaversNotificationChannel,
} from './savers-business-notifier';

export type SaversNotificationPreferences = { types: Record<SaversBusinessNotificationType, SaversNotificationChannel> };

/** PUT /savers/notification-preferences (CONTRACT B.9). Only the types sent change. */
export class SaversNotificationPreferencesDto {
  @ApiProperty({
    example: { SAVERS_NEW_ORDER: 'BOTH', SAVERS_LISTING_EXPIRING: 'OFF' },
    description: `Type → ${SAVERS_NOTIFICATION_CHANNELS.join('|')}. Types: ${SAVERS_BUSINESS_NOTIFICATION_TYPES.join(', ')}`,
  })
  @IsObject()
  types!: Record<string, string>;
}

/**
 * Business notification preferences (S14c, SPEC §9, CONTRACT B.9): per user, per type, PUSH / EMAIL / BOTH / OFF;
 * no stored row = PUSH. The caller's own preferences only. The business notifier honours them for every type.
 */
@Injectable()
export class NotificationPreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  async get(caller: ProductCaller): Promise<SaversNotificationPreferences> {
    const rows = await this.prisma.businessNotificationPreference.findMany({ where: { userId: caller.userId }, select: { type: true, channel: true } });
    const stored = new Map(rows.map((r) => [r.type, r.channel as SaversNotificationChannel]));
    const types = Object.fromEntries(
      SAVERS_BUSINESS_NOTIFICATION_TYPES.map((t) => [t, stored.get(t) ?? DEFAULT_SAVERS_NOTIFICATION_CHANNEL]),
    ) as SaversNotificationPreferences['types'];
    return { types };
  }

  async put(caller: ProductCaller, dto: SaversNotificationPreferencesDto): Promise<SaversNotificationPreferences> {
    const entries = Object.entries(dto.types ?? {});
    if (!entries.length) throw new BadRequestException('Send at least one type.');
    for (const [type, channel] of entries) {
      if (!(SAVERS_BUSINESS_NOTIFICATION_TYPES as readonly string[]).includes(type)) throw new BadRequestException(`Unknown notification type: ${type}`);
      if (!(SAVERS_NOTIFICATION_CHANNELS as readonly string[]).includes(channel)) {
        throw new BadRequestException(`${type} must be one of ${SAVERS_NOTIFICATION_CHANNELS.join(', ')}`);
      }
    }
    await this.prisma.$transaction(
      entries.map(([type, channel]) =>
        this.prisma.businessNotificationPreference.upsert({
          where: { userId_type: { userId: caller.userId, type } },
          create: { userId: caller.userId, type, channel },
          update: { channel },
        }),
      ),
    );
    return this.get(caller);
  }
}

@ApiTags('Savers notification preferences')
@ApiBearerAuth('bearer')
@Controller('savers/notification-preferences')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversNotificationPreferencesController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly prefs: NotificationPreferencesService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Your channel for each Savers business notification (default PUSH)' })
  @ApiResponse({ status: 200, description: '{ types: { SAVERS_NEW_ORDER: "PUSH"|"EMAIL"|"BOTH"|"OFF", … } } (every type)' })
  @ApiResponse({ status: 404, description: 'Charity, farmer-consumer and driver callers' })
  async get(@Req() req: SaversRequest) {
    return this.prefs.get(await this.policy.resolve(req.user));
  }

  @Put()
  @ApiOperation({ summary: 'Change your channel for some types; the others are kept' })
  @ApiResponse({ status: 200, description: 'As GET (every type)' })
  @ApiResponse({ status: 400, description: 'Unknown type or channel; empty' })
  @ApiResponse({ status: 404, description: 'Charity, farmer-consumer and driver callers' })
  async put(@Req() req: SaversRequest, @Body() dto: SaversNotificationPreferencesDto) {
    return this.prefs.put(await this.policy.resolve(req.user), dto);
  }
}
