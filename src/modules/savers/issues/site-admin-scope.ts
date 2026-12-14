import { ForbiddenException, Injectable } from '@nestjs/common';
import { EnterpriseRole, SiteRole } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ProductCaller } from '../products/product-access';

/** Enterprise roles that act for every site in their reach (as R-PERM-04 closing). */
const MANAGING_ROLES: readonly EnterpriseRole[] = [EnterpriseRole.GROUP_ADMIN, EnterpriseRole.CLUSTER_ADMIN, EnterpriseRole.SITE_ADMIN];

/**
 * SPEC §2 "Customer issues reply (B24)" and recalls (S11c): SITE_ADMIN or above; STAFF no. Returns the sites the
 * caller manages: null = every site of the organisation (head office), [] = none. The view-only Enterprise Admin
 * reads its reach (writes are refused separately with SAVERS_VIEW_ONLY).
 */
@Injectable()
export class SiteAdminScope {
  constructor(private readonly prisma: PrismaService) {}

  async managedSites(caller: ProductCaller): Promise<number[] | null> {
    if (caller.isHeadOffice) return null;
    if (caller.viewOnly || (caller.role !== null && MANAGING_ROLES.includes(caller.role))) return caller.reach;
    const rows = await this.prisma.siteAccess.findMany({
      where: { userId: caller.userId, siteRole: SiteRole.SITE_ADMIN, organisationId: caller.organisationId },
      select: { siteId: true },
    });
    const admin = rows.map((r) => r.siteId);
    return caller.reach === null ? admin : admin.filter((id) => caller.reach!.includes(id));
  }

  /** 403 unless the caller manages at least one site. */
  async requireSites(caller: ProductCaller, action: string): Promise<number[] | null> {
    const sites = await this.managedSites(caller);
    if (sites !== null && sites.length === 0) throw new ForbiddenException(`Only a site admin or above can ${action}.`);
    return sites;
  }
}
