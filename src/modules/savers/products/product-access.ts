import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EnterpriseRole, OrgRole, OrgType, SiteRole } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { isViewOnlyRole } from '../../enterprise/enterprise.permissions';
import { EnterpriseScopeService } from '../../enterprise/services/enterprise-scope.service';
import { forbiddenSite, viewOnly } from '../savers.errors';

/** R-PERM-05: these never see /savers routes. */
const NO_SAVERS_ORG_TYPES: readonly OrgType[] = [
  OrgType.CHARITY,
  OrgType.CHARITY_SINGLE,
  OrgType.CHARITY_MULTI,
  OrgType.FARMER_CONSUMER,
];

/** Who is calling a product route, resolved on the server (R-PERM-01). */
export interface ProductCaller {
  userId: number;
  organisationId: number;
  /** Sites the caller may see; null = every site of the organisation. */
  reach: number[] | null;
  /** Enterprise role as stored now (org owners count as SUPER_ADMIN), or null. */
  role: EnterpriseRole | null;
  /** May create and edit ORG (shared library) products (R-PERM-03). */
  isHeadOffice: boolean;
  viewOnly: boolean;
  /** The site in the token, used as the default B04C stock site for ORG products. */
  tokenSiteId: number | null;
}

/**
 * Product permissions (SPEC §2, R-PERM-01..05), modelled on MfcAccessService:
 * - reach: EnterpriseScopeService.getAllowedSiteIds, except that a non-enterprise org owner/ORG_ADMIN covers the
 *   whole organisation (SPEC §2 "single-site owner / ORG_ADMIN");
 * - SITE products: anyone with the site in reach, except view-only roles (403 SAVERS_VIEW_ONLY);
 * - ORG products: head office only, i.e. Enterprise Super Admin, or the owner/ORG_ADMIN of a non-enterprise org;
 * - out of reach → 404 SAVERS_FORBIDDEN_SITE; charities, farmer consumers and drivers → 404.
 */
@Injectable()
export class ProductAccessPolicy {
  constructor(
    private readonly prisma: PrismaService,
    private readonly enterprise: EnterpriseScopeService,
  ) {}

  async resolve(user: Jwtpayload): Promise<ProductCaller> {
    if ((user.orgType && NO_SAVERS_ORG_TYPES.includes(user.orgType)) || user.siteRole === SiteRole.DRIVER) {
      throw new NotFoundException();
    }
    if (!user.orgId) throw new ForbiddenException('Not part of an organisation');
    const organisationId = user.orgId;

    const membership = await this.prisma.orgMemeberShip.findUnique({
      where: { userId_organisationId: { userId: user.sub, organisationId } },
      select: { enterpriseRole: true, orgRole: true },
    });
    if (!membership) throw new NotFoundException();

    const role = await this.enterprise.getEnterpriseRole(user);
    const isEnterprise = await this.enterprise.isEnterprise(organisationId);
    const isOrgAdmin = membership.orgRole === OrgRole.SUPER_ADMIN || membership.orgRole === OrgRole.ORG_ADMIN;
    const viewOnlyRole = isViewOnlyRole(role);

    const reach = !isEnterprise && isOrgAdmin ? null : await this.enterprise.getAllowedSiteIds(user);
    const isHeadOffice = !viewOnlyRole && (role === EnterpriseRole.SUPER_ADMIN || (!isEnterprise && isOrgAdmin));

    return {
      userId: user.sub,
      organisationId,
      reach,
      role,
      isHeadOffice,
      viewOnly: viewOnlyRole,
      tokenSiteId: user.siteId ?? null,
    };
  }

  async isSiteInReach(caller: ProductCaller, siteId: number): Promise<boolean> {
    if (caller.reach !== null) return caller.reach.includes(siteId);
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, organisationId: caller.organisationId },
      select: { id: true },
    });
    return Boolean(site);
  }

  async assertSiteInReach(caller: ProductCaller, siteId: number): Promise<void> {
    if (!(await this.isSiteInReach(caller, siteId))) throw forbiddenSite({ siteId });
  }

  /** Create/edit a SITE product at `siteId`. */
  async assertCanWriteSite(caller: ProductCaller, siteId: number): Promise<void> {
    await this.assertSiteInReach(caller, siteId);
    if (caller.viewOnly) throw viewOnly();
  }

  /** Create/edit an ORG (shared library) product (R-PERM-03). */
  assertCanWriteOrg(caller: ProductCaller): void {
    if (caller.viewOnly) throw viewOnly();
    if (!caller.isHeadOffice) {
      throw new ForbiddenException('Only head office can create or change shared library products.');
    }
  }

  /** Any write at all (photo upload). */
  assertCanWriteAny(caller: ProductCaller): void {
    if (caller.viewOnly) throw viewOnly();
    if (!caller.isHeadOffice && caller.reach !== null && caller.reach.length === 0) throw new NotFoundException();
  }
}
