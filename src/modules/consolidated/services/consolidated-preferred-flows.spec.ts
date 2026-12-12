import { ConflictException } from '@nestjs/common';
import { ConsolidatedCollectionService } from './consolidated-collection.service';
import { ConsolidatedExclusiveService } from './consolidated-exclusive.service';
import { isOverdue, overdueWhere } from './consolidated-overdue';
import { ConsolidatedPreferredService } from './consolidated-preferred.service';
import { ConsolidatedPublishService } from './consolidated-publish.service';
import { charitySummaryOf, offerOf } from './consolidated-view.service';
import { PreferredOutbox } from './preferred-outbox';
import { FakeDb, mockAudit, mockNotifier } from './preferred-fakedb.helper-spec';

/**
 * B5–B7: fallback, sweeps, offer-now, exclusive publish and release, the X2
 * reminders and the view pieces (SPEC §6, §9.3, §9.4, §9.7, §10).
 */
describe('Preferred charities: fallback, exclusive publish and sweeps', () => {
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const at = (ms: number) => new Date(Date.now() + ms);

  function setup() {
    const db = new FakeDb();
    db.groups.set(1, { name: 'Precinct', hostSiteId: 100, organisationId: 1, organisation: { name: 'Thankful' } });
    const client = db.client;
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
    return { db, client, notifier, audit, eligibility, preferred, exclusive, listingQueue, cache };
  }

  function waiting(db: FakeDb, patch: Record<string, unknown> = {}) {
    db.insert('consolidatedCollection', {
      id: 1, submissionsCloseAt: at(48 * HOUR), pickupStartAt: at(50 * HOUR), pickupEndAt: at(51 * HOUR), ...patch,
    });
    db.insert('consolidatedCharityInvitation', { id: 51, collectionId: 1, charityOrgId: 1, charitySiteId: 10, rank: 1 });
    db.insert('consolidatedCharityInvitation', { id: 52, collectionId: 1, charityOrgId: 2, charitySiteId: 20, rank: 2 });
  }

  /** Published exclusive to charity 1 (X1). */
  function exclusiveCollection(db: FakeDb, pickupStartAt: Date) {
    waiting(db, {
      status: 'PUBLISHED', preferredStatus: 'ACCEPTED', acceptedInvitationId: 51, masterListingId: 900,
      pickupStartAt, pickupEndAt: new Date(pickupStartAt.getTime() + HOUR),
    });
    Object.assign(db.invitation(51), { status: 'ACCEPTED' });
    Object.assign(db.invitation(52), { status: 'CLOSED', closedReason: 'ANOTHER_ACCEPTED' });
    db.insert('foodListing', {
      id: 900, exclusiveToOrgId: 1, exclusiveToSiteId: 10, pickupAddress: 'x', totalQtyKg: 12,
      bestBefore: at(72 * HOUR), listingType: 'HUMAN',
    });
  }

  describe('openToAll (BR7, BR8)', () => {
    it('closes open invitations; the host hears about LIST_BY_TIME; a repeat does nothing', async () => {
      const { db, client, preferred, notifier } = setup();
      waiting(db);
      const outbox = new PreferredOutbox();
      expect(await preferred.openToAll(client, 1, 'LIST_BY_TIME', outbox)).toBe(true);
      expect(await preferred.openToAll(client, 1, 'LIST_BY_TIME', outbox)).toBe(false);
      await outbox.flush();
      expect(db.collection(1)).toMatchObject({ preferredStatus: 'OPENED_TO_ALL', openedToAllReason: 'LIST_BY_TIME' });
      expect([db.invitation(51).closedReason, db.invitation(52).closedReason]).toEqual(['OPENED_TO_ALL', 'OPENED_TO_ALL']);
      expect(notifier.openedToAll).toHaveBeenCalledTimes(1);
    });

    it('HOST_OFFERED: no host push; the charities hear it was offered to everyone (AC8)', async () => {
      const { db, client, preferred, notifier } = setup();
      waiting(db);
      const outbox = new PreferredOutbox();
      await preferred.openToAll(client, 1, 'HOST_OFFERED', outbox);
      await outbox.flush();
      expect(notifier.openedToAll).not.toHaveBeenCalled();
      expect(notifier.invitationClosed).toHaveBeenCalledWith([51, 52], 'HOST_OFFERED');
    });

    it('never touches an exclusive publish (that is a release)', async () => {
      const { db, client, preferred } = setup();
      exclusiveCollection(db, at(HOUR));
      expect(await preferred.openToAll(client, 1, 'LIST_BY_TIME', new PreferredOutbox())).toBe(false);
      expect(db.collection(1).preferredStatus).toBe('ACCEPTED');
    });
  });

  describe('sweeps (§10)', () => {
    it('preferredFallback: WAITING past the list-by time opens to all, once (AC6)', async () => {
      const { db, preferred, notifier } = setup();
      waiting(db, { submissionsCloseAt: at(-MIN) });
      db.insert('consolidatedCollection', { id: 2, submissionsCloseAt: at(HOUR), pickupStartAt: at(2 * HOUR), pickupEndAt: at(3 * HOUR) });
      expect(await preferred.sweepFallback()).toBe(1);
      expect(await preferred.sweepFallback()).toBe(0);
      expect(db.collection(1).preferredStatus).toBe('OPENED_TO_ALL');
      expect(db.collection(2).preferredStatus).toBe('WAITING');
      expect(notifier.openedToAll).toHaveBeenCalledTimes(1);
    });

    it('preferredFallback follows a reopen: the list-by time moves with reopenedUntil', async () => {
      const { db, preferred } = setup();
      waiting(db, { submissionsCloseAt: at(-HOUR), reopenedUntil: at(HOUR) });
      expect(await preferred.sweepFallback()).toBe(0);
    });

    it('preferredReminder: once, 24 h after sending, only if the list-by time is > 24 h after sending', async () => {
      const { db, preferred, notifier } = setup();
      waiting(db, { submissionsCloseAt: at(30 * HOUR) });
      db.invitation(51).sentAt = at(-25 * HOUR); // list-by 55 h after sending → remind
      db.invitation(52).sentAt = at(-23 * HOUR); // not 24 h yet
      expect(await preferred.sweepReminders()).toBe(1);
      expect(await preferred.sweepReminders()).toBe(0);
      expect(notifier.pickupInvitation).toHaveBeenCalledWith([51], 'REMINDER');

      const second = setup();
      waiting(second.db, { submissionsCloseAt: at(HOUR) });
      second.db.invitation(51).sentAt = at(-24 * HOUR); // list-by only 25 h after sending → remind
      second.db.invitation(52).sentAt = at(-24 * HOUR + 2 * HOUR); // < 24 h
      expect(await second.preferred.sweepReminders()).toBe(1);

      const third = setup();
      waiting(third.db, { submissionsCloseAt: at(-MIN) }); // list-by already passed
      third.db.invitation(51).sentAt = at(-30 * HOUR);
      expect(await third.preferred.sweepReminders()).toBe(0);
    });

    it('preferredEligibility: losing the accepted charity re-invites the rest', async () => {
      const { db, preferred, eligibility, notifier } = setup();
      waiting(db, { preferredStatus: 'ACCEPTED', acceptedInvitationId: 51, preferredCharitySiteIds: [10, 20] });
      Object.assign(db.invitation(51), { status: 'ACCEPTED' });
      Object.assign(db.invitation(52), { status: 'CLOSED', closedReason: 'ANOTHER_ACCEPTED' });
      eligibility.eligibleCharitySites.mockResolvedValue([
        { siteId: 10, reason: 'INACTIVE' }, { siteId: 20, reason: null },
      ]);

      expect(await preferred.sweepEligibility()).toBe(1);
      expect(db.invitation(51)).toMatchObject({ status: 'CLOSED', closedReason: 'INELIGIBLE' });
      expect(db.invitation(52).status).toBe('PENDING');
      expect(db.collection(1)).toMatchObject({ preferredStatus: 'WAITING', acceptedInvitationId: null, preferredCharitySiteIds: [20] });
      expect(notifier.charitiesRemoved).toHaveBeenCalled();
      expect(notifier.pickupInvitation).toHaveBeenCalledWith([52], 'NEW');
      expect(await preferred.sweepEligibility()).toBe(0);
    });

    it('preferredEligibility: nobody left → NONE_ELIGIBLE', async () => {
      const { db, preferred, eligibility } = setup();
      waiting(db);
      eligibility.eligibleCharitySites.mockResolvedValue([{ siteId: 10, reason: 'OUT_OF_RANGE' }, { siteId: 20, reason: 'INACTIVE' }]);
      await preferred.sweepEligibility();
      expect(db.collection(1)).toMatchObject({ preferredStatus: 'OPENED_TO_ALL', openedToAllReason: 'NONE_ELIGIBLE' });
    });

    it('generate (BR4, AC4, AC12): invites once per date, drops ineligible, no nearby alert', async () => {
      const { db, client, preferred, eligibility, notifier, listingQueue } = setup();
      db.insert('consolidatedCollection', {
        id: 1, preferredStatus: null, preferredCharitySiteIds: [10, 20, 30], submissionsCloseAt: at(48 * HOUR),
      });
      db.insert('consolidatedCollection', {
        id: 2, preferredStatus: null, preferredCharitySiteIds: [10, 20, 30], submissionsCloseAt: at(72 * HOUR),
      });
      eligibility.eligibleCharitySites.mockResolvedValue([
        { siteId: 10, orgId: 1, name: 'A', reason: null },
        { siteId: 20, orgId: 2, name: 'B', reason: 'OUT_OF_RANGE' },
        { siteId: 30, orgId: 3, name: 'C', reason: null },
      ]);
      const outbox = new PreferredOutbox();
      expect(await preferred.inviteForNewCollections(client, [1, 2], outbox)).toBe(4);
      expect(await preferred.inviteForNewCollections(client, [1, 2], outbox)).toBe(0);
      await outbox.flush();
      const rows = db.tables.consolidatedCharityInvitation;
      expect(rows.map((r) => [r.collectionId, r.charitySiteId, r.rank])).toEqual([[1, 10, 1], [1, 30, 2], [2, 10, 1], [2, 30, 2]]);
      expect(db.collection(1)).toMatchObject({ preferredStatus: 'WAITING', preferredCharitySiteIds: [10, 30] });
      expect(notifier.pickupInvitation).toHaveBeenCalledTimes(2);
      expect(notifier.charitiesRemoved).toHaveBeenCalledWith(1, ['B']);
      expect(listingQueue.enqueueNewListing).not.toHaveBeenCalled();
    });

    it('closeForCancellation closes every open invitation as CANCELLED and tells them (§8)', async () => {
      const { db, client, preferred, notifier } = setup();
      waiting(db);
      const outbox = new PreferredOutbox();
      expect(await preferred.closeForCancellation(client, [1], outbox)).toBe(2);
      await outbox.flush();
      expect(db.invitation(51)).toMatchObject({ status: 'CLOSED', closedReason: 'CANCELLED' });
      expect(notifier.invitationCancelled).toHaveBeenCalledWith([51, 52], 'CANCELLED');
    });
  });

  describe('exclusive publish and release (X1, X2)', () => {
    it('reserveForAccepted: exclusive to the accepted charity, with no time limit', async () => {
      const { db, client, exclusive } = setup();
      waiting(db, { preferredStatus: 'ACCEPTED', acceptedInvitationId: 51 });
      db.insert('foodListing', { id: 900 });
      expect(await exclusive.reserveForAccepted(client, 1, 900, {} as any)).toBe(51);
      expect(db.tables.foodListing[0]).toMatchObject({ exclusiveToOrgId: 1, exclusiveToSiteId: 10, exclusiveUntil: null, releasedAt: null });
    });

    it('reserveForAccepted: nothing for a collection nobody accepted', async () => {
      const { db, client, exclusive } = setup();
      waiting(db, { preferredStatus: 'OPENED_TO_ALL' });
      expect(await exclusive.reserveForAccepted(client, 1, 900, {} as any)).toBeNull();
    });

    it('host release: opens it, announces it once, tells the charity; idempotent', async () => {
      const { db, client, exclusive, notifier, listingQueue, cache } = setup();
      exclusiveCollection(db, at(HOUR));
      const outbox = new PreferredOutbox();
      expect(await exclusive.releaseInTx(client, 1, 'HOST_OFFERED', outbox)).toBe(true);
      expect(await exclusive.releaseInTx(client, 1, 'HOST_OFFERED', outbox)).toBe(false);
      await outbox.flush();

      expect(db.collection(1)).toMatchObject({ preferredStatus: 'OPENED_TO_ALL', openedToAllReason: 'HOST_OFFERED', acceptedInvitationId: null });
      expect(db.tables.foodListing[0]).toMatchObject({ releasedReason: 'BUSINESS_RELEASED' });
      expect(db.tables.foodListing[0].releasedAt).toBeInstanceOf(Date);
      expect(db.invitation(51)).toMatchObject({ status: 'CLOSED', closedReason: 'OPENED_TO_ALL' });
      expect(listingQueue.enqueueNewListing).toHaveBeenCalledTimes(1);
      expect(listingQueue.enqueueNewListing.mock.calls[0][0]).toMatchObject({ listingId: 900, siteId: 100, businessName: 'Dock A' });
      expect(cache.delListing).toHaveBeenCalledWith(900);
      expect(notifier.invitationClosed).toHaveBeenCalledWith([51], 'HOST_OFFERED');
    });

    it('a claimed collection cannot be released', async () => {
      const { db, client, exclusive } = setup();
      exclusiveCollection(db, at(HOUR));
      db.collection(1).status = 'CLAIMED';
      expect(await exclusive.releaseInTx(client, 1, 'HOST_OFFERED', new PreferredOutbox())).toBe(false);
      expect(db.tables.foodListing[0].releasedAt).toBeNull();
    });

    it('claim reminder: 30 min before pickup, once, only while unclaimed', async () => {
      const { db, exclusive, notifier } = setup();
      exclusiveCollection(db, at(31 * MIN));
      expect(await exclusive.sweepClaimReminders()).toBe(0);
      db.collection(1).pickupStartAt = at(30 * MIN);
      expect(await exclusive.sweepClaimReminders()).toBe(1);
      expect(await exclusive.sweepClaimReminders()).toBe(0);
      expect(notifier.claimReminder).toHaveBeenCalledWith(51, 900);

      const claimed = setup();
      exclusiveCollection(claimed.db, at(10 * MIN));
      claimed.db.collection(1).status = 'CLAIMED';
      expect(await claimed.exclusive.sweepClaimReminders()).toBe(0);
    });

    it('unclaimed alert: at pickup start, once, to the host — and it never releases', async () => {
      const { db, exclusive, notifier } = setup();
      exclusiveCollection(db, at(MIN));
      expect(await exclusive.sweepUnclaimedAlerts()).toBe(0);
      db.collection(1).pickupStartAt = at(-2 * HOUR); // long past pickup start
      expect(await exclusive.sweepUnclaimedAlerts()).toBe(1);
      expect(await exclusive.sweepUnclaimedAlerts()).toBe(0);
      expect(await exclusive.sweepClaimReminders()).toBe(1);
      expect(notifier.charityNotClaimed).toHaveBeenCalledWith(1, 51);
      // X1/X2: still exclusive well past pickup start.
      expect(db.tables.foodListing[0].releasedAt).toBeNull();
      expect(db.collection(1).preferredStatus).toBe('ACCEPTED');
    });
  });

  describe('host actions (§9.3)', () => {
    function collections(ctx: ReturnType<typeof setup>) {
      const access: any = { assertManager: jest.fn(async () => ({})) };
      return new ConsolidatedCollectionService(ctx.client, access, ctx.audit, ctx.notifier, ctx.preferred, ctx.exclusive);
    }
    const host = { sub: 9, orgId: 1 } as any;

    it('offer to everyone: WAITING → OPENED_TO_ALL (HOST_OFFERED); a repeat is a no-op', async () => {
      const ctx = setup();
      waiting(ctx.db);
      const svc = collections(ctx);
      await svc.offerToEveryone(host, 1);
      await svc.offerToEveryone(host, 1);
      expect(ctx.db.collection(1)).toMatchObject({ preferredStatus: 'OPENED_TO_ALL', openedToAllReason: 'HOST_OFFERED' });
      expect(ctx.notifier.invitationClosed).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['ACCEPTED', { preferredStatus: 'ACCEPTED', acceptedInvitationId: 51 }],
      ['ANY_NEARBY', { collectorMode: 'ANY_NEARBY', preferredStatus: null }],
      ['CLAIMED', { status: 'CLAIMED' }],
    ])('offer to everyone while %s → 409 PC_LOCKED', async (_stage, patch) => {
      const ctx = setup();
      waiting(ctx.db, patch);
      const err: any = await collections(ctx).offerToEveryone(host, 1).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toMatchObject({ error: 'PC_LOCKED' });
    });

    it('release: only while EXCLUSIVE; a repeat is a no-op', async () => {
      const ctx = setup();
      exclusiveCollection(ctx.db, at(HOUR));
      const svc = collections(ctx);
      await svc.releaseToEveryone(host, 1);
      await svc.releaseToEveryone(host, 1);
      expect(ctx.listingQueue.enqueueNewListing).toHaveBeenCalledTimes(1);

      const other = setup();
      waiting(other.db);
      const err: any = await collections(other).releaseToEveryone(host, 1).catch((e) => e);
      expect(err.getResponse()).toMatchObject({ error: 'PC_LOCKED' });
    });

    it('X8: no charity heads-up while preferred charities are being asked', async () => {
      const ctx = setup();
      waiting(ctx.db);
      const err: any = await collections(ctx).charityHeadsUp(host, 1).catch((e) => e);
      expect(err.getResponse()).toMatchObject({ error: 'PC_LOCKED' });
    });
  });

  describe('publish (§9.7, X1)', () => {
    function publisher(ctx: ReturnType<typeof setup>) {
      ctx.client.consolidatedDeclaration = { create: jest.fn(async () => ({})) };
      const listings: any = {
        createListingRecord: jest.fn(async () => {
          ctx.db.insert('foodListing', { id: 900 });
          return { id: 900 };
        }),
      };
      const scope: any = { snapshotForSite: jest.fn(async () => ({})) };
      const access: any = { assertManager: jest.fn(async () => ({})) };
      const svc = new ConsolidatedPublishService(
        ctx.client, access, ctx.audit, ctx.notifier, listings, ctx.listingQueue, ctx.cache, scope,
        {} as any, ctx.preferred, ctx.exclusive,
      ) as any;
      jest.spyOn(svc, 'buildPreview').mockReturnValue({
        blockers: [], items: [], totals: { totalQtyKg: 12, siteCount: 3 }, bestBefore: at(72 * HOUR),
        storage: {}, allergens: [], photoUrls: [],
      });
      jest.spyOn(svc, 'buildNotes').mockReturnValue('');
      jest.spyOn(svc, 'linkMasterItems').mockResolvedValue(undefined);
      return { svc, listings };
    }
    const declaration = { accepted: true, version: require('../consolidated.constants').DECLARATIONS.MANAGER.version };
    const manager = { sub: 9, orgId: 1 } as any;

    it('ANY_NEARBY: unchanged — public listing and the nearby alert', async () => {
      const ctx = setup();
      waiting(ctx.db, { collectorMode: 'ANY_NEARBY', preferredStatus: null, status: 'SUBMISSIONS_CLOSED', items: [] });
      const { svc } = publisher(ctx);
      const out = await svc.publish(manager, 1, declaration);
      expect(out).toEqual({ masterListingId: 900, totals: { totalQtyKg: 12, siteCount: 3 } });
      expect(ctx.listingQueue.enqueueNewListing).toHaveBeenCalledTimes(1);
      expect(ctx.notifier.invitationReady).not.toHaveBeenCalled();
      expect(ctx.db.tables.foodListing[0].exclusiveToOrgId).toBeNull();
      expect(ctx.client.$executeRaw).not.toHaveBeenCalled();
    });

    it('ACCEPTED: exclusive, no nearby alert, "Ready to claim" to the charity (AC4, X1)', async () => {
      const ctx = setup();
      waiting(ctx.db, { preferredStatus: 'ACCEPTED', acceptedInvitationId: 51, status: 'SUBMISSIONS_CLOSED', items: [] });
      const { svc } = publisher(ctx);
      await svc.publish(manager, 1, declaration);
      expect(ctx.listingQueue.enqueueNewListing).not.toHaveBeenCalled();
      expect(ctx.notifier.invitationReady).toHaveBeenCalledWith(51, 900);
      expect(ctx.db.tables.foodListing[0]).toMatchObject({ exclusiveToOrgId: 1, exclusiveUntil: null });
    });

    it('still WAITING: the fallback first, then a normal publish', async () => {
      const ctx = setup();
      waiting(ctx.db, { status: 'SUBMISSIONS_CLOSED', items: [] });
      const { svc } = publisher(ctx);
      await svc.publish(manager, 1, declaration);
      expect(ctx.db.collection(1)).toMatchObject({ preferredStatus: 'OPENED_TO_ALL', openedToAllReason: 'LIST_BY_TIME' });
      expect(ctx.listingQueue.enqueueNewListing).toHaveBeenCalledTimes(1);
      expect(ctx.db.tables.foodListing[0].exclusiveToOrgId).toBeNull();
    });
  });

  describe('views (§9.4, X4)', () => {
    const now = new Date('2026-12-15T04:00:00Z');
    const c = (patch: Record<string, unknown>) => ({
      status: 'OPEN', pickupStartAt: new Date('2026-12-15T05:00:00Z'), pickupEndAt: new Date('2026-12-15T06:00:00Z'), ...patch,
    }) as any;

    it.each([
      ['open, pickup ahead', {}, false],
      ['open, pickup started', { pickupStartAt: now }, true],
      ['published, pickup started (nobody claimed)', { status: 'PUBLISHED', pickupStartAt: new Date('2026-12-15T03:00:00Z') }, true],
      ['submissions closed, pickup started', { status: 'SUBMISSIONS_CLOSED', pickupStartAt: new Date('2026-12-15T03:59:00Z') }, true],
      ['claimed, window not over', { status: 'CLAIMED', pickupStartAt: new Date('2026-12-15T03:00:00Z') }, false],
      ['claimed, window over', { status: 'CLAIMED', pickupEndAt: new Date('2026-12-15T03:59:00Z') }, true],
      ['awaiting item check, window over', { status: 'AWAITING_ITEM_CHECK', pickupEndAt: new Date('2026-12-15T03:00:00Z') }, true],
      ['claimed, window ends exactly now', { status: 'CLAIMED', pickupEndAt: now }, false],
      ['scheduled', { status: 'SCHEDULED', pickupStartAt: new Date('2026-12-15T03:00:00Z') }, false],
      ['completed', { status: 'COMPLETED', pickupEndAt: new Date('2026-12-15T03:00:00Z') }, false],
    ])('isOverdue: %s → %s', (_name, patch, overdue) => {
      expect(isOverdue(c(patch), now)).toBe(overdue);
    });

    it('overdueWhere says the same as isOverdue', () => {
      expect(overdueWhere(now)).toEqual({
        OR: [
          { status: { in: ['OPEN', 'SUBMISSIONS_CLOSED', 'PUBLISHED'] }, pickupStartAt: { lte: now } },
          { status: { in: ['CLAIMED', 'AWAITING_ITEM_CHECK'] }, pickupEndAt: { lt: now } },
        ],
      });
    });

    const collection = (patch: Record<string, unknown> = {}) => ({
      status: 'OPEN', collectorMode: 'PREFERRED_FIRST', preferredStatus: 'WAITING', masterListingId: null,
      exclusiveReleasedAt: null, reopenedUntil: null, submissionsCloseAt: now, openedToAllAt: null,
      openedToAllReason: null, invitationRound: 2, acceptedInvitationId: null, ...patch,
    }) as any;
    const invitations = [
      { id: 1, round: 1, status: 'DECLINED', closedReason: null, charityOrg: { name: 'Old' } },
      { id: 2, round: 2, status: 'PENDING', closedReason: null, charityOrg: { name: 'A' } },
      { id: 3, round: 2, status: 'DECLINED', closedReason: null, charityOrg: { name: 'B' } },
      { id: 4, round: 2, status: 'CLOSED', closedReason: 'INELIGIBLE', charityOrg: { name: 'C' } },
    ] as any[];

    it('offer: stage, list-by time, never an expiry', () => {
      expect(offerOf(collection({ reopenedUntil: new Date('2026-12-15T05:00:00Z') }))).toEqual({
        stage: 'WAITING', listByAt: new Date('2026-12-15T05:00:00Z'), exclusiveUntil: null,
        openedToAllAt: null, openedToAllReason: null,
      });
    });

    it('charitySummary: current round only; dropped charities are not counted as asked', () => {
      expect(charitySummaryOf(collection(), invitations, null)).toEqual({
        stage: 'WAITING', charityName: null, asked: 2, declined: 1, pending: 1, openedToAllReason: null,
      });
      expect(charitySummaryOf(collection({ preferredStatus: 'ACCEPTED', acceptedInvitationId: 2 }), invitations, null))
        .toMatchObject({ stage: 'ACCEPTED', charityName: 'A' });
      expect(charitySummaryOf(collection({ status: 'CLAIMED' }), invitations, 'Claimer'))
        .toMatchObject({ stage: 'CLAIMED', charityName: 'Claimer' });
      expect(charitySummaryOf(collection({ collectorMode: 'ANY_NEARBY', preferredStatus: null }), [], null))
        .toEqual({ stage: 'ANY_NEARBY', charityName: null, asked: 0, declined: 0, pending: 0, openedToAllReason: null });
      expect(charitySummaryOf(
        collection({ preferredStatus: 'OPENED_TO_ALL', openedToAllAt: new Date(), openedToAllReason: 'HOST_OFFERED' }),
        invitations,
        null,
      )).toMatchObject({ stage: 'OPENED_TO_ALL', openedToAllReason: 'HOST_OFFERED' });
    });
  });
});
