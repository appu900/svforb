import { SellMoreOfferStatus, SellMoreSide } from '@prisma/client';
import { OfferState, counterRange, offerActions, offerProblem } from './offer-rules';

const now = new Date('2026-12-13T03:00:00Z');
const { SELLER, BUYER } = SellMoreSide;
const offer = (over: Partial<OfferState> = {}): OfferState => ({
  status: SellMoreOfferStatus.OPEN,
  turn: SELLER,
  buyerRounds: 1,
  sellerRounds: 0,
  maxRounds: 3,
  askingMinor: 1200,
  expiresAt: new Date(now.getTime() + 1000),
  lastBuyerMinor: 1000,
  lastSellerMinor: 1200,
  ...over,
});

describe('offers', () => {
  it('only the side whose turn it is can answer; the buyer can always withdraw', () => {
    expect(offerActions(offer(), SELLER, now)).toEqual(['ACCEPT', 'COUNTER', 'DECLINE']);
    expect(offerActions(offer(), BUYER, now)).toEqual(['WITHDRAW']);
    expect(offerActions(offer({ turn: BUYER, sellerRounds: 1 }), BUYER, now)).toEqual(['ACCEPT', 'COUNTER', 'DECLINE', 'WITHDRAW']);
    expect(offerProblem(offer(), BUYER, 'ACCEPT', now)).toBe('NOT_YOUR_TURN');
  });

  it('three prices each', () => {
    expect(offerProblem(offer({ sellerRounds: 3, buyerRounds: 3 }), SELLER, 'COUNTER', now)).toBe('NO_ROUNDS_LEFT');
    expect(offerActions(offer({ sellerRounds: 3, buyerRounds: 3 }), SELLER, now)).toEqual(['ACCEPT', 'DECLINE']);
  });

  it('time counts even when the timer has not run yet', () => {
    for (const a of ['ACCEPT', 'COUNTER', 'DECLINE', 'WITHDRAW'] as const) expect(offerProblem(offer({ expiresAt: now }), SELLER, a, now)).toBe('EXPIRED');
  });

  it.each([SellMoreOfferStatus.ACCEPTED, SellMoreOfferStatus.DECLINED, SellMoreOfferStatus.WITHDRAWN])('%s is final', (status) => {
    for (const side of [SELLER, BUYER]) expect(offerActions(offer({ status }), side, now)).toEqual([]);
  });

  it('a counter lies between the last two prices', () => {
    expect(counterRange({ lastBuyerMinor: 1000, lastSellerMinor: 1200 })).toEqual({ from: 1001, to: 1199 });
    expect(counterRange({ lastBuyerMinor: 1199, lastSellerMinor: 1200 })).toBeNull();
    expect(offerActions(offer({ lastBuyerMinor: 1199 }), SELLER, now)).toEqual(['ACCEPT', 'DECLINE']);
  });
});
