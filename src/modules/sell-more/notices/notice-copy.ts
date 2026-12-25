/**
 * Every Sell More push and email text in one place (SPEC §12). DRAFT copy, awaiting sign-off: there is no client design
 * for notifications. A text about a hidden seller must only ever use the description passed in (R-SM-MKT-04).
 */
type Audience = 'HEAD_OFFICE' | 'SELLER' | 'BUYER';

interface Kind<D> {
  audience: Audience;
  /** ★ can't be switched off */
  locked?: true;
  /** Sent by email whatever the settings are (recalls) */
  copy: (d: D) => { title: string; body: string };
  app: (d: D) => string;
  portal: (d: D) => string;
}

const kind = <D>(k: Kind<D>): Kind<D> => k;

interface OrderData {
  orderId: string;
  reference: string;
  title: string;
  /** Name of the other business, or its hidden description */
  other: string;
}
interface OfferData {
  offerId: string;
  title: string;
  other: string;
  /** "$7,600" */
  amount: string;
}

const sellerOrder = {
  app: (d: { orderId: string }) => `orders/${d.orderId}`,
  portal: (d: { orderId: string }) => `/business/sell-more/orders?order=${d.orderId}`,
};
const buyerOrder = {
  app: (d: { orderId: string }) => `purchases/${d.orderId}`,
  portal: (d: { orderId: string }) => `/business/sell-more/purchases?order=${d.orderId}`,
};
const offerLink = {
  app: (d: { offerId: string }) => `offers/${d.offerId}`,
  portal: (d: { offerId: string }) => `/business/sell-more/offers?offer=${d.offerId}`,
};
const setup = { app: () => 'setup', portal: () => '/business/sell-more/overview' };
const sellerListing = {
  app: (d: { listingId: string }) => `listings/${d.listingId}`,
  portal: (d: { listingId: string }) => `/business/sell-more/inventory?listing=${d.listingId}`,
};

/** Order and offer events go to either side; the caller says which one and the link follows. */
const byRole = {
  app: (d: { orderId: string; role: 'SELLER' | 'BUYER' }) => (d.role === 'SELLER' ? sellerOrder.app(d) : buyerOrder.app(d)),
  portal: (d: { orderId: string; role: 'SELLER' | 'BUYER' }) => (d.role === 'SELLER' ? sellerOrder.portal(d) : buyerOrder.portal(d)),
};

