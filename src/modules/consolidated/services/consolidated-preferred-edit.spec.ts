import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConsolidatedPreferredService } from './consolidated-preferred.service';
import { PreferredOutbox } from './preferred-outbox';
import { FakeDb, mockAudit, mockNotifier } from './preferred-fakedb.helper-spec';

/** B3: choosing and changing preferred charities — BR1–BR3, BR10, BR11, BR12, X6, AC9. */
describe('Preferred charities: choosing and host edits', () => {
  const HOUR = 3_600_000;
  const at = (ms: number) => new Date(Date.now() + ms);
  const point = { lat: -37.84, lng: 144.94 };

  /** siteId → its org and whether it can collect from `point`. */
  function setup(reasons: Record<number, string | null> = {}) {
    const db = new FakeDb();
    db.groups.set(1, { name: 'Precinct', organisation: { name: 'Thankful' } });
    const client = db.client;
    const notifier = mockNotifier();
    const audit = mockAudit();
    const eligibility: any = {
      eligibleCharitySites: jest.fn(async (_p: unknown, opts: { siteIds: number[] }) =>
        opts.siteIds.map((siteId) => ({
          siteId,
          orgId: siteId === 11 ? 1 : Math.floor(siteId / 10), // site 11 is a second site of org 1
          name: `Charity ${siteId}`,
          suburb: null,
          distanceKm: 1,
          acceptsChilledFood: null,
          reason: siteId in reasons ? reasons[siteId] : null,
        }))),
    };
    const preferred = new ConsolidatedPreferredService(client, eligibility, audit, notifier);
    return { db, client, notifier, audit, preferred };
  }

  function waiting(db: FakeDb, patch: Record<string, unknown> = {}) {
    db.insert('consolidatedCollection', {
      id: 1, submissionsCloseAt: at(48 * HOUR), pickupStartAt: at(50 * HOUR), pickupEndAt: at(51 * HOUR),
      preferredCharitySiteIds: [10, 20], ...patch,
    });
    db.insert('consolidatedCharityInvitation', { id: 51, collectionId: 1, charityOrgId: 1, charitySiteId: 10, rank: 1 });
    db.insert('consolidatedCharityInvitation', { id: 52, collectionId: 1, charityOrgId: 2, charitySiteId: 20, rank: 2 });
  }

  async function edit(ctx: ReturnType<typeof setup>, e: Record<string, unknown>) {
    const outbox = new PreferredOutbox();
    const out = await ctx.preferred.applyEdit(ctx.client, 1, { detailsChanged: false, point, ...e } as any, outbox, {} as any);
    await outbox.flush();
    return out;
  }

  describe('validateSelection (BR1–BR3)', () => {
    const errorOf = async (p: Promise<unknown>) => ((await p.catch((e) => e)) as any).getResponse();

    it.each([
      [[], 'PC_CHARITIES_REQUIRED'],
      [[10, 20, 30, 40], 'PC_TOO_MANY_CHARITIES'],
      [[10, 10], 'PC_DUPLICATE_CHARITY_ORG'],
      [[10, 11], 'PC_DUPLICATE_CHARITY_ORG'], // two sites of one charity org
    ])('%j → %s', async (siteIds, code) => {
      const { preferred } = setup();
      expect(await errorOf(preferred.validateSelection(point, 'PREFERRED_FIRST' as any, siteIds))).toMatchObject({ error: code });
    });

    it('PC_CHARITY_NOT_ELIGIBLE names the sites', async () => {
      const { preferred } = setup({ 20: 'OUT_OF_RANGE', 30: 'INACTIVE' });
      const err: any = await preferred.validateSelection(point, 'PREFERRED_FIRST' as any, [10, 20, 30]).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse()).toMatchObject({ error: 'PC_CHARITY_NOT_ELIGIBLE', siteIds: [20, 30] });
    });

    it('nothing is checked for ANY_NEARBY; three charities are fine', async () => {
      const { preferred } = setup();
      expect(await preferred.validateSelection(point, 'ANY_NEARBY' as any, undefined)).toEqual([]);
      expect(await preferred.validateSelection(point, 'PREFERRED_FIRST' as any, [10, 20, 30])).toHaveLength(3);
    });

    it('remember for this group (BR12): true stores, false clears, ignored for any nearby', () => {
      const { preferred } = setup();
      expect(preferred.rememberUpdate('PREFERRED_FIRST' as any, [10, 20], true)).toEqual({ preferredCharitySiteIds: [10, 20] });
      expect(preferred.rememberUpdate('PREFERRED_FIRST' as any, [10], false)).toEqual({ preferredCharitySiteIds: [] });
      expect(preferred.rememberUpdate('ANY_NEARBY' as any, [10], true)).toBeNull();
      expect(preferred.rememberUpdate('PREFERRED_FIRST' as any, [10], undefined)).toBeNull();
    });
  });

  it('BR11: switching to any nearby closes every open invitation and tells them', async () => {
    const ctx = setup();
    waiting(ctx.db);
    await edit(ctx, { mode: 'ANY_NEARBY' });
    expect(ctx.db.collection(1)).toMatchObject({ collectorMode: 'ANY_NEARBY', preferredStatus: null, preferredCharitySiteIds: [] });
    expect([51, 52].map((id) => ctx.db.invitation(id).closedReason)).toEqual(['SWITCHED_TO_ANY', 'SWITCHED_TO_ANY']);
    expect(ctx.notifier.invitationCancelled).toHaveBeenCalledWith([51, 52], 'NOT_NEEDED');
  });

  it('BR10: a details change opens a new round for everyone who did not decline', async () => {
    const ctx = setup();
    waiting(ctx.db);
    ctx.db.invitation(52).status = 'DECLINED';
    await edit(ctx, { detailsChanged: true, whatChanged: 'pickup is now 2–3 pm' });

    const c = ctx.db.collection(1);
    expect(c).toMatchObject({ invitationRound: 2, preferredStatus: 'WAITING' });
    expect(ctx.db.invitation(51)).toMatchObject({ status: 'CLOSED', closedReason: 'REISSUED' });
    const round2 = ctx.db.tables.consolidatedCharityInvitation.filter((i) => i.round === 2);
    expect(round2.map((i) => [i.charitySiteId, i.status])).toEqual([[10, 'PENDING']]);
    expect(ctx.notifier.pickupInvitation).toHaveBeenCalledWith([round2[0].id], 'CHANGED', 'pickup is now 2–3 pm');
  });

  it('BR10 resets an accepted invitation too (§13)', async () => {
    const ctx = setup();
    waiting(ctx.db, { preferredStatus: 'ACCEPTED', acceptedInvitationId: 51 });
    ctx.db.invitation(51).status = 'ACCEPTED';
    Object.assign(ctx.db.invitation(52), { status: 'CLOSED', closedReason: 'ANOTHER_ACCEPTED' });
    await edit(ctx, { detailsChanged: true });
    expect(ctx.db.collection(1)).toMatchObject({ preferredStatus: 'WAITING', acceptedInvitationId: null, invitationRound: 2 });
    expect(ctx.db.tables.consolidatedCharityInvitation.filter((i) => i.round === 2 && i.status === 'PENDING')).toHaveLength(2);
    // QA AC9/BR10: both old rows are REISSUED, so each points at its replacement.
    expect(ctx.db.invitation(51)).toMatchObject({ status: 'CLOSED', closedReason: 'REISSUED' });
    expect(ctx.db.invitation(52)).toMatchObject({ status: 'CLOSED', closedReason: 'REISSUED' });
  });

  it('AC9: a new point outside a charity’s distance removes it, tells the host, resends the rest', async () => {
    const ctx = setup({ 10: 'OUT_OF_RANGE' });
    waiting(ctx.db);
    const out = await edit(ctx, { detailsChanged: true, point: { lat: -37.9, lng: 145 } });
    expect(out.removedCharities.map((r) => r.siteId)).toEqual([10]);
    expect(ctx.notifier.charitiesRemoved).toHaveBeenCalledWith(1, ['Charity 10']);
    expect(ctx.notifier.invitationCancelled).toHaveBeenCalledWith([51], 'NOT_NEEDED');
    expect(ctx.db.collection(1).preferredCharitySiteIds).toEqual([20]);
    expect(ctx.db.tables.consolidatedCharityInvitation.filter((i) => i.round === 2).map((i) => i.charitySiteId)).toEqual([20]);
    expect(ctx.db.invitation(51)).toMatchObject({ status: 'CLOSED', closedReason: 'INELIGIBLE' });
    expect(ctx.db.invitation(52)).toMatchObject({ status: 'CLOSED', closedReason: 'REISSUED' });
  });

  it('BR10 with nobody left → NONE_ELIGIBLE', async () => {
    const ctx = setup({ 10: 'OUT_OF_RANGE', 20: 'OUT_OF_RANGE' });
    waiting(ctx.db);
    await edit(ctx, { detailsChanged: true });
    expect(ctx.db.collection(1)).toMatchObject({ preferredStatus: 'OPENED_TO_ALL', openedToAllReason: 'NONE_ELIGIBLE' });
  });

  it('adding a charity while waiting asks it now', async () => {
    const ctx = setup();
    waiting(ctx.db);
    await edit(ctx, { siteIds: [10, 20, 30] });
    const added = ctx.db.tables.consolidatedCharityInvitation.find((i) => i.charitySiteId === 30)!;
    expect(added).toMatchObject({ status: 'PENDING', rank: 3, round: 1 });
    expect(ctx.notifier.pickupInvitation).toHaveBeenCalledWith([added.id], 'NEW');
  });

  it('removing the accepted charity goes back to WAITING and asks the others again (§6.4)', async () => {
    const ctx = setup();
    waiting(ctx.db, { preferredStatus: 'ACCEPTED', acceptedInvitationId: 51 });
    ctx.db.invitation(51).status = 'ACCEPTED';
    Object.assign(ctx.db.invitation(52), { status: 'CLOSED', closedReason: 'ANOTHER_ACCEPTED' });
    await edit(ctx, { siteIds: [20] });
    expect(ctx.db.collection(1)).toMatchObject({ preferredStatus: 'WAITING', acceptedInvitationId: null });
    expect(ctx.db.invitation(51)).toMatchObject({ status: 'CLOSED', closedReason: 'REMOVED' });
    expect(ctx.db.invitation(52).status).toBe('PENDING');
    expect(ctx.notifier.invitationCancelled).toHaveBeenCalledWith([51], 'NOT_NEEDED');
  });

  it('removing the last open charity falls back (ALL_DECLINED)', async () => {
    const ctx = setup();
    waiting(ctx.db);
    ctx.db.invitation(52).status = 'DECLINED';
    await edit(ctx, { siteIds: [20] });
    expect(ctx.db.collection(1)).toMatchObject({ preferredStatus: 'OPENED_TO_ALL', openedToAllReason: 'ALL_DECLINED' });
  });

  it('any nearby → preferred: a first round of invitations', async () => {
    const ctx = setup();
    ctx.db.insert('consolidatedCollection', {
      id: 1, collectorMode: 'ANY_NEARBY', preferredStatus: null, submissionsCloseAt: at(48 * HOUR),
      pickupStartAt: at(50 * HOUR), pickupEndAt: at(51 * HOUR),
    });
    await edit(ctx, { mode: 'PREFERRED_FIRST', siteIds: [10, 20] });
    expect(ctx.db.collection(1)).toMatchObject({ collectorMode: 'PREFERRED_FIRST', preferredStatus: 'WAITING', invitationRound: 1 });
    expect(ctx.db.tables.consolidatedCharityInvitation.map((i) => [i.charitySiteId, i.rank])).toEqual([[10, 1], [20, 2]]);
  });

  it.each([
    ['after publish (X6)', { masterListingId: 900, status: 'PUBLISHED', preferredStatus: 'OPENED_TO_ALL' }, { siteIds: [10] }],
    ['once opened to all', { preferredStatus: 'OPENED_TO_ALL' }, { siteIds: [10] }],
    ['any nearby, list-by passed', { collectorMode: 'ANY_NEARBY', preferredStatus: null, submissionsCloseAt: at(-HOUR) }, { mode: 'PREFERRED_FIRST', siteIds: [10] }],
  ])('409 PC_LOCKED %s', async (_name, patch, change) => {
    const ctx = setup();
    waiting(ctx.db, patch);
    const err: any = await edit(ctx, change).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'PC_LOCKED' });
  });

  it('X6: after publish, a details change follows the existing flow and leaves invitations alone', async () => {
    const ctx = setup();
    waiting(ctx.db, { masterListingId: 900, status: 'PUBLISHED', preferredStatus: 'ACCEPTED', acceptedInvitationId: 51 });
    ctx.db.invitation(51).status = 'ACCEPTED';
    await edit(ctx, { detailsChanged: true });
    expect(ctx.db.collection(1).invitationRound).toBe(1);
    expect(ctx.notifier.pickupInvitation).not.toHaveBeenCalled();
  });
});
