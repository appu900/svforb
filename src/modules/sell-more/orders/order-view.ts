import { Prisma, SellMoreChargeStatus, SellMoreDeliveryMethod, SellMoreDocumentPurpose, SellMoreFreightPayer, SellMoreOrderStatus, SellMoreSide } from '@prisma/client';
import { kgNumber, orderedQuantity, quantity, unitsPer, weightKg } from '../common/packaging';
import { dateOnly, dayMonth, foodDateLabel, money } from '../common/views';
import { docView } from '../documents/documents.service';
import { clock, pickupLabel } from '../listings/listing-rules';
import { BusinessInfo, party } from '../market/party.service';
import { commissionOn, storedCommissionRule } from '../settings/fee-terms';
import { sellerPartyOf } from './order-lifecycle.service';
import { orderActions, orderStatusLabel } from './order-machine';

const S = SellMoreOrderStatus;

export const ORDER_INCLUDE = {
  listing: { select: { publicId: true, marketCode: true, loadingNotes: true, pickupDays: true, pickupFrom: true, pickupTo: true, product: { select: { publicId: true } } } },
  sellerSite: { select: { name: true, organisationName: true, address: true, state: true } },
  buyerSite: { select: { name: true, organisationName: true, address: true, state: true } },
  thread: { select: { publicId: true } },
  documents: { where: { status: 'READY' }, orderBy: { id: 'asc' } },
  charges: { where: { kind: 'COMMISSION' }, select: { status: true, amountMinor: true } },
  recallRecipients: { orderBy: { id: 'desc' }, select: { acknowledgedAt: true, recall: { select: { publicId: true } } } },
} satisfies Prisma.SellMoreOrderInclude;
export type OrderRow = Prisma.SellMoreOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

export interface Contact {
  name: string | null;
  phone: string | null;
  email: string | null;
}

export interface OrderContext {
  side: SellMoreSide;
  /** The person may act for this side (not view-only, has the permission) */
  mayAct: boolean;
  /** Head office or a site admin (SPEC §2) */
  mayRecall: boolean;
  other: BusinessInfo | undefined;
  /** Shared once the order is confirmed */
  contact?: Contact | null;
  lotDocuments?: { publicId: string; kind: Parameters<typeof docView>[0]['kind'] }[];
  now: Date;
  confirmBusinessDays: number;
  invoicedMonthly: boolean;
}

const at = (d: Date, tz: string): string => {
  const text = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }).format(d);
  return text.replace(/\u202f/g, ' ');
};
const day = (d: Date, tz: string): string => new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', timeZone: tz }).format(d);

/** "16 Dec, 8 am to 10 am"; null until a day is agreed. */
export function agreedText(o: Pick<OrderRow, 'agreedFor' | 'agreedFrom' | 'agreedTo'>): string | null {
  if (!o.agreedFor) return null;
  return o.agreedFrom && o.agreedTo ? `${dayMonth(o.agreedFor)}, ${clock(o.agreedFrom)} to ${clock(o.agreedTo)}` : dayMonth(o.agreedFor);
}

const PAYS: Record<SellMoreFreightPayer, string> = { BUYER: 'buyer pays', SELLER: 'seller pays', AGREE_PER_ORDER: 'cost agreed between you' };

function freight(o: OrderRow): string {
  if (o.deliveryMethod === SellMoreDeliveryMethod.BUYER_COLLECTS) return 'Buyer collects';
  return `${o.deliveryMethod === SellMoreDeliveryMethod.SELLER_DELIVERS ? 'Seller delivers' : 'Third-party freight'} (${PAYS[o.freightPaidBy]})`;
}

type Step = { key: 'CONFIRMED' | 'INVOICED' | 'READY' | 'DELIVERED' | 'BUYER_CONFIRMED'; state: 'DONE' | 'CURRENT' | 'TO_DO'; title: string; detail: string | null };

