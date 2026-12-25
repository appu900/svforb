import { Injectable, Logger } from '@nestjs/common';
import { EnterpriseRole, OrgRole, PlatformRole } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { errorCodeOf } from '../sell-more.errors';
import { NoticeAudience } from './notice-copy';

export interface Recipient {
  userId: number;
  email: string | null;
}

/** Who may open the screen a notice is about (R-SM-NOT-01): asked again at the moment of sending. */
@Injectable()
export class SellMoreRecipients {
  private readonly logger = new Logger(SellMoreRecipients.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
  ) {}

  async find(n: { organisationId: number; siteId: number | null; audience: NoticeAudience; userId?: number }): Promise<Recipient[]> {
    const members = await this.prisma.orgMemeberShip.findMany({
      where: {
        organisationId: n.organisationId,
        user: { isActive: true },
        ...(n.userId ? { userId: n.userId } : {}),
        // Everyone who could qualify; the access rules below decide.
        OR: [{ orgRole: { in: [OrgRole.SUPER_ADMIN, OrgRole.ORG_ADMIN] } }, { enterpriseRole: EnterpriseRole.SUPER_ADMIN }, ...(n.audience === 'SELLER' ? [{ canSell: true }] : n.audience === 'BUYER' ? [{ canBuy: true }] : [])],
      },
      select: { userId: true, user: { select: { email: true } } },
      orderBy: { userId: 'asc' },
    });
    const found: Recipient[] = [];
    for (const m of members) {
      const caller = await this.caller(m.userId, m.user.email, n.organisationId);
      if (caller && this.allowed(caller, n)) found.push({ userId: m.userId, email: m.user.email || null });
    }
    return found;
  }

  private allowed(c: SellMoreCaller, n: { siteId: number | null; audience: NoticeAudience }): boolean {
    if (c.viewOnly) return false;
    if (n.audience === 'HEAD_OFFICE') return c.isHeadOffice;
    const may = n.audience === 'SELLER' ? c.maySell : c.mayBuy;
    return may && (n.siteId === null || this.access.inReach(c, n.siteId));
  }

  /** The same rules as a signed-in request. */
  private async caller(userId: number, email: string, orgId: number): Promise<SellMoreCaller | null> {
    try {
      return await this.access.caller({ sub: userId, email, orgId, platformRole: PlatformRole.ORG_USER });
    } catch (err) {
      if (errorCodeOf(err) !== 'SELL_MORE_NOT_FOUND') this.logger.warn(`Sell More access of user ${userId} could not be read: ${(err as Error).message}`);
      return null;
    }
  }
}
