import { SellMoreOfferStatus, SellMoreSide } from '@prisma/client';
import { SellMoreErrorKey } from '../sell-more.errors';

export interface OfferState {
  status: SellMoreOfferStatus;
  turn: SellMoreSide;
  buyerRounds: number;
  sellerRounds: number;
  maxRounds: number;
  askingMinor: number;
  expiresAt: Date;
  /** Last price of each side, per format unit; the seller's is the asking price until it answers */
  lastBuyerMinor: number;
  lastSellerMinor: number;
}

export type OfferAction = 'ACCEPT' | 'COUNTER' | 'DECLINE' | 'WITHDRAW';

/** R-SM-BUY-04: why this side can't do this now, or null. Time is checked here, not only by the timer (R-SM-BUY-12). */
export function offerProblem(o: OfferState, side: SellMoreSide, action: OfferAction, now: Date): SellMoreErrorKey | null {
  if (o.status === SellMoreOfferStatus.EXPIRED || (o.status === SellMoreOfferStatus.OPEN && o.expiresAt <= now)) return 'EXPIRED';
  if (o.status !== SellMoreOfferStatus.OPEN) return 'WRONG_STATUS';
  if (action === 'WITHDRAW') return side === SellMoreSide.BUYER ? null : 'WRONG_STATUS';
  if (o.turn !== side) return 'NOT_YOUR_TURN';
  if (action === 'COUNTER' && (side === SellMoreSide.BUYER ? o.buyerRounds : o.sellerRounds) >= o.maxRounds) return 'NO_ROUNDS_LEFT';
  return null;
}

/** R-SM-BUY-05: a new price lies strictly between what the two sides last named. */
export function counterRange(o: Pick<OfferState, 'lastBuyerMinor' | 'lastSellerMinor'>): { from: number; to: number } | null {
  const from = o.lastBuyerMinor + 1;
  const to = o.lastSellerMinor - 1;
  return from <= to ? { from, to } : null;
}

export function offerActions(o: OfferState, side: SellMoreSide, now: Date): OfferAction[] {
  return (['ACCEPT', 'COUNTER', 'DECLINE', 'WITHDRAW'] as const).filter((a) => offerProblem(o, side, a, now) === null && (a !== 'COUNTER' || counterRange(o) !== null));
}
