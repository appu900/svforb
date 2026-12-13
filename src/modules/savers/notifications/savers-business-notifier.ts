import { Injectable, Logger } from '@nestjs/common';
import { EnterpriseRole, OrgRole } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { NotificationService } from '../../notifications/services/notification.service';

/** Injection token, so specs (and apps without NotificationModule) can swap the sender. */
export const SAVERS_BUSINESS_NOTIFIER = Symbol('SAVERS_BUSINESS_NOTIFIER');

/** Business notification types (SPEC §9). S4 sends SAVERS_VERIFICATION_CHANGED; later milestones add the rest. */
export type SaversBusinessNotificationType = 'SAVERS_VERIFICATION_CHANGED';

export interface SaversBusinessNotifier {
  verificationChanged(organisationId: number): Promise<void>;
}

/**
 * DRAFT copy, awaiting sign-off (no design for this notification yet). Title from SPEC §4 R-ACT-04.
 */
export const VERIFICATION_CHANGED_COPY = {
  title: 'Verification status changed',
  body: 'Your payout account needs attention. New Saveful Savers listings are paused until it is verified again.',
} as const;

/**
 * Push to the organisation's admins through the existing NotificationService (business app). Per-type preferences
 * (B.9) arrive later; until then every admin gets it. Never throws: a failed push must not fail a webhook job.
 */
@Injectable()
export class PushSaversBusinessNotifier implements SaversBusinessNotifier {
  private readonly logger = new Logger(PushSaversBusinessNotifier.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  async verificationChanged(organisationId: number): Promise<void> {
    await this.sendToAdmins(organisationId, 'SAVERS_VERIFICATION_CHANGED', VERIFICATION_CHANGED_COPY);
  }

  private async sendToAdmins(
    organisationId: number,
    type: SaversBusinessNotificationType,
    copy: { title: string; body: string },
  ): Promise<void> {
    try {
      const admins = await this.prisma.orgMemeberShip.findMany({
        where: {
          organisationId,
          OR: [{ orgRole: { in: [OrgRole.SUPER_ADMIN, OrgRole.ORG_ADMIN] } }, { enterpriseRole: EnterpriseRole.SUPER_ADMIN }],
        },
        select: { userId: true },
      });
      if (!admins.length) return;
      await this.notifications.send({
        title: copy.title,
        body: copy.body,
        data: { type, organisationId: String(organisationId) },
        deepLink: 'savefulbusiness://savers/activation',
        targetUserIds: admins.map((a) => String(a.userId)),
        targetApp: 'business',
      });
    } catch (err) {
      this.logger.error(`Savers ${type} notification failed for org ${organisationId}: ${(err as Error).message}`);
    }
  }
}
