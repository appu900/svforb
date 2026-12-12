import {
  acceptBlockedReason, countsAsAsked, deriveOfferStage, describeChange, hostToldOfFallback,
  invitationCounts, listByAt, localMinutesOf, OfferStage, preferredEditPolicy, PreferredChange,
  seriesEditApplies, withdrawOutcome,
} from './consolidated-preferred';
import { sameList, shouldRemind } from './consolidated-preferred.service';

/** docs/preferred-charities/SPEC.md §6 — the pure rules every service shares. */
describe('Preferred charities: pure rules', () => {
  const base = {
    status: 'OPEN' as any,
    collectorMode: 'PREFERRED_FIRST' as any,
    preferredStatus: 'WAITING' as any,
    masterListingId: null as number | null,
    exclusiveReleasedAt: null as Date | null,
  };

  describe('deriveOfferStage (§6.2)', () => {
    it.each<[string, Partial<typeof base>, OfferStage]>([
      ['any nearby', { collectorMode: 'ANY_NEARBY', preferredStatus: null }, 'ANY_NEARBY'],
      ['preferred, not yet invited', { preferredStatus: null }, 'ANY_NEARBY'],
      ['waiting', {}, 'WAITING'],
      ['accepted, unpublished', { preferredStatus: 'ACCEPTED' }, 'ACCEPTED'],
      ['accepted, published (X1)', { preferredStatus: 'ACCEPTED', status: 'PUBLISHED', masterListingId: 9 }, 'EXCLUSIVE'],
      ['opened to all', { preferredStatus: 'OPENED_TO_ALL' }, 'OPENED_TO_ALL'],
      ['released (X2)', { preferredStatus: 'OPENED_TO_ALL', status: 'PUBLISHED', masterListingId: 9, exclusiveReleasedAt: new Date() }, 'OPENED_TO_ALL'],
      ['claimed', { preferredStatus: 'ACCEPTED', status: 'CLAIMED', masterListingId: 9 }, 'CLAIMED'],
      ['awaiting item check', { status: 'AWAITING_ITEM_CHECK' }, 'CLAIMED'],
      ['completed', { status: 'COMPLETED' }, 'CLAIMED'],
      ['cancelled', { status: 'CANCELLED' }, 'CLOSED'],
      ['expired', { status: 'EXPIRED', preferredStatus: 'ACCEPTED', masterListingId: 9 }, 'CLOSED'],
    ])('%s', (_name, patch, stage) => {
      expect(deriveOfferStage({ ...base, ...patch })).toBe(stage);
    });
  });

  it('listByAt is the submissions close time, moved by a reopen (BR7)', () => {
    const close = new Date('2026-12-15T02:30:00Z');
    const reopen = new Date('2026-12-15T03:00:00Z');
    expect(listByAt({ reopenedUntil: null, submissionsCloseAt: close })).toBe(close);
    expect(listByAt({ reopenedUntil: reopen, submissionsCloseAt: close })).toBe(reopen);
  });

  describe('preferredEditPolicy (§6.4)', () => {
    const open = { published: false, listByPassed: false };
    it.each<[OfferStage, PreferredChange, { published: boolean; listByPassed: boolean }, string]>([
      ['ANY_NEARBY', 'CHARITIES', open, 'ALLOW'],
      ['ANY_NEARBY', 'CHARITIES', { published: false, listByPassed: true }, 'LOCKED'],
      ['ANY_NEARBY', 'CHARITIES', { published: true, listByPassed: false }, 'LOCKED'],
      ['ANY_NEARBY', 'DETAILS', open, 'EXISTING_FLOW'],
      ['ANY_NEARBY', 'OFFER_NOW', open, 'LOCKED'],
      ['WAITING', 'CHARITIES', open, 'ALLOW'],
      ['WAITING', 'DETAILS', open, 'REISSUE'],
      ['WAITING', 'OFFER_NOW', open, 'ALLOW'],
      ['WAITING', 'RELEASE', open, 'LOCKED'],
      ['ACCEPTED', 'CHARITIES', open, 'ALLOW'],
      ['ACCEPTED', 'DETAILS', open, 'REISSUE'],
      ['ACCEPTED', 'OFFER_NOW', open, 'LOCKED'],
      ['EXCLUSIVE', 'CHARITIES', open, 'LOCKED'],
      ['EXCLUSIVE', 'DETAILS', open, 'EXISTING_FLOW'],
      ['EXCLUSIVE', 'RELEASE', open, 'ALLOW'],
      ['EXCLUSIVE', 'OFFER_NOW', open, 'LOCKED'],
      ['OPENED_TO_ALL', 'CHARITIES', open, 'LOCKED'],
      ['OPENED_TO_ALL', 'DETAILS', open, 'EXISTING_FLOW'],
      ['CLAIMED', 'CHARITIES', open, 'LOCKED'],
      ['CLOSED', 'RELEASE', open, 'LOCKED'],
    ])('%s / %s → %s', (stage, change, ctx, decision) => {
      expect(preferredEditPolicy(stage, change, ctx)).toBe(decision);
    });
  });

  describe('withdrawOutcome (BR9, X2)', () => {
    it.each([
      [{ published: true, pastListBy: false, reinvitable: true }, 'RELEASE'],
      [{ published: true, pastListBy: true, reinvitable: false }, 'RELEASE'],
      [{ published: false, pastListBy: true, reinvitable: true }, 'FALLBACK'],
      [{ published: false, pastListBy: false, reinvitable: true }, 'REINVITE'],
      [{ published: false, pastListBy: false, reinvitable: false }, 'FALLBACK'],
    ])('%j → %s', (input, outcome) => {
      expect(withdrawOutcome(input)).toBe(outcome);
    });
  });

  describe('acceptBlockedReason (§8, §9.5)', () => {
    const inv = { status: 'PENDING' as any, closedReason: null as any, round: 1 };
    const col = {
      status: 'OPEN' as any, collectorMode: 'PREFERRED_FIRST' as any, preferredStatus: 'WAITING' as any,
      invitationRound: 1, acceptedInvitationId: null as number | null,
    };
    it.each<[string, any, any, string | null]>([
      ['open invitation', {}, {}, null],
      ['someone else accepted (AC5)', { status: 'CLOSED', closedReason: 'ANOTHER_ACCEPTED' }, { preferredStatus: 'ACCEPTED', acceptedInvitationId: 7 }, 'ANOTHER_ACCEPTED'],
      ['accepted moments ago, row not yet closed', {}, { preferredStatus: 'ACCEPTED', acceptedInvitationId: 7 }, 'ANOTHER_ACCEPTED'],
      ['fallback fired', { status: 'CLOSED', closedReason: 'OPENED_TO_ALL' }, { preferredStatus: 'OPENED_TO_ALL' }, 'OPENED_TO_ALL'],
      ['opened while still pending', {}, { preferredStatus: 'OPENED_TO_ALL' }, 'OPENED_TO_ALL'],
      ['old round (BR10)', { round: 1 }, { invitationRound: 2 }, 'REISSUED'],
      ['reissued', { status: 'CLOSED', closedReason: 'REISSUED' }, {}, 'REISSUED'],
      ['collection cancelled', {}, { status: 'CANCELLED' }, 'CANCELLED'],
      ['removed by the host', { status: 'CLOSED', closedReason: 'REMOVED' }, {}, 'CANCELLED'],
      ['switched to any nearby (BR11)', { status: 'CLOSED', closedReason: 'SWITCHED_TO_ANY' }, { collectorMode: 'ANY_NEARBY', preferredStatus: null }, 'CANCELLED'],
      ['already declined', { status: 'DECLINED' }, {}, 'CANCELLED'],
    ])('%s', (_name, i, c, reason) => {
      expect(acceptBlockedReason({ invitation: { ...inv, ...i }, collection: { ...col, ...c } })).toBe(reason);
    });
  });

  it('counts what the host asked, not who it dropped (S8)', () => {
    const rows = [
      { status: 'PENDING', closedReason: null },
      { status: 'DECLINED', closedReason: null },
      { status: 'CLOSED', closedReason: 'INELIGIBLE' },
      { status: 'CLOSED', closedReason: 'ANOTHER_ACCEPTED' },
      { status: 'WITHDRAWN', closedReason: null },
    ] as any[];
    expect(rows.map(countsAsAsked)).toEqual([true, true, false, true, true]);
    expect(invitationCounts(rows)).toEqual({ asked: 4, declined: 2, pending: 1 });
  });

  it.each([
    ['LIST_BY_TIME', true],
    ['ALL_DECLINED', true],
    ['NONE_ELIGIBLE', true],
    ['HOST_OFFERED', false],
    ['CHARITY_WITHDREW', false],
  ])('the host is told of a %s fallback: %s (§11)', (reason, told) => {
    expect(hostToldOfFallback(reason as any)).toBe(told);
  });

  it.each<[OfferStage, boolean, boolean]>([
    ['WAITING', false, true],
    ['ACCEPTED', true, true],
    ['ANY_NEARBY', false, true],
    ['ANY_NEARBY', true, false],
    ['EXCLUSIVE', false, false],
    ['OPENED_TO_ALL', false, false],
  ])('series edits reach %s (list-by passed: %s): %s', (stage, passed, applies) => {
    expect(seriesEditApplies(stage, passed)).toBe(applies);
  });

  it('describes a change in words a charity can read', () => {
    expect(describeChange({ pickupWindow: '2–3 pm' })).toBe('pickup is now 2–3 pm');
    expect(describeChange({ pickupWindow: '2–3 pm', pointName: 'Dock A' }))
      .toBe('pickup is now 2–3 pm and the collection point is now Dock A');
    expect(describeChange({})).toBe('the details changed');
  });

  it('reads local minutes in the collection timezone', () => {
    // 03:15Z is 14:15 in Melbourne (AEDT, +11).
    expect(localMinutesOf(new Date('2026-12-15T03:15:00Z'), 'Australia/Melbourne')).toBe(14 * 60 + 15);
    expect(localMinutesOf(new Date('2026-12-15T13:00:00Z'), 'Australia/Melbourne')).toBe(0);
  });

  describe('shouldRemind (X7 boundaries)', () => {
    const sentAt = new Date('2026-12-10T00:00:00Z');
    const h = (n: number) => new Date(sentAt.getTime() + n * 3_600_000);
    it.each([
      ['not yet 24 h', h(23.9), h(72), false],
      ['exactly 24 h, list-by far away', h(24), h(72), true],
      ['list-by less than 24 h after sending', h(24), h(20), false],
      ['list-by exactly 24 h after sending', h(24), h(24), false],
      ['list-by already passed', h(30), h(29), false],
      ['24 h, list-by just over 24 h after sending', h(24), h(24.5), true],
    ])('%s', (_name, now, listBy, remind) => {
      expect(shouldRemind(sentAt, listBy as Date, now as Date)).toBe(remind);
    });
  });

  it('sameList compares order too', () => {
    expect(sameList([1, 2], [1, 2])).toBe(true);
    expect(sameList([1, 2], [2, 1])).toBe(false);
    expect(sameList([], [])).toBe(true);
  });
});
