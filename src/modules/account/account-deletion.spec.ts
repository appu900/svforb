import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AccountDeletionService, ACCOUNT_DELETION_ERROR } from './account-deletion.service';

type Membership = {
  organisationId: number;
  orgRole: 'SUPER_ADMIN' | 'ORG_ADMIN' | 'ORG_MEMBER';
  organisation: {
    id: number;
    name: string;
    organizationType: string;
    enterpriseProfile: { id: number } | null;
  };
};

const caller = { sub: 7, email: 'sam@cafe.test', platformRole: 'ORG_USER', orgId: 1 } as any;

function membership(over: Partial<Membership> = {}, org: Partial<Membership['organisation']> = {}): Membership {
  return {
    organisationId: 1,
    orgRole: 'ORG_MEMBER',
    ...over,
    organisation: {
      id: 1,
      name: 'Corner Cafe',
      organizationType: 'BUSINESS_SINGLE',
      enterpriseProfile: null,
      ...org,
    },
  };
}

function setup(opts: {
  memberships?: Membership[];
  isActive?: boolean;
  platformRole?: string;
  driverPickups?: number;
  otherMembers?: number;
  openClaims?: number;
  openShared?: number;
  openOrders?: number;
  openListings?: number[];
  subscription?: { status: string; cancelAtPeriodEnd: boolean } | null;
} = {}) {
  const prisma: any = {
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: 7,
        isActive: opts.isActive ?? true,
        platformRole: opts.platformRole ?? 'ORG_USER',
        orgMemeberShips: opts.memberships ?? [membership()],
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    driverPickup: { count: jest.fn().mockResolvedValue(opts.driverPickups ?? 0) },
    orgMemeberShip: {
      count: jest.fn().mockResolvedValue(opts.otherMembers ?? 0),
      deleteMany: jest.fn().mockResolvedValue({}),
    },
    foodClaim: { count: jest.fn().mockResolvedValue(opts.openClaims ?? 0) },
    foodListing: {
      count: jest.fn().mockResolvedValue(opts.openShared ?? 0),
      findMany: jest.fn().mockResolvedValue((opts.openListings ?? []).map((id) => ({ id }))),
      updateMany: jest.fn().mockResolvedValue({}),
    },
    saversOrder: { count: jest.fn().mockResolvedValue(opts.openOrders ?? 0) },
    orgSubscription: {
      findUnique: jest.fn().mockResolvedValue(opts.subscription === undefined ? null : opts.subscription),
    },
    site: { updateMany: jest.fn().mockResolvedValue({}) },
    siteAccess: { deleteMany: jest.fn().mockResolvedValue({}) },
    userScope: { deleteMany: jest.fn().mockResolvedValue({}) },
    consolidatedGroupMember: { deleteMany: jest.fn().mockResolvedValue({}) },
    deviceToken: { deleteMany: jest.fn().mockResolvedValue({}) },
    userNotificationPreference: { deleteMany: jest.fn().mockResolvedValue({}) },
  };
  prisma.$transaction = jest.fn((fn: (tx: any) => unknown) => fn(prisma));

  const billing = { cancelSubscription: jest.fn().mockResolvedValue({}) };
  const listingCache = {
    delListing: jest.fn().mockResolvedValue(undefined),
    invalidateOrgPage1: jest.fn().mockResolvedValue(undefined),
    invalidateRecentPage1: jest.fn().mockResolvedValue(undefined),
    invalidateAllNearby: jest.fn().mockResolvedValue(undefined),
  };
  const audit = {
    actorFrom: jest.fn().mockResolvedValue({ userId: 7, name: 'Sam Lee', email: 'sam@cafe.test' }),
    record: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AccountDeletionService(prisma, billing as any, listingCache as any, audit as any);
  return { service, prisma, billing, listingCache, audit };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  const err = await promise.catch((e) => e);
  expect(err).toBeInstanceOf(ConflictException);
  expect((err as ConflictException).getResponse()).toMatchObject({ code });
}

describe('AccountDeletionService.deleteOwnAccount', () => {
  describe('a member who does not own the organisation', () => {
    it('anonymises and locks the user, and removes every membership and token', async () => {
      const { service, prisma } = setup();

      await expect(service.deleteOwnAccount(caller)).resolves.toEqual({
        message: 'Your account has been deleted.',
      });

      const data = prisma.user.update.mock.calls[0][0].data;
      expect(prisma.user.update.mock.calls[0][0].where).toEqual({ id: 7 });
      expect(data).toMatchObject({
        firstName: 'Deleted',
        lastName: 'user',
        phoneNumber: '',
        deviceToken: null,
        passwordResetToken: null,
        twoFactorSecret: null,
        twoFactorEnabled: false,
        isActive: false,
      });
      expect(data.email).toMatch(/^deleted-7-\d+@deleted\.saveful\.invalid$/);
      expect(data.passwordHash).not.toMatch(/^\$2[aby]\$/);

      for (const table of [
        'siteAccess', 'orgMemeberShip', 'userScope', 'consolidatedGroupMember',
        'deviceToken', 'userNotificationPreference',
      ]) {
        expect(prisma[table].deleteMany).toHaveBeenCalledWith({ where: { userId: 7 } });
      }
    });

    it('leaves the organisation, its sites, listings and billing alone', async () => {
      const { service, prisma, billing } = setup({ openListings: [11] });
      await service.deleteOwnAccount(caller);

      expect(prisma.site.updateMany).not.toHaveBeenCalled();
      expect(prisma.foodListing.updateMany).not.toHaveBeenCalled();
      expect(billing.cancelSubscription).not.toHaveBeenCalled();
    });

    it('records the deletion in the organisation audit log under the real name', async () => {
      const { service, audit } = setup();
      await service.deleteOwnAccount(caller);

      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Sam Lee' }),
        expect.objectContaining({ organisationId: 1, action: 'user.account_deleted' }),
      );
    });
  });

  describe('the account owner who is the only member', () => {
    const owner = () => [membership({ orgRole: 'SUPER_ADMIN' })];

    it('closes the organisation: sites off, open standard listings cancelled, caches cleared', async () => {
      const { service, prisma, listingCache } = setup({ memberships: owner(), openListings: [11, 12] });
      await service.deleteOwnAccount(caller);

      expect(prisma.foodListing.findMany.mock.calls[0][0].where).toEqual({
        organisationId: 1,
        consolidatedRole: 'STANDARD',
        status: { in: ['ACTIVE', 'PARTIAL'] },
      });
      expect(prisma.foodListing.updateMany).toHaveBeenCalledWith({
        where: { id: { in: [11, 12] } },
        data: { status: 'CANCELLED' },
      });
      expect(prisma.site.updateMany).toHaveBeenCalledWith({
        where: { organisationId: 1 },
        data: { isActive: false },
      });
      expect(listingCache.delListing).toHaveBeenCalledWith(11);
      expect(listingCache.delListing).toHaveBeenCalledWith(12);
      expect(listingCache.invalidateOrgPage1).toHaveBeenCalledWith(1);
      expect(listingCache.invalidateAllNearby).toHaveBeenCalled();
    });

    it('cancels a live subscription at period end, as the org owner', async () => {
      const { service, billing } = setup({
        memberships: owner(),
        subscription: { status: 'ACTIVE', cancelAtPeriodEnd: false },
      });
      await service.deleteOwnAccount(caller);

      expect(billing.cancelSubscription).toHaveBeenCalledWith(
        expect.objectContaining({ sub: 7, orgId: 1, orgRole: 'SUPER_ADMIN', orgType: 'BUSINESS_SINGLE' }),
      );
    });

    it.each([
      ['already set to cancel', { status: 'ACTIVE', cancelAtPeriodEnd: true }],
      ['already cancelled', { status: 'CANCELLED', cancelAtPeriodEnd: false }],
      ['expired', { status: 'EXPIRED', cancelAtPeriodEnd: false }],
      ['no subscription', null],
    ])('does not touch billing when %s', async (_label, subscription) => {
      const { service, billing } = setup({ memberships: owner(), subscription });
      await service.deleteOwnAccount(caller);
      expect(billing.cancelSubscription).not.toHaveBeenCalled();
    });

    it('does not touch billing for an organisation type that never pays', async () => {
      const { service, billing, prisma } = setup({
        memberships: [membership({ orgRole: 'SUPER_ADMIN' }, { organizationType: 'CHARITY' })],
        subscription: { status: 'ACTIVE', cancelAtPeriodEnd: false },
      });
      await service.deleteOwnAccount(caller);
      expect(billing.cancelSubscription).not.toHaveBeenCalled();
      expect(prisma.site.updateMany).toHaveBeenCalled();
    });

    it('changes nothing when Stripe refuses the cancellation', async () => {
      const { service, billing, prisma } = setup({
        memberships: owner(),
        subscription: { status: 'ACTIVE', cancelAtPeriodEnd: false },
      });
      billing.cancelSubscription.mockRejectedValue(new Error('stripe down'));

      await expect(service.deleteOwnAccount(caller)).rejects.toThrow('stripe down');
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('refusals (nothing is changed)', () => {
    async function refused(opts: Parameters<typeof setup>[0], code: string) {
      const { service, prisma, billing } = setup(opts);
      await expectCode(service.deleteOwnAccount(caller), code);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(billing.cancelSubscription).not.toHaveBeenCalled();
    }

    it('an owner whose organisation still has other active members', () =>
      refused(
        { memberships: [membership({ orgRole: 'SUPER_ADMIN' })], otherMembers: 2 },
        ACCOUNT_DELETION_ERROR.OWNER_HAS_MEMBERS,
      ));

    it('counts only other, active members', async () => {
      const { service, prisma } = setup({ memberships: [membership({ orgRole: 'SUPER_ADMIN' })] });
      await service.deleteOwnAccount(caller);
      expect(prisma.orgMemeberShip.count).toHaveBeenCalledWith({
        where: { organisationId: 1, userId: { not: 7 }, user: { isActive: true } },
      });
    });

    it('the owner of a provisioned Enterprise', () =>
      refused(
        { memberships: [membership({ orgRole: 'SUPER_ADMIN' }, { enterpriseProfile: { id: 3 } })] },
        ACCOUNT_DELETION_ERROR.ENTERPRISE_OWNER,
      ));

    it('a driver with a pickup in progress', () =>
      refused({ driverPickups: 1 }, ACCOUNT_DELETION_ERROR.WORK_IN_PROGRESS));

    it.each([
      ['an open claim', { openClaims: 1 }],
      ['an open shared collection', { openShared: 1 }],
      ['an open Savers order', { openOrders: 1 }],
    ])('a sole owner whose organisation has %s', (_label, extra) =>
      refused(
        { memberships: [membership({ orgRole: 'SUPER_ADMIN' })], ...extra },
        ACCOUNT_DELETION_ERROR.WORK_IN_PROGRESS,
      ));

    it('an account that is already deleted', async () => {
      const { service } = setup({ isActive: false });
      await expect(service.deleteOwnAccount(caller)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('a Saveful platform admin', async () => {
      const { service } = setup({ platformRole: 'PLATFORM_ADMIN' });
      await expect(service.deleteOwnAccount(caller)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