export const NOTICE_KINDS = {
  SELL_MORE_APPROVED: kind<{ seller: boolean; buyer: boolean }>({
    audience: 'HEAD_OFFICE',
    locked: true,
    copy: (d) => ({ title: 'You’re approved for Sell More', body: `You can now ${d.seller && d.buyer ? 'sell and buy' : d.seller ? 'sell' : 'buy'} surplus stock with other businesses.` }),
    ...setup,
  }),
  SELL_MORE_REJECTED: kind<{ reason: string }>({
    audience: 'HEAD_OFFICE',
    locked: true,
    copy: (d) => ({ title: 'Your Sell More application needs changes', body: `${d.reason} Update your details and send it again.` }),
    ...setup,
  }),
  SELL_MORE_SUSPENDED: kind<{ reason: string }>({
    audience: 'HEAD_OFFICE',
    locked: true,
    copy: (d) => ({ title: 'Sell More is paused for your business', body: `${d.reason} Confirmed orders carry on. Contact Saveful if you have questions.` }),
    ...setup,
  }),
  SELL_MORE_ORDER_REQUESTED: kind<OrderData & { quantity: string; amount: string; reminder?: boolean }>({
    audience: 'SELLER',
    copy: (d) =>
      d.reminder
        ? { title: 'Less than 4 hours to answer', body: `${d.other} is waiting for you to confirm ${d.quantity} of ${d.title} (${d.amount}).` }
        : { title: 'New order to confirm', body: `${d.other} wants ${d.quantity} of ${d.title} for ${d.amount}. Confirm it before the time runs out.` },
    ...sellerOrder,
  }),
  SELL_MORE_ORDER_CONFIRMED: kind<OrderData>({
    audience: 'BUYER',
    copy: (d) => ({ title: 'Order confirmed', body: `${d.other} confirmed ${d.reference}: ${d.title}. They will invoice you directly.` }),
    ...buyerOrder,
  }),
  SELL_MORE_ORDER_DECLINED: kind<OrderData>({
    audience: 'BUYER',
    copy: (d) => ({ title: 'Order declined', body: `${d.other} couldn’t accept ${d.reference}: ${d.title}. Nothing is owed.` }),
    ...buyerOrder,
  }),
  SELL_MORE_ORDER_EXPIRED: kind<OrderData & { role: 'SELLER' | 'BUYER' }>({
    audience: 'BUYER',
    copy: (d) =>
      d.role === 'SELLER'
        ? { title: 'Order request expired', body: `${d.reference} for ${d.title} was not answered in time. The stock is available again.` }
        : { title: 'Order request expired', body: `${d.other} didn’t answer ${d.reference} for ${d.title} in time. Nothing is owed.` },
    ...byRole,
  }),
  SELL_MORE_ORDER_CANCELLED: kind<OrderData & { role: 'SELLER' | 'BUYER'; reason: string }>({
    audience: 'BUYER',
    copy: (d) => ({ title: 'Order cancelled', body: `${d.reference} for ${d.title} was cancelled: ${d.reason}` }),
    ...byRole,
  }),
  SELL_MORE_OFFER_RECEIVED: kind<OfferData & { reminder?: boolean }>({
    audience: 'SELLER',
    copy: (d) =>
      d.reminder
        ? { title: 'Less than 4 hours to answer', body: `The offer of ${d.amount} for ${d.title} from ${d.other} is about to expire.` }
        : { title: 'New offer', body: `${d.other} offered ${d.amount} for ${d.title}.` },
    ...offerLink,
  }),
  SELL_MORE_OFFER_COUNTERED: kind<OfferData & { reminder?: boolean }>({
    audience: 'BUYER',
    copy: (d) =>
      d.reminder
        ? { title: 'Less than 4 hours to answer', body: `The price of ${d.amount} for ${d.title} from ${d.other} is about to expire.` }
        : { title: 'New price on your offer', body: `${d.other} came back with ${d.amount} for ${d.title}.` },
    ...offerLink,
  }),
  SELL_MORE_OFFER_ACCEPTED: kind<OfferData>({
    audience: 'BUYER',
    copy: (d) => ({ title: 'Offer accepted', body: `${d.other} accepted ${d.amount} for ${d.title}. It’s now an order.` }),
    ...offerLink,
  }),
  SELL_MORE_OFFER_DECLINED: kind<OfferData>({
    audience: 'BUYER',
    copy: (d) => ({ title: 'Offer closed', body: `${d.other} declined ${d.amount} for ${d.title}.` }),
    ...offerLink,
  }),
  SELL_MORE_OFFER_EXPIRED: kind<OfferData>({
    audience: 'BUYER',
    copy: (d) => ({ title: 'Offer expired', body: `The offer of ${d.amount} for ${d.title} ran out of time.` }),
    ...offerLink,
  }),
  SELL_MORE_MESSAGE: kind<{ threadId: string; title: string; other: string }>({
    audience: 'BUYER',
    copy: (d) => ({ title: 'New message', body: `${d.other} sent you a message about ${d.title}.` }),
    app: (d) => `threads/${d.threadId}`,
    portal: (d) => `/business/sell-more/offers?thread=${d.threadId}`,
  }),
  SELL_MORE_INVOICE_ADDED: kind<OrderData>({
    audience: 'BUYER',
    copy: (d) => ({ title: 'Invoice added', body: `${d.other} added the invoice for ${d.reference}: ${d.title}. Pay them directly.` }),
    ...buyerOrder,
  }),
  SELL_MORE_DISPATCHED: kind<OrderData>({
    audience: 'BUYER',
    copy: (d) => ({ title: 'Your order is on its way', body: `${d.other} dispatched ${d.reference}: ${d.title}.` }),
    ...buyerOrder,
  }),
  SELL_MORE_DELIVERED: kind<OrderData & { confirmBy: string }>({
    audience: 'BUYER',
    copy: (d) => ({ title: 'Check your delivery', body: `${d.reference}: ${d.title} is marked as delivered. Confirm what arrived by ${d.confirmBy}, or it is accepted automatically.` }),
    ...buyerOrder,
  }),
  SELL_MORE_CONFIRM_REMINDER: kind<OrderData & { confirmBy: string }>({
    audience: 'BUYER',
    copy: (d) => ({ title: 'Please confirm your delivery', body: `Tell ${d.other} what arrived for ${d.reference}: ${d.title}. It is accepted automatically after ${d.confirmBy}.` }),
    ...buyerOrder,
  }),
  SELL_MORE_DELIVERY_OVERDUE: kind<OrderData & { role: 'SELLER' | 'BUYER' }>({
    audience: 'BUYER',
    copy: (d) =>
      d.role === 'SELLER'
        ? { title: 'Has this order been delivered?', body: `${d.reference}: ${d.title} is past its agreed date. Mark it as delivered or cancel it.` }
        : { title: 'Has your order arrived?', body: `${d.reference}: ${d.title} is past its agreed date. Confirm the delivery if it arrived.` },
    ...byRole,
  }),
  SELL_MORE_ORDER_COMPLETED: kind<OrderData & { part: boolean; automatic: boolean; accepted: string }>({
    audience: 'SELLER',
    copy: (d) => ({
      title: d.part ? 'Part of a delivery was accepted' : 'Delivery confirmed',
      body: d.automatic ? `${d.reference}: ${d.title} was accepted automatically.` : `${d.other} accepted ${d.accepted} of ${d.title} (${d.reference}).`,
    }),
    ...sellerOrder,
  }),
  SELL_MORE_REJECTED_DELIVERY: kind<OrderData & { reason: string }>({
    audience: 'SELLER',
    copy: (d) => ({ title: 'Delivery rejected', body: `${d.other} rejected ${d.reference}: ${d.title}. Reason: ${d.reason}. No commission is charged.` }),
    ...sellerOrder,
  }),
  SELL_MORE_WHOLE_LOT_PRICE_NEEDED: kind<{ listingId: string; title: string; left: string }>({
    audience: 'SELLER',
    copy: (d) => ({ title: 'Price needed for what’s left', body: `Part of ${d.title} sold. Set a new whole-lot price for the remaining ${d.left}.` }),
    ...sellerListing,
  }),
  SELL_MORE_LISTING_ENDED: kind<{ listingId: string; title: string; left: string | null; removedFor?: string }>({
    audience: 'SELLER',
    copy: (d) => (d.removedFor ? { title: 'Listing removed by Saveful', body: `${d.title} is no longer on sale. Reason: ${d.removedFor}` } : { title: 'Listing ended', body: d.left ? `${d.title} has ended with ${d.left} left. Choose what to do with it.` : `${d.title} has ended. Everything sold.` }),
    ...sellerListing,
  }),
  SELL_MORE_CHARGE_FAILED: kind<{ amount: string; last: boolean }>({
    audience: 'HEAD_OFFICE',
    locked: true,
    copy: (d) => ({
      title: 'A Saveful fee couldn’t be paid',
      body: d.last ? `We couldn’t take ${d.amount} from your saved card. Pay it now to keep selling.` : `We couldn’t take ${d.amount} from your saved card. We’ll try again; you can also change the card.`,
    }),
    app: () => 'fees',
    portal: () => '/business/sell-more/fees',
  }),
  SELL_MORE_LISTINGS_PAUSED: kind<{ count: number }>({
    audience: 'HEAD_OFFICE',
    locked: true,
    copy: (d) => ({ title: 'Your listings are paused', body: `${d.count === 1 ? '1 listing is' : `${d.count} listings are`} paused until the overdue Saveful fee is paid.` }),
    app: () => 'fees',
    portal: () => '/business/sell-more/fees',
  }),
  SELL_MORE_RECALL: kind<{ recallId: string; product: string; batch: string; seller: string; instructions: string; reminder?: boolean; update?: string }>({
    audience: 'BUYER',
    locked: true,
    copy: (d) => ({
      title: d.update ? `Recall update: ${d.product}` : d.reminder ? `Please confirm: recall of ${d.product}` : `Recall: ${d.product}, batch ${d.batch}`,
      body: d.update ?? `${d.seller} has recalled ${d.product}, batch ${d.batch}. ${d.instructions}`,
    }),
    app: (d) => `recalls/${d.recallId}`,
    portal: (d) => `/business/sell-more/recalls?recall=${d.recallId}`,
  }),
  SELL_MORE_SAVED_SEARCH: kind<{ searchId: string; name: string; count: number; listingId: string }>({
    audience: 'BUYER',
    copy: (d) => ({ title: `New stock for “${d.name}”`, body: d.count === 1 ? '1 new listing matches your saved search.' : `${d.count} new listings match your saved search.` }),
    app: (d) => `market/${d.listingId}`,
    portal: () => '/business/sell-more/saved-searches',
  }),
} as const;

