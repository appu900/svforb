import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OrgRole } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { RedisService } from '../../../infra/redis/redis.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { EmailQueueService } from '../../notifications/queues/email.queue.service';
import { NotificationService } from '../../notifications/services/notification.service';
import { resolveCallerSiteId } from '../../foodlisting/utils/resolve-caller-site';
import { isPlanModule, type ProductModule, requiresBilling } from '../subscription.constants';
import { SubscriptionAccessService } from './subscription-access.service';

const MODULE_LABEL: Record<ProductModule, string> = {
  MFC: 'Make Food Count',
  CONNECT: 'Saveful Connect',
  SAVERS: 'Saveful Savers',
  SELL_MORE: 'Sell More',
};

/** One request per person per module a day — enough to nudge, not enough to spam. */
const REQUEST_COOLDOWN_SECONDS = 24 * 60 * 60;

/**
 * "Send request to admin": a site user who can't manage billing asks the
 * organisation's Super Admins to add a module to the plan. They get an email
 * with a link to the plans page, and a push in the app when they use it.
 */
@Injectable()
export class ModuleRequestService {
  private readonly logger = new Logger(ModuleRequestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    private readonly email: EmailQueueService,
    private readonly notifications: NotificationService,
    private readonly access: SubscriptionAccessService,
  ) {}

  async request(caller: Jwtpayload, module: string): Promise<{ message: string; alreadySent?: boolean }> {
    // Only plan modules can be "added to the plan"; Savers / Sell More are switched by admins.
    if (!isPlanModule(module)) {
      throw new BadRequestException('Unknown module.');
    }
    const wanted = module;
    if (!caller.orgId || !requiresBilling(caller.orgType)) {
      throw new ForbiddenException('Your organisation does not need a plan for this.');
    }

    const entitlements = await this.access.getEntitlements(caller);
    if (entitlements.modules.includes(wanted)) {
      return { message: `${MODULE_LABEL[wanted]} is already in your plan.` };
    }

    const key = `module-request:${caller.sub}:${wanted}`;
    if (await this.redis.get(key)) {
      return {
        message: `You've already asked your admin to add ${MODULE_LABEL[wanted]}. We'll let them know again tomorrow if you ask then.`,
        alreadySent: true,
      };
    }

    const [requester, admins, siteId] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: caller.sub }, select: { firstName: true, lastName: true, email: true } }),
      this.prisma.orgMemeberShip.findMany({
        where: { organisationId: caller.orgId, orgRole: OrgRole.SUPER_ADMIN, userId: { not: caller.sub } },
        select: { user: { select: { id: true, firstName: true, email: true, isActive: true } } },
      }),
      resolveCallerSiteId(this.prisma, caller).catch(() => null),
    ]);
    const recipients = admins.map((m) => m.user).filter((u) => u.isActive);
    if (!recipients.length) {
      throw new HttpException(
        { code: 'NO_ADMIN', message: "We couldn't find an admin for your organisation. Please contact Saveful support." },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const site = siteId
      ? await this.prisma.site.findUnique({ where: { id: siteId }, select: { name: true } }).catch(() => null)
      : null;
    const requesterName = [requester?.firstName, requester?.lastName].filter(Boolean).join(' ') || 'A team member';
    const label = MODULE_LABEL[wanted];
    const frontendUrl = (this.config.get<string>('FRONTEND_URL') || this.config.get<string>('APP_URL', 'https://enterprise.saveful.app')).replace(/\/$/, '');
    const plansUrl = `${frontendUrl}/business/plans`;

    await Promise.all(
      recipients.map((admin) =>
        this.email
          .sendModuleRequest({
            to: admin.email,
            adminName: admin.firstName || 'there',
            requesterName,
            requesterEmail: requester?.email ?? caller.email,
            siteName: site?.name ?? null,
            moduleLabel: label,
            plansUrl,
          })
          .catch((err) => this.logger.warn(`Module request email to ${admin.id} failed: ${String(err)}`)),
      ),
    );
    // Push is a bonus: an admin without the app still has the email.
    await this.notifications
      .send({
        title: `${requesterName} would like to use ${label}`,
        body: `Add ${label} to your plan on the Saveful website.`,
        targetUserIds: recipients.map((u) => String(u.id)),
        allowEmptyTargets: true,
      })
      .catch((err) => this.logger.warn(`Module request push failed: ${String(err)}`));

    await this.redis.set(key, '1', REQUEST_COOLDOWN_SECONDS);
    return { message: `Request sent. We've let your admin know you'd like to use ${label}.` };
  }
}