/** The five steps of M10, with the same words for both sides where they can be the same. */
function steps(o: OrderRow, x: OrderContext): Step[] {
  const seller = x.side === SellMoreSide.SELLER;
  const tz = seller ? o.sellerTimezone : o.buyerTimezone;
  const collects = o.deliveryMethod === SellMoreDeliveryMethod.BUYER_COLLECTS;
  const settled = o.status === S.COMPLETED || o.status === S.REJECTED;
  const list: { key: Step['key']; done: boolean; title: string; detail: string | null }[] = [
    {
      key: 'CONFIRMED',
      done: o.confirmedAt !== null,
      title: 'Order confirmed',
      detail: o.confirmedAt ? `${o.offerId ? 'Agreed' : seller ? 'You confirmed' : 'The seller confirmed'} on ${at(o.confirmedAt, tz)}` : seller ? 'Confirm the order to continue' : 'Waiting for the seller',
    },
    {
      key: 'INVOICED',
      done: o.invoicedAt !== null,
      title: 'Invoice sent',
      detail: o.invoiceNumber ? [o.invoiceNumber, o.invoiceTerms].filter(Boolean).join(' · ') : seller ? 'Upload your invoice; the buyer pays you directly' : 'The seller invoices you directly',
    },
    {
      key: 'READY',
      done: o.dispatchedAt !== null || o.deliveredAt !== null,
      title: collects ? 'Ready for collection' : 'Dispatched',
      detail: o.dispatchedAt
        ? [`On its way since ${at(o.dispatchedAt, tz)}`, o.carrier, o.tracking].filter(Boolean).join(' · ')
        : seller
          ? 'Mark when the buyer collects or it’s dispatched'
          : (agreedText(o) ?? 'The seller will agree a day with you'),
    },
    { key: 'DELIVERED', done: o.deliveredAt !== null, title: collects ? 'Collected' : 'Delivered', detail: o.deliveredAt ? at(o.deliveredAt, tz) : null },
    {
      key: 'BUYER_CONFIRMED',
      done: settled,
      title: o.status === S.REJECTED ? 'Delivery rejected' : seller ? 'Buyer confirms' : 'You confirm what arrived',
      detail: settled
        ? o.autoConfirmed
          ? `Confirmed automatically on ${at(o.closedAt ?? x.now, tz)}`
          : (o.closedAt ? at(o.closedAt, tz) : null)
        : o.autoConfirmAt && !o.autoConfirmStoppedAt
          ? `Or automatically on ${day(o.autoConfirmAt, o.buyerTimezone)}`
          : o.autoConfirmStoppedAt
            ? 'Automatic confirmation is stopped because of a recall'
            : `Or automatically after ${x.confirmBusinessDays} business days`,
    },
  ];
  const dead = ([S.DECLINED, S.EXPIRED, S.CANCELLED] as SellMoreOrderStatus[]).includes(o.status);
  // The invoice is optional, so the current step is the first one still open after the last one done.
  const last = list.reduce((n, s, i) => (s.done && s.key !== 'INVOICED' ? i : n), -1);
  const current = dead || settled ? -1 : list.findIndex((s, i) => !s.done && i > last);
  return list.map((s, i) => ({ key: s.key, title: s.title, detail: s.detail || null, state: s.done ? 'DONE' : i === current ? 'CURRENT' : 'TO_DO' }));
}

/** Commission of an order: what was charged for the accepted goods, what it would be, or nothing once it is off. */
export function commissionMinorOf(o: Pick<OrderRow, 'status' | 'commissionMinor' | 'commissionRule' | 'goodsMinor'>): number {
  if (([S.DECLINED, S.EXPIRED, S.CANCELLED, S.REJECTED] as SellMoreOrderStatus[]).includes(o.status)) return 0;
  return o.commissionMinor ?? commissionOn(storedCommissionRule(o.commissionRule), o.goodsMinor);
}

function commission(o: OrderRow, x: OrderContext) {
  if (x.side !== SellMoreSide.SELLER) return null;
  const dead = ([S.DECLINED, S.EXPIRED, S.CANCELLED, S.REJECTED] as SellMoreOrderStatus[]).includes(o.status);
  const amountMinor = commissionMinorOf(o);
  const text = money(amountMinor, o.currency).replace(/^([^.]*)$/, '$1.00');
  const charge = o.charges[0]?.status;
  if (dead) return { amountMinor, state: 'NONE' as const, text: 'No commission is charged for this order.' };
  if (o.status === S.COMPLETED && (amountMinor === 0 || charge === SellMoreChargeStatus.WAIVED)) return { amountMinor, state: 'NONE' as const, text: 'No commission is charged for this order.' };
  if (charge === SellMoreChargeStatus.PAID) return { amountMinor, state: 'CHARGED' as const, text: `Commission ${text} + GST was charged to your saved card.` };
  if (charge === SellMoreChargeStatus.RETRYING || charge === SellMoreChargeStatus.FAILED) return { amountMinor, state: 'FAILED' as const, text: `We couldn’t charge the commission of ${text} to your saved card. Check your card under Fees.` };
  const where = x.invoicedMonthly || charge === SellMoreChargeStatus.INVOICED ? 'added to your monthly invoice' : 'charged to your saved card';
  return { amountMinor, state: 'EXPECTED' as const, text: o.status === S.COMPLETED ? `Commission ${text} is being ${where}.` : `Commission ${text} will be ${where} when the buyer confirms delivery.` };
}

