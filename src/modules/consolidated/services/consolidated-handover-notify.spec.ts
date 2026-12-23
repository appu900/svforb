import { ConsolidatedNotifierService } from './consolidated-notifier.service';

/** "Food handed over" goes to the host site's people, not every site in the group. */
describe('ConsolidatedNotifierService.handoverConfirmed', () => {
  // Group 44: host site 87 (Thankful). Members 89 (host), 286 and 287 (other sites).
  function setup(hostStaff: number[], members = [89, 286, 287]) {
    const prisma: any = {
      consolidatedCollection: {
        findUnique: jest.fn().mockResolvedValue({
          id: 60,
          groupId: 44,
          pointName: 'Back of the building',
          group: { id: 44, name: 'Test group 19/12' },
        }),
      },
      consolidatedGroup: { findUnique: jest.fn().mockResolvedValue({ hostSiteId: 87 }) },
      siteAccess: { findMany: jest.fn().mockResolvedValue(hostStaff.map((userId) => ({ userId }))) },
      consolidatedGroupMember: { findMany: jest.fn().mockResolvedValue(members.map((userId) => ({ userId }))) },
    };
    const notifications = { send: jest.fn().mockResolvedValue(undefined) };
    const service = new ConsolidatedNotifierService(prisma, notifications as any, {} as any);
    const targets = () => notifications.send.mock.calls.flatMap(([payload]) => payload.targetUserIds);
    return { service, prisma, targets, notifications };
  }

  it('only notifies group members who work at the host site', async () => {
    const { service, prisma, targets, notifications } = setup([89, 400]);
    await service.handoverConfirmed(60, 'S4B.com Princes pier');

    expect(prisma.siteAccess.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ siteId: { in: [87] } }) }),
    );
    expect(targets()).toEqual(['89']);
    expect(notifications.send.mock.calls[0][0]).toMatchObject({
      title: 'Food handed over',
      body: 'S4B.com Princes pier confirmed handover for Back of the building.',
    });
  });

  it("falls back to the host site's staff when no member works there", async () => {
    const { service, targets } = setup([400, 401], [286, 287]);
    await service.handoverConfirmed(60, 'S4B.com.au');

    expect(targets().sort()).toEqual(['400', '401']);
  });
});
