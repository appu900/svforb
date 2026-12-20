import { ConflictException } from '@nestjs/common';
import { ConsolidatedContributionService } from './consolidated-contribution.service';

/**
 * A site taps "Confirm food collected / dropped off" after collection point staff
 * already recorded its food as received (they collected it themselves). Seen on
 * collection 60, 19 Dec: that used to fail with "This contribution is received."
 */
describe('ConsolidatedContributionService.handover', () => {
  const caller = { sub: 286, orgId: 52 } as any;

  function setup(row: { status: string; receiptStatus: string }) {
    const prisma: any = {
      consolidatedContribution: {
        findUnique: jest.fn().mockResolvedValue({
          id: 90,
          siteId: 210,
          ...row,
          collection: {
            id: 60, groupId: 43, organisationId: 52, method: 'INTERNAL_COLLECTION',
            handoverStartAt: new Date(Date.now() - 60_000),
          },
          site: { name: 'S4B.com Princes pier', organisationName: 'Thankful' },
        }),
        update: jest.fn(),
      },
      $transaction: jest.fn((fn: (tx: any) => unknown) => fn(prisma)),
    };
    const access = {
      canManageFlag: jest.fn().mockResolvedValue(false),
      assertSiteUser: jest.fn().mockResolvedValue(undefined),
      assertManager: jest.fn(),
    };
    const audit = { actorFrom: jest.fn().mockResolvedValue({}), log: jest.fn() };
    const notifier = { handoverConfirmed: jest.fn().mockResolvedValue(undefined) };
    const service = new ConsolidatedContributionService(
      prisma, access as any, audit as any, notifier as any, {} as any, {} as any,
    );
    return { service, prisma, notifier };
  }

  it.each(['RECEIVED', 'COMPLETED'])(
    'succeeds without changing anything once staff recorded it received (%s)',
    async (status) => {
      const { service, prisma, notifier } = setup({ status, receiptStatus: 'RECEIVED' });

      await expect(service.handover(caller, 90)).resolves.toEqual({
        handedOver: true, method: 'INTERNAL_COLLECTION', alreadyDone: true, alreadyReceived: true,
      });
      expect(prisma.consolidatedContribution.update).not.toHaveBeenCalled();
      expect(notifier.handoverConfirmed).not.toHaveBeenCalled();
    },
  );

  it('still refuses when staff said the food did not arrive', async () => {
    const { service } = setup({ status: 'NOT_RECEIVED', receiptStatus: 'NOT_RECEIVED' });
    await expect(service.handover(caller, 90)).rejects.toBeInstanceOf(ConflictException);
  });

  it('still refuses a completed collection whose food was never received', async () => {
    const { service } = setup({ status: 'COMPLETED', receiptStatus: 'PENDING' });
    await expect(service.handover(caller, 90)).rejects.toBeInstanceOf(ConflictException);
  });

  it('records a normal handover', async () => {
    const { service, prisma, notifier } = setup({ status: 'SUBMITTED', receiptStatus: 'PENDING' });
    await expect(service.handover(caller, 90)).resolves.toMatchObject({ alreadyDone: false });
    expect(prisma.consolidatedContribution.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'HANDED_OVER', handoverByUserId: 286 }) }),
    );
    expect(notifier.handoverConfirmed).toHaveBeenCalledWith(60, 'S4B.com Princes pier');
  });
});
