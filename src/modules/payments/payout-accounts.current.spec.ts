import { PROVIDER_RECHECK_MS, PayoutAccountsService } from './payout-accounts.service';

/** B00 payout step: the stored account is re-read from the provider until it is ready. */
const NOW = new Date('2026-12-24T17:00:00Z');
const pending = {
  id: 1, organisationId: 7, providerAccountId: 'acct_1', chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: true,
  requirementsDue: ['external_account'], payoutsLostAt: null, updatedAt: new Date(NOW.getTime() - PROVIDER_RECHECK_MS),
};
const verified = { accountId: 'acct_1', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: [] };

function setup(account: object | null, getConnectedAccount: jest.Mock) {
  const prisma = {
    payoutAccount: {
      findUnique: jest.fn().mockResolvedValue(account),
      update: jest.fn(({ data }: { data: object }) => Promise.resolve({ ...account, ...data })),
    },
  };
  const hub = { payoutAccountReady: jest.fn() };
  const notifier = { verificationChanged: jest.fn() };
  const service = new PayoutAccountsService(
    prisma as never, { key: 'FAKE', getConnectedAccount } as never, notifier as never, { now: () => NOW } as never, hub as never,
  );
  return { service, hub };
}

describe('PayoutAccountsService.current', () => {
  it('picks up a finished verification without a webhook', async () => {
    const { service, hub } = setup(pending, jest.fn().mockResolvedValue(verified));
    expect(await service.current(7)).toMatchObject({ payoutsEnabled: true, requirementsDue: [] });
    expect(hub.payoutAccountReady).toHaveBeenCalledWith(7);
  });

  it('does not call the provider for a ready account, a missing account, or again within the recheck time', async () => {
    const read = jest.fn();
    await setup({ ...pending, ...verified }, read).service.current(7);
    await setup(null, read).service.current(7);
    await setup({ ...pending, updatedAt: NOW }, read).service.current(7);
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps the stored state when the provider cannot be reached', async () => {
    const { service } = setup(pending, jest.fn().mockRejectedValue(new Error('timeout')));
    expect(await service.current(7)).toMatchObject({ requirementsDue: ['external_account'] });
  });
});
