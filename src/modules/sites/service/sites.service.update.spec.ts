import { ForbiddenException } from '@nestjs/common';
import { OrgRole, OrgType, SiteRole } from '@prisma/client';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { SitesService } from './sites.service';

/** PATCH /sites/:siteId: who may edit a site. The database and audit helpers are stubbed. */
function setup() {
  const site = { id: 1, name: 'Melbourne', organisationName: 'Cafe', collectionDays: [] };
  const update = jest.fn().mockResolvedValue(site);
  const service = Object.assign(Object.create(SitesService.prototype), {
    prisma: {
      site: { findUnique: jest.fn().mockResolvedValue(site), update },
    },
    logger: { log: jest.fn() },
    isEnterpriseWide: jest.fn().mockResolvedValue(false),
    assignedSiteIds: jest.fn().mockResolvedValue([]),
    assertSiteInOrg: jest.fn().mockResolvedValue(site),
    assertStructureTargets: jest.fn().mockResolvedValue(undefined),
    placeSite: jest.fn().mockResolvedValue(undefined),
    syncSiteAdminContact: jest.fn().mockResolvedValue(undefined),
    recordSiteAudit: jest.fn().mockResolvedValue(undefined),
    loadFormattedSite: jest.fn().mockResolvedValue(site),
  }) as SitesService;
  return { service, update };
}

const caller = (over: Partial<Jwtpayload>): Jwtpayload =>
  ({ sub: 9, orgId: 7, orgRole: OrgRole.SUPER_ADMIN, orgType: OrgType.BUSINESS_SINGLE, siteId: 1, ...over }) as Jwtpayload;

const hours = {
  collectionDays: ['mon', 'tue'],
  collectionStartTime: '15:00',
  collectionEndTime: '18:00',
  collectionInstructions: 'Front counter.',
  timezone: 'Australia/Melbourne',
};

describe('SitesService.updateSite', () => {
  it.each([OrgType.BUSINESS_SINGLE, OrgType.BUSINESS_MULTI])('%s owner saves collection hours, instructions and timezone', async (orgType) => {
    const { service, update } = setup();
    await service.updateSite(caller({ orgType }), 1, hours);
    expect(update).toHaveBeenCalledWith({ where: { id: 1 }, data: expect.objectContaining(hours) });
  });

  it.each([OrgType.CHARITY_SINGLE, OrgType.FARMER_PRODUCER])('%s is refused', async (orgType) => {
    const { service, update } = setup();
    await expect(service.updateSite(caller({ orgType }), 1, hours)).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ['another site', 2],
    ['the same single-site business', 1],
  ])('staff of %s are refused', async (_name, siteId) => {
    const { service, update } = setup();
    const staff = caller({ orgRole: undefined, siteId, siteRole: SiteRole.STAFF });
    await expect(service.updateSite(staff, 1, hours)).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });
});
