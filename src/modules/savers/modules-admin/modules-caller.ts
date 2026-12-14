import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EnterpriseRole, OrgType, SiteRole } from '@prisma/client';
import { Request } from 'express';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { EnterpriseScopeService } from '../../enterprise/services/enterprise-scope.service';
import { viewOnly } from '../savers.errors';

/** R-PERM-05: these never see /savers routes. */
const NO_SAVERS_ORG_TYPES: readonly OrgType[] = [
  OrgType.CHARITY,
  OrgType.CHARITY_SINGLE,
  OrgType.CHARITY_MULTI,
  OrgType.FARMER_CONSUMER,
];

export type SaversRequest = Request & { user: Jwtpayload };

/**
 * Who may use GET/PUT /savers/modules (D07, R-MOD-03, R-PERM-01/02/05):
 * - enterprise organisations only; read by SUPER_ADMIN or ENTERPRISE_ADMIN, write by SUPER_ADMIN;
 * - ENTERPRISE_ADMIN writes → 403 SAVERS_VIEW_ONLY; other roles → 403;
 * - charities, farmer consumers and drivers → 404.
 */
@Injectable()
export class ModulesCallerPolicy {
  constructor(
    private readonly prisma: PrismaService,
    private readonly enterprise: EnterpriseScopeService,
  ) {}

  /** Returns the org and the sites the caller may see (null = all). */
  async forRead(caller: Jwtpayload): Promise<{ organisationId: number; siteIds: number[] | null }> {
    const organisationId = await this.base(caller);
    const role = await this.enterprise.getEnterpriseRole(caller);
    if (role !== EnterpriseRole.SUPER_ADMIN && role !== EnterpriseRole.ENTERPRISE_ADMIN) {
      throw new ForbiddenException('Only Enterprise Super Admins and Enterprise Admins can see modules.');
    }
    return { organisationId, siteIds: await this.enterprise.getAllowedSiteIds(caller) };
  }

  async forWrite(caller: Jwtpayload): Promise<{ organisationId: number }> {
    const organisationId = await this.base(caller);
    const role = await this.enterprise.getEnterpriseRole(caller);
    if (role === EnterpriseRole.ENTERPRISE_ADMIN) throw viewOnly();
    if (role !== EnterpriseRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only Enterprise Super Admins can switch modules.');
    }
    return { organisationId };
  }

  private async base(caller: Jwtpayload): Promise<number> {
    if (!caller.orgId) throw new ForbiddenException('Not part of an organisation');
    if ((caller.orgType && NO_SAVERS_ORG_TYPES.includes(caller.orgType)) || caller.siteRole === SiteRole.DRIVER) {
      throw new NotFoundException();
    }
    return this.enterprise.assertEnterprise(caller);
  }

  /** Audit identity for the signed-in user. */
  async actor(req: SaversRequest): Promise<ModuleSwitchActor> {
    const user = await this.prisma.user.findUnique({
      where: { id: req.user.sub },
      select: { id: true, firstName: true, lastName: true, email: true },
    });
    const name = user ? `${user.firstName} ${user.lastName}`.trim() : '';
    return {
      userId: user?.id ?? null,
      name: name || req.user.email || 'Unknown user',
      email: user?.email ?? req.user.email ?? '',
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
    };
  }
}
