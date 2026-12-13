import { Injectable } from '@nestjs/common';
import { ModuleKey, ModuleScope, PlatformRole } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { SubscriptionAccessService } from '../../subscriptions/services/subscription-access.service';
import { isPlanModule } from '../../subscriptions/subscription.constants';

/**
 * Is a module in effect at a site (R-MOD-02)?
 *   org switch on  ∧  site switch not off  ∧  (MFC/CONNECT only) the plan entitles it.
 * - A missing site row means "not off".
 * - A missing org row: MFC/CONNECT follow the plan (so plan changes keep working); SAVERS/SELL_MORE are off.
 * - ORG-scope modules (SELL_MORE) ignore site switches.
 * Existing plan gating (@RequiresModule, SubscriptionInterceptor) is not changed by this.
 */
@Injectable()
export class ModuleAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionAccessService,
  ) {}

  async isEffective(siteId: number, module: ModuleKey): Promise<boolean> {
    const site = await this.prisma.site.findUnique({
      where: { id: siteId },
      select: { organisationId: true },
    });
    if (!site) return false;

    const [def, orgRow, siteRow] = await Promise.all([
      this.prisma.productModuleDef.findUnique({ where: { key: module } }),
      this.prisma.orgModule.findUnique({
        where: { organisationId_module: { organisationId: site.organisationId, module } },
      }),
      this.prisma.siteModule.findUnique({ where: { siteId_module: { siteId, module } } }),
    ]);
    if (!def?.isActive) return false;

    const planModule = isPlanModule(module);
    const planAllows = planModule ? await this.planEntitles(site.organisationId, module) : true;
    if (!planAllows) return false;

    const orgOn = orgRow ? orgRow.enabled : planModule;
    if (!orgOn) return false;
    if (def.scope === ModuleScope.ORG) return true;
    return siteRow ? siteRow.enabled : true;
  }

  private async planEntitles(organisationId: number, module: 'MFC' | 'CONNECT'): Promise<boolean> {
    const org = await this.prisma.organisation.findUnique({
      where: { id: organisationId },
      select: { organizationType: true },
    });
    if (!org) return false;
    // Same entitlement logic the existing plan gating uses, for this organisation.
    const caller: Jwtpayload = {
      sub: 0,
      email: '',
      platformRole: PlatformRole.ORG_USER,
      orgId: organisationId,
      orgType: org.organizationType,
    };
    const ent = await this.subscriptions.getEntitlements(caller);
    return !ent.billingRequired || ent.modules.includes(module);
  }
}