export type SellMoreNoticeType = keyof typeof NOTICE_KINDS;
export type NoticeData<T extends SellMoreNoticeType> = Parameters<(typeof NOTICE_KINDS)[T]['copy']>[0];
export type NoticeAudience = Audience;

export const SELL_MORE_NOTICE_TYPES = Object.keys(NOTICE_KINDS) as SellMoreNoticeType[];
export const LOCKED_NOTICE_TYPES = SELL_MORE_NOTICE_TYPES.filter((t) => 'locked' in NOTICE_KINDS[t]);

/** Names in the notification settings. */
export const NOTICE_LABELS: Record<SellMoreNoticeType, string> = {
  SELL_MORE_APPROVED: 'Application approved',
  SELL_MORE_REJECTED: 'Application needs changes',
  SELL_MORE_SUSPENDED: 'Sell More paused for your business',
  SELL_MORE_ORDER_REQUESTED: 'New orders to confirm',
  SELL_MORE_ORDER_CONFIRMED: 'Orders confirmed',
  SELL_MORE_ORDER_DECLINED: 'Orders declined',
  SELL_MORE_ORDER_EXPIRED: 'Order requests expired',
  SELL_MORE_ORDER_CANCELLED: 'Orders cancelled',
  SELL_MORE_OFFER_RECEIVED: 'New offers',
  SELL_MORE_OFFER_COUNTERED: 'New prices on offers',
  SELL_MORE_OFFER_ACCEPTED: 'Offers accepted',
  SELL_MORE_OFFER_DECLINED: 'Offers declined',
  SELL_MORE_OFFER_EXPIRED: 'Offers expired',
  SELL_MORE_MESSAGE: 'Messages',
  SELL_MORE_INVOICE_ADDED: 'Invoices added',
  SELL_MORE_DISPATCHED: 'Orders on their way',
  SELL_MORE_DELIVERED: 'Deliveries to check',
  SELL_MORE_CONFIRM_REMINDER: 'Reminders to confirm a delivery',
  SELL_MORE_DELIVERY_OVERDUE: 'Deliveries past their date',
  SELL_MORE_ORDER_COMPLETED: 'Deliveries confirmed',
  SELL_MORE_REJECTED_DELIVERY: 'Deliveries rejected',
  SELL_MORE_WHOLE_LOT_PRICE_NEEDED: 'Whole-lot price needed',
  SELL_MORE_LISTING_ENDED: 'Listings ended',
  SELL_MORE_CHARGE_FAILED: 'Fee payments that failed',
  SELL_MORE_LISTINGS_PAUSED: 'Listings paused for an unpaid fee',
  SELL_MORE_RECALL: 'Recalls',
  SELL_MORE_SAVED_SEARCH: 'New stock for saved searches',
};
