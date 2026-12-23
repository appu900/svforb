import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ConsolidatedCharityInvitationService, buildInvitationView,
} from './consolidated-charity-invitation.service';
import { ConsolidatedExclusiveService } from './consolidated-exclusive.service';
import { ConsolidatedPreferredService } from './consolidated-preferred.service';
import { FakeDb, mockAudit, mockNotifier } from './preferred-fakedb.helper-spec';

/** B4: charity replies — BR5, BR6, BR8, BR9, AC5, AC7, SPEC §8 and §9.5. */
describe('Preferred charities: charity replies', () => {
  const HOUR = 3_600_000;
  const future = () => new Date(Date.now() + 48 * HOUR);
  const past = () => new Date(Date.now() - HOUR);

  /** Charity org N's admin is user N; charity org N has site N*10. */
  function setup(opts: { listBy?: Date; published?: boolean } = {}) {
    const db = new FakeDb();
    db.groups.set(1, { name: 'Precinct', hostSiteId: 100, organisation: { name: 'Thankful' } });
    for (const org of [1, 2, 3]) {
      db.orgs.set(org, { name: `Charity ${org}` });
      db.sites.set(org * 10, { contactMobile: `+6140000000${org}` });
    }
    db.insert('consolidatedCollection', {
      id: 1, submissionsCloseAt: opts.listBy ?? future(),
      pickupStartAt: new Date(Date.now() + 50 * HOUR), pickupEndAt: new Date(Date.now() + 51 * HOUR),
      status: opts.published ? 'PUBLISHED' : 'OPEN', masterListingId: opts.published ? 900 : null,
    });
    if (opts.published) db.insert('foodListing', { id: 900, pickupAddress: 'x', totalQtyKg: 10, bestBefore: future(), listingType: 'HUMAN' });
    for (const org of [1, 2, 3]) {
      db.insert('consolidatedCharityInvitation', {
        id: 50 + org, collectionId: 1, round: 1, charityOrgId: org, charitySiteId: org * 10, rank: org,
      });
    }

    const client = db.client;
    client.orgMemeberShip = {
      findMany: jest.fn(async ({ where }: any) =>
        [1, 2, 3].includes(where.userId) ? [{ organisationId: where.userId, orgRole: 'ORG_ADMIN' }] : []),
    };
    client.siteAccess = { findMany: jest.fn(async () => []) };

    const notifier = mockNotifier();
    const audit = mockAudit();
    const eligibility: any = { eligibleCharitySites: jest.fn(async () => []) };
    const preferred = new ConsolidatedPreferredService(client, eligibility, audit, notifier);
    const listingQueue: any = { enqueueNewListing: jest.fn(async () => undefined) };
    const cache: any = {
      invalidateAllNearby: jest.fn(async () => undefined), invalidateRecentPage1: jest.fn(async () => undefined),
      invalidateOrgPage1: jest.fn(async () => undefined), delListing: jest.fn(async () => undefined),
    };
    const exclusive = new ConsolidatedExclusiveService(client, audit, notifier, listingQueue, cache);
    const service = new ConsolidatedCharityInvitationService(client, audit, notifier, preferred, exclusive);
    return { db, client, service, notifier, audit, listingQueue };
  }

  const charity = (n: number) => ({ sub: n, orgId: n } as any);

  async function closedReason(p: Promise<unknown>) {
    const err: any = await p.catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    return err.getResponse();
  }

  describe('accept (BR5)', () => {
    it('the first to accept wins; the others close and are told (BR6)', async () => {
      const { db, service, notifier, audit } = setup();
      const view = await service.accept(charity(1), 51);

      expect(db.invitation(51).status).toBe('ACCEPTED');
      expect(db.collection(1)).toMatchObject({ preferredStatus: 'ACCEPTED', acceptedInvitationId: 51 });
      expect([52, 53].map((id) => [db.invitation(id).status, db.invitation(id).closedReason]))
        .toEqual([['CLOSED', 'ANOTHER_ACCEPTED'], ['CLOSED', 'ANOTHER_ACCEPTED']]);
      expect(notifier.charityAccepted).toHaveBeenCalledWith(51);
      expect(notifier.invitationClosed).toHaveBeenCalledWith([52, 53], 'ANOTHER_ACCEPTED');
      expect(audit.log.mock.calls.map((c: any[]) => c[2].action)).toContain('invitation.accepted');
      expect(view).toMatchObject({ status: 'ACCEPTED', stage: 'ACCEPTED', canAccept: false, canWithdraw: true });
    });

    it('AC5: the second charity gets 409 ANOTHER_ACCEPTED', async () => {
      const { service } = setup();
      await service.accept(charity(1), 51);
      expect(await closedReason(service.accept(charity(2), 52)))
        .toMatchObject({ error: 'PC_INVITATION_CLOSED', reason: 'ANOTHER_ACCEPTED' });
    });

    it('the unique acceptedInvitationId is the backstop: P2002 → 409 ANOTHER_ACCEPTED', async () => {
      const { db, service } = setup();
      db.failNextCollectionUpdate = new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x' });
      expect(await closedReason(service.accept(charity(1), 51))).toMatchObject({ reason: 'ANOTHER_ACCEPTED' });
    });

    it('after the fallback: 409 OPENED_TO_ALL with the listing when published', async () => {
      const { db, service } = setup({ published: true });
      Object.assign(db.collection(1), { preferredStatus: 'OPENED_TO_ALL' });
      Object.assign(db.invitation(51), { status: 'CLOSED', closedReason: 'OPENED_TO_ALL' });
      expect(await closedReason(service.accept(charity(1), 51)))
        .toEqual(expect.objectContaining({ reason: 'OPENED_TO_ALL', listingId: 900 }));
    });

    it('X3: an organisation that declined never gets the listingId in the 409', async () => {
      const { db, service } = setup({ published: true });
      Object.assign(db.collection(1), { preferredStatus: 'OPENED_TO_ALL' });
      Object.assign(db.invitation(51), { status: 'DECLINED' });
      const body: any = await closedReason(service.accept(charity(1), 51));
      expect(body.reason).toBe('OPENED_TO_ALL');
      expect(body.listingId).toBeUndefined();
    });

    it('past the list-by time (sweep not yet run): falls back, then 409 OPENED_TO_ALL', async () => {
      const { db, service, notifier } = setup({ listBy: past() });
      expect(await closedReason(service.accept(charity(1), 51))).toMatchObject({ reason: 'OPENED_TO_ALL' });
      expect(db.collection(1)).toMatchObject({ preferredStatus: 'OPENED_TO_ALL', openedToAllReason: 'LIST_BY_TIME' });
      expect(notifier.openedToAll).toHaveBeenCalledWith(1);
    });

    it('an old round after a BR10 change: 409 REISSUED', async () => {
      const { db, service } = setup();
      db.collection(1).invitationRound = 2;
      expect(await closedReason(service.accept(charity(1), 51))).toMatchObject({ reason: 'REISSUED' });
    });

    it('403 PC_NOT_YOUR_INVITATION for another charity; 404 when missing', async () => {
      const { service } = setup();
      const err: any = await service.accept(charity(2), 51).catch((e) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect(err.getResponse()).toMatchObject({ error: 'PC_NOT_YOUR_INVITATION' });
      await expect(service.detail(charity(1), 999)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('decline (BR8, AC7)', () => {
    it('not the last: the host hears, nothing falls back', async () => {
      const { db, service, notifier } = setup();
      const view = await service.decline(charity(1), 51);
      expect(view).toMatchObject({ status: 'DECLINED', canAccept: false, canDecline: false });
      expect(db.collection(1).preferredStatus).toBe('WAITING');
      expect(notifier.charityDeclined).toHaveBeenCalledWith(51);
      expect(notifier.openedToAll).not.toHaveBeenCalled();
    });

    it('the last decline opens it to everyone straight away (AC7)', async () => {
      const { db, service, notifier } = setup();
      await service.decline(charity(1), 51);
      await service.decline(charity(2), 52);
      await service.decline(charity(3), 53);
      expect(db.collection(1)).toMatchObject({ preferredStatus: 'OPENED_TO_ALL', openedToAllReason: 'ALL_DECLINED' });
      expect(notifier.openedToAll).toHaveBeenCalledTimes(1);
      expect(notifier.charityDeclined).toHaveBeenCalledTimes(2); // not for the last one
    });

    it('a repeat tap is harmless', async () => {
      const { service, notifier } = setup();
      await service.decline(charity(1), 51);
      await service.decline(charity(1), 51);
      expect(notifier.charityDeclined).toHaveBeenCalledTimes(1);
    });

    it('after another accepted: 409 ANOTHER_ACCEPTED', async () => {
      const { service } = setup();
      await service.accept(charity(1), 51);
      expect(await closedReason(service.decline(charity(2), 52))).toMatchObject({ reason: 'ANOTHER_ACCEPTED' });
    });
  });

  describe('withdraw (BR9)', () => {
    it('before the list-by time: re-invites everyone who did not decline', async () => {
      const { db, service, notifier } = setup();
      await service.decline(charity(3), 53);
      await service.accept(charity(1), 51);
      const view = await service.withdraw(charity(1), 51);

      expect(view).toMatchObject({ status: 'WITHDRAWN', canWithdraw: false });
      expect(db.collection(1)).toMatchObject({ preferredStatus: 'WAITING', acceptedInvitationId: null });
      expect(db.invitation(52)).toMatchObject({ status: 'PENDING', closedReason: null, respondedAt: null });
      expect(db.invitation(53).status).toBe('DECLINED');
      expect(notifier.pickupInvitation).toHaveBeenCalledWith([52], 'NEW');
      expect(notifier.charityWithdrawn).toHaveBeenCalledWith(51, true);
    });

    it('nobody left to ask: opens to all (CHARITY_WITHDREW), host told by the withdrawal push only', async () => {
      const { db, service, notifier } = setup();
      await service.decline(charity(2), 52);
      await service.decline(charity(3), 53);
      await service.accept(charity(1), 51);
      await service.withdraw(charity(1), 51);
      expect(db.collection(1)).toMatchObject({ preferredStatus: 'OPENED_TO_ALL', openedToAllReason: 'CHARITY_WITHDREW' });
      expect(notifier.charityWithdrawn).toHaveBeenCalledWith(51, false);
      expect(notifier.openedToAll).not.toHaveBeenCalled();
    });

    it('after the list-by time: falls back straight away, even with charities to re-invite', async () => {
      const { db, service } = setup();
      await service.accept(charity(1), 51);
      db.collection(1).submissionsCloseAt = past();
      await service.withdraw(charity(1), 51);
      expect(db.collection(1).preferredStatus).toBe('OPENED_TO_ALL');
      expect(db.invitation(52).status).toBe('CLOSED');
    });

    it('after an exclusive publish: releases the listing (X2) and alerts nearby charities', async () => {
      const { db, service, notifier, listingQueue } = setup({ published: true });
      Object.assign(db.collection(1), { preferredStatus: 'ACCEPTED', acceptedInvitationId: 51 });
      Object.assign(db.invitation(51), { status: 'ACCEPTED' });
      Object.assign(db.tables.foodListing[0], { exclusiveToOrgId: 1, exclusiveToSiteId: 10 });

      await service.withdraw(charity(1), 51);
      expect(db.collection(1)).toMatchObject({ preferredStatus: 'OPENED_TO_ALL', openedToAllReason: 'CHARITY_WITHDREW' });
      expect(db.collection(1).exclusiveReleasedAt).toBeInstanceOf(Date);
      expect(db.tables.foodListing[0]).toMatchObject({ releasedReason: 'CHARITY_DECLINED' });
      expect(listingQueue.enqueueNewListing).toHaveBeenCalledTimes(1);
      expect(notifier.releasedAfterWithdrawal).toHaveBeenCalledWith(1, 51);
    });

    it('409 PC_LOCKED once claimed, or when it was never accepted', async () => {
      const { db, service } = setup({ published: true });
      expect(await closedReason(service.withdraw(charity(1), 51))).toMatchObject({ error: 'PC_LOCKED' });
      Object.assign(db.collection(1), { preferredStatus: 'ACCEPTED', acceptedInvitationId: 51, status: 'CLAIMED' });
      Object.assign(db.invitation(51), { status: 'ACCEPTED' });
      expect(await closedReason(service.withdraw(charity(1), 51))).toMatchObject({ error: 'PC_LOCKED' });
    });
  });

  describe('list and detail (§9.5)', () => {
    it('open by default, with pendingCount; all includes closed ones', async () => {
      const { db, service } = setup();
      db.insert('consolidatedCollection', { id: 2, status: 'CANCELLED', submissionsCloseAt: future(), pickupStartAt: future(), pickupEndAt: future() });
      db.insert('consolidatedCharityInvitation', { id: 60, collectionId: 2, charityOrgId: 1, charitySiteId: 10, rank: 1, status: 'CLOSED', closedReason: 'CANCELLED' });

      const open = await service.list(charity(1));
      expect(open.items.map((i) => i.id)).toEqual([51]);
      expect(open.pendingCount).toBe(1);
      const all = await service.list(charity(1), 'all');
      expect(all.items.map((i) => i.id).sort()).toEqual([51, 60]);
      expect((await service.list({ sub: 77 } as any)).items).toEqual([]);
    });

    it('detail: host name and a site count, never outlet names', async () => {
      const { service } = setup();
      const view = await service.detail(charity(1), 51);
      expect(view).toMatchObject({
        hostName: 'Thankful', siteCount: 4, otherCharitiesAsked: 2, stage: 'WAITING',
        point: { name: 'Dock A' }, listingId: null, claimId: null, replacedByInvitationId: null,
        canAccept: true, canDecline: true, canWithdraw: false,
      });
      expect(JSON.stringify(view)).not.toMatch(/Precinct/);
    });
  });

  describe('buildInvitationView (pure)', () => {
    const collection = (patch: Record<string, unknown> = {}) => ({
      id: 1, status: 'PUBLISHED', collectorMode: 'PREFERRED_FIRST', preferredStatus: 'OPENED_TO_ALL',
      masterListingId: 900, exclusiveReleasedAt: null, invitationRound: 2, acceptedInvitationId: null,
      pickupStartAt: new Date(), pickupEndAt: new Date(), timezone: 'Australia/Melbourne',
      pointName: 'Dock A', pointAddress: 'x', participatingSiteIds: [1], reopenedUntil: null,
      submissionsCloseAt: future(), group: { organisation: { name: 'Thankful' } }, ...patch,
    });
    const inv = (patch: Record<string, unknown> = {}, c = collection()) => ({
      id: 51, collectionId: 1, round: 2, charityOrgId: 1, charitySiteId: 10, rank: 1, status: 'CLOSED',
      closedReason: 'OPENED_TO_ALL', collection: c, ...patch,
    }) as any;

    it('opened to all and published: the listing, unless they declined (X3)', () => {
      expect(buildInvitationView(inv(), [], [], new Date()).listingId).toBe(900);
      const declined = [{ id: 40, collectionId: 1, round: 1, charityOrgId: 1, status: 'DECLINED', closedReason: null }] as any;
      expect(buildInvitationView(inv(), declined, [], new Date()).listingId).toBeNull();
    });

    it('exclusive: only the accepted charity gets the listing', () => {
      const c = collection({ preferredStatus: 'ACCEPTED', acceptedInvitationId: 51 });
      expect(buildInvitationView(inv({ status: 'ACCEPTED', closedReason: null }, c), [], [], new Date()))
        .toMatchObject({ stage: 'EXCLUSIVE', listingId: 900, canWithdraw: true });
      expect(buildInvitationView(inv({ id: 52, status: 'CLOSED', closedReason: 'ANOTHER_ACCEPTED' }, c), [], [], new Date()).listingId)
        .toBeNull();
    });

    it('a reissued invitation points at its replacement; a claim hides withdraw', () => {
      const c = collection({ preferredStatus: 'ACCEPTED', acceptedInvitationId: 51 });
      const siblings = [{ id: 70, collectionId: 1, round: 3, charityOrgId: 1, status: 'PENDING', closedReason: null }] as any;
      expect(buildInvitationView(inv({ round: 1, closedReason: 'REISSUED' }, c), siblings, [], new Date()).replacedByInvitationId)
        .toBe(70);
      const claimed = buildInvitationView(inv({ status: 'ACCEPTED', closedReason: null }, c), [], [{ id: 5, listingId: 900, claimantOrgId: 1 }], new Date());
      expect(claimed).toMatchObject({ claimId: 5, canWithdraw: false });
    });

    it('passes on whether the charity has collected, so a collected invitation stops saying "Claimed"', () => {
      const c = collection({ preferredStatus: 'ACCEPTED', acceptedInvitationId: 51 });
      const accepted = inv({ status: 'ACCEPTED', closedReason: null }, c);
      expect(buildInvitationView(accepted, [], [{ id: 5, listingId: 900, claimantOrgId: 1, status: 'COLLECTED' as any }], new Date()))
        .toMatchObject({ claimId: 5, claimStatus: 'COLLECTED' });
      expect(buildInvitationView(accepted, [], [{ id: 5, listingId: 900, claimantOrgId: 1, status: 'CONFIRMED' as any }], new Date()).claimStatus)
        .toBe('CONFIRMED');
      expect(buildInvitationView(accepted, [], [], new Date()).claimStatus).toBeNull();
    });
  });
});
