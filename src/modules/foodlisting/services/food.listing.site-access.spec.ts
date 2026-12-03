import { ForbiddenException } from '@nestjs/common';
import { EnterpriseRole, OrgRole, PlatformRole } from '@prisma/client';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { FoodListingService } from './food.listing.service';

type Membership = { orgRole: OrgRole | null; enterpriseRole: EnterpriseRole | null } | null;

function serviceWith(membership: Membership, accessSiteIds: number[], siteCount = 5) {
  const prisma = {
    orgMemeberShip: { findFirst: jest.fn().mockResolvedValue(membership) },
    siteAccess: { findMany: jest.fn().mockResolvedValue(accessSiteIds.map((siteId) => ({ siteId }))) },
    site: { count: jest.fn().mockResolvedValue(siteCount) },
    userScope: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const service = new FoodListingService(prisma as never, null as never, null as never, null as never, null as never, null as never);
  const check = (caller: Partial<Jwtpayload>, siteId: number) =>
    (service as unknown as { assertCanListForSite: (c: Jwtpayload, o: number, s: number) => Promise<void> }).assertCanListForSite(
      { sub: 7, email: 'a@b.c', platformRole: PlatformRole.ORG_USER, orgId: 3, ...caller } as Jwtpayload,
      3,
      siteId,
    );
  return { check };
}

describe('Listing for a site', () => {
  it('lets a site admin list for a site they hold', async () => {
    const { check } = serviceWith({ orgRole: OrgRole.ORG_MEMBER, enterpriseRole: EnterpriseRole.SITE_ADMIN }, [11, 12]);
    await expect(check({}, 12)).resolves.toBeUndefined();
  });

  it('refuses a site admin listing for another site in the organisation', async () => {
    const { check } = serviceWith({ orgRole: OrgRole.ORG_MEMBER, enterpriseRole: EnterpriseRole.SITE_ADMIN }, [11, 12]);
    await expect(check({}, 13)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses site staff listing outside their sites', async () => {
    const { check } = serviceWith({ orgRole: OrgRole.ORG_MEMBER, enterpriseRole: null }, [11]);
    await expect(check({}, 14)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('accepts the site the token is signed in to', async () => {
    const { check } = serviceWith({ orgRole: OrgRole.ORG_MEMBER, enterpriseRole: null }, [11]);
    await expect(check({ siteId: 14 }, 14)).resolves.toBeUndefined();
  });

  it('keeps every site open to head office', async () => {
    for (const orgRole of [OrgRole.SUPER_ADMIN, OrgRole.ORG_ADMIN]) {
      const { check } = serviceWith({ orgRole, enterpriseRole: null }, [11]);
      await expect(check({}, 14)).resolves.toBeUndefined();
    }
  });

  it('keeps every site open to an enterprise super admin', async () => {
    const { check } = serviceWith({ orgRole: OrgRole.ORG_MEMBER, enterpriseRole: EnterpriseRole.SUPER_ADMIN }, [11]);
    await expect(check({}, 14)).resolves.toBeUndefined();
  });

  it('keeps every site open to platform admins', async () => {
    const { check } = serviceWith(null, []);
    await expect(check({ platformRole: PlatformRole.PLATFORM_ADMIN }, 14)).resolves.toBeUndefined();
  });

  it('leaves a single-site owner with no site rows unchanged', async () => {
    const { check } = serviceWith({ orgRole: OrgRole.ORG_MEMBER, enterpriseRole: null }, [], 1);
    await expect(check({}, 11)).resolves.toBeUndefined();
  });
});
