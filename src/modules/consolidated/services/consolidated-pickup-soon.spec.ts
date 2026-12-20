import { ConsolidatedNotifierService } from './consolidated-notifier.service';

/** "Pickup starting soon": the charity and the collection point staff both get the window. */
describe('ConsolidatedNotifierService.pickupSoon', () => {
  function setup(charityName: string | null) {
    const prisma: any = {
      consolidatedCollection: {
        findUnique: jest.fn().mockResolvedValue({
          id: 59,
          groupId: 44,
          pointName: 'Back of the building',
          // 4:30–5:30 pm in Melbourne (UTC+11 in December).
          pickupStartAt: new Date('2026-12-19T05:30:00Z'),
          pickupEndAt: new Date('2026-12-19T06:30:00Z'),
          timezone: 'Australia/Melbourne',
          group: { id: 44, name: 'Test group 19/12' },
        }),
      },
      foodClaim: {
        findUnique: jest.fn(({ select }: any) =>
          Promise.resolve(
            select.claimantOrg
              ? { claimantOrg: charityName == null ? null : { name: charityName } }
              : { claimantOrgId: 58, claimantSiteId: 93 },
          ),
        ),
      },
      orgMemeberShip: { findMany: jest.fn().mockResolvedValue([{ userId: 500 }]) },
      siteAccess: { findMany: jest.fn().mockResolvedValue([{ userId: 501 }]) },
      consolidatedGroupMember: { findMany: jest.fn().mockResolvedValue([{ userId: 89 }]) },
    };
    const notifications = { send: jest.fn().mockResolvedValue(undefined) };
    const service = new ConsolidatedNotifierService(prisma, notifications as any, {} as any);
    const sent = () => notifications.send.mock.calls.map(([payload]) => payload);
    return { service, sent };
  }

  it('tells collection point staff which charity is coming and when', async () => {
    const { service, sent } = setup('Thankful Foundation');
    await service.pickupSoon(59, 207);

    const staff = sent().find((p) => p.targetUserIds.includes('89'));
    expect(staff).toMatchObject({
      title: 'Pickup starting soon',
      body: 'Thankful Foundation collects from Back of the building, 4:30–5:30 pm.',
    });
  });

  it('still gives the charity the point and window', async () => {
    const { service, sent } = setup('Thankful Foundation');
    await service.pickupSoon(59, 207);

    const charity = sent().find((p) => p.targetUserIds.includes('500'));
    expect(charity).toMatchObject({ body: 'Pickup at Back of the building, 4:30–5:30 pm.', priority: 'high' });
  });

  it('falls back to "The charity" without a name', async () => {
    const { service, sent } = setup(null);
    await service.pickupSoon(59, 207);

    expect(sent().find((p) => p.targetUserIds.includes('89'))?.body).toBe(
      'The charity collects from Back of the building, 4:30–5:30 pm.',
    );
  });
});