export function orderView(o: OrderRow, x: OrderContext) {
  const seller = x.side === SellMoreSide.SELLER;
  const tz = seller ? o.sellerTimezone : o.buyerTimezone;
  const known = o.confirmedAt !== null;
  const invoice = o.documents.find((d) => d.id === o.invoiceDocumentId);
  const part = o.status === S.COMPLETED && (o.notAcceptedUnits ?? 0) > 0;
  // Asked in cartons, or in single products when the order doesn't divide into full cartons (M15).
  const receiveFormat = o.unitsPerCarton && o.units % o.unitsPerCarton === 0 ? ('CARTON' as const) : ('UNIT' as const);
  const receiveSize = unitsPer(receiveFormat, o) ?? 1;
  const recall = o.recallRecipients[0];
  const accepted = o.acceptedUnits ?? null;
  const actions = x.mayAct
    ? orderActions({ status: o.status, deliveryMethod: o.deliveryMethod, notAcceptedUnits: o.notAcceptedUnits, returnsRecordedAt: o.returnsRecordedAt, confirmedAt: o.confirmedAt, expiresAt: o.expiresAt, recallOpen: Boolean(recall && !recall.acknowledgedAt) }, x.side, x.now).filter((a) => a !== 'RECALL' || x.mayRecall)
    : [];
  return {
    id: o.publicId,
    reference: o.reference,
    version: o.version,
    role: x.side,
    listingId: seller || !([S.COMPLETED, S.REJECTED] as SellMoreOrderStatus[]).includes(o.status) ? o.listing.publicId : null,
    // Only for the seller: it could link two listings of a hidden seller.
    productId: seller ? o.listing.product.publicId : null,
    status: o.status,
    statusLabel: orderStatusLabel(o.status, part),
    other: seller ? party(x.other, o.buyerSite) : sellerPartyOf(o, x.other, o.sellerSite),
    contact: known ? (x.contact ?? null) : null,
    title: o.title,
    batchNumber: seller || known ? o.batchNumber : null,
    foodDateLabel: foodDateLabel(o.foodDateType, o.foodDate, true),
    imageUrl: o.imageUrl,
    quantity: orderedQuantity(o.format, o.quantity, o.units, o),
    weightKg: kgNumber(weightKg(o.units, o.netWeightKg)),
    format: o.format,
    formatQuantity: o.quantity,
    unitPriceMinor: o.unitPriceMinor,
    money: { goodsMinor: o.goodsMinor, taxMinor: o.taxMinor, totalMinor: o.goodsMinor + o.taxMinor, currency: o.currency },
    deliveryMethod: o.deliveryMethod,
    deliveryText: agreedText(o) ?? 'To be agreed',
    freightText: freight(o),
    agreedFor: dateOnly(o.agreedFor),
    agreedFrom: o.agreedFrom,
    agreedTo: o.agreedTo,
    pickup:
      known && o.deliveryMethod === SellMoreDeliveryMethod.BUYER_COLLECTS
        ? { siteName: o.sellerSite.name ?? o.sellerSite.organisationName, address: o.sellerSite.address, times: pickupLabel(o.listing.pickupDays, o.listing.pickupFrom, o.listing.pickupTo), loadingNotes: o.listing.loadingNotes }
        : null,
    deliverTo: known && o.deliveryMethod !== SellMoreDeliveryMethod.BUYER_COLLECTS ? { siteName: o.buyerSite.name ?? o.buyerSite.organisationName, address: o.buyerSite.address } : null,
    carrier: o.carrier,
    tracking: o.tracking,
    resaleLimits: o.resaleLimits,
    note: o.note,
    steps: steps(o, x),
    invoice: o.invoiceNumber ? { number: o.invoiceNumber, terms: o.invoiceTerms ?? '', documentId: invoice?.publicId ?? null } : null,
    commission: commission(o, x),
    receive: { format: receiveFormat, orderedQuantity: o.units / receiveSize, pricePerFormatMinor: o.unitPriceMinor && o.units ? Math.round((o.goodsMinor * receiveSize) / o.units) : 0 },
    delivery:
      accepted === null
        ? null
        : {
            acceptedUnits: accepted,
            notAcceptedUnits: o.notAcceptedUnits ?? 0,
            accepted: quantity(accepted, o),
            notAccepted: quantity(o.notAcceptedUnits ?? 0, o),
            acceptedMinor: o.acceptedMinor ?? 0,
            reason: o.deliveryReason,
            details: o.deliveryDetails,
            photos: o.documents.filter((d) => d.purpose === SellMoreDocumentPurpose.DELIVERY_PHOTO).map((d) => docView(d)),
            automatic: o.autoConfirmed,
            returnedUnits: o.returnedUnits,
          },
    documents: known ? (x.lotDocuments ?? []).map((d) => docView(d)) : [],
    closeReason: o.closeReason,
    closedBy: o.closedBySide,
    deadline: o.status === S.REQUESTED && o.expiresAt ? { at: o.expiresAt.toISOString(), secondsLeft: Math.max(0, Math.floor((o.expiresAt.getTime() - x.now.getTime()) / 1000)) } : null,
    autoConfirmsAt: o.status === S.DELIVERED && !o.autoConfirmStoppedAt ? (o.autoConfirmAt?.toISOString() ?? null) : null,
    threadId: o.thread?.publicId ?? null,
    recallId: recall?.recall.publicId ?? null,
    createdAt: o.createdAt.toISOString(),
    completedAt: o.completedAt?.toISOString() ?? null,
    currency: o.currency,
    siteTimezone: tz,
    actions,
  };
}
