import { PaymentProviderKey } from '@prisma/client';

/** Nest injection token for the active PaymentProvider (chosen by PAYMENTS_PROVIDER). */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

/** A connected (payout) account as the provider reports it. */
export interface ConnectedAccountState {
  accountId: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  /** Requirement keys still due now, e.g. ["external_account"]. */
  requirementsDue: string[];
}

export interface CreateConnectedAccountInput {
  organisationId: number;
  /** ISO 3166-1 alpha-2, from the organisation's market (e.g. "AU"). */
  country: string;
  email?: string | null;
  /** Same key → same account; protects against double taps creating two accounts. */
  idempotencyKey: string;
}

export interface AccountLink {
  url: string;
  expiresAt: Date;
}

/** Display details of a saved method. Direct debit (e.g. au_becs_debit) has no expiry. */
export interface CardDetails {
  paymentMethodId: string;
  /** Card brand ("visa"), or the method type for non-cards ("au_becs_debit") */
  brand: string;
  last4: string;
  expMonth: number | null;
  expYear: number | null;
}

/** A consumer payment (Stripe PaymentIntent) as the provider reports it. */
export interface PaymentInfo {
  id: string;
  clientSecret: string;
  /** Provider status, e.g. "requires_payment_method", "succeeded", "canceled" */
  status: string;
  amountMinor: number;
  currency: string;
}

/** What the provider settled for a succeeded payment (ARCHITECTURE §5: the fee is read, never estimated). */
export interface PaymentSettlement {
  chargeId: string | null;
  balanceTxnId: string | null;
  /** Provider fee in minor units; null while the balance transaction is not available yet */
  feeMinor: number | null;
}

export interface RefundInput {
  paymentId: string;
  /** Minor units; the whole payment when omitted */
  amountMinor?: number;
  /** Same key → same refund (job retries never refund twice) */
  idempotencyKey: string;
  /** Recorded on the refund's metadata */
  reason: string;
}

/** Transfer of the business share to a connected account (ARCHITECTURE §5 separate charges and transfers). */
export interface CreateTransferInput {
  amountMinor: number;
  /** ISO 4217, upper case */
  currency: string;
  /** Connected account id */
  destination: string;
  /** The order's charge, so the transfer can run before the funds settle */
  sourceTransaction: string;
  /** Order reference (the payment's `transfer_group`) */
  transferGroup: string;
  /** Order public id (metadata `orderId`) */
  orderId: string;
  /** `payout:{orderId}`: the same key never transfers twice (R-PAY-01) */
  idempotencyKey: string;
}

/** A refund as the provider reports it. `status`: pending | succeeded | failed | canceled | requires_action. */
export interface RefundInfo {
  id: string;
  status: string;
  amountMinor: number;
  failureReason: string | null;
}

/** S9: takes (part of) a transfer back from the connected account (R-PAY-03). */
export interface ReverseTransferInput {
  transferId: string;
  amountMinor: number;
  /** `reversal:{refundId}`: the same key never reverses twice */
  idempotencyKey: string;
}

/** S9b (R-PAY-04): business charges unrecovered after 30 days, charged off-session to the saved method. */
export interface ChargeSavedMethodInput {
  customerId: string;
  paymentMethodId: string;
  amountMinor: number;
  /** ISO 4217, upper case */
  currency: string;
  organisationId: number;
  /** business_charge_collections.id, in metadata */
  collectionId: number;
  idempotencyKey: string;
}

/** Outcome of an off-session charge: `id` is null when the provider refused before creating a payment. */
export interface SavedMethodChargeInfo {
  id: string | null;
  /** succeeded | processing | requires_payment_method | requires_action | canceled | … */
  status: string;
  failureReason: string | null;
}

/** S9c: a balance movement the provider made for a dispute (withdrawal, reinstatement). Amounts signed as the provider gives them. */
export interface DisputeBalanceMove {
  id: string;
  amountMinor: number;
  feeMinor: number;
}

/** S9c (R-PAY-05): a dispute on a platform charge. */
export interface DisputeInfo {
  id: string;
  chargeId: string | null;
  paymentIntentId: string | null;
  amountMinor: number;
  currency: string;
  reason: string;
  /** warning_needs_response | warning_under_review | warning_closed | needs_response | under_review | won | lost */
  status: string;
  createdAt: Date;
  balanceMoves: DisputeBalanceMove[];
}

/** S9c (R-PAY-08): one platform balance transaction, normalised. Amounts signed as the provider gives them. */
export interface BalanceTxnInfo {
  id: string;
  kind: 'charge' | 'refund' | 'transfer' | 'transfer_reversal' | 'dispute' | 'other';
  /** The provider's own type (charge, payment, refund, transfer, transfer_refund, adjustment, …) */
  type: string;
  amountMinor: number;
  feeMinor: number;
  currency: string;
  createdAt: Date;
  /** charge / refund / transfer / reversal / dispute id */
  objectId: string | null;
  /** charges, refunds and disputes: the payment they belong to */
  paymentIntentId: string | null;
  /** reversals: the transfer reversed */
  transferId: string | null;
  /** charges and transfers */
  transferGroup: string | null;
}

export interface CreatePaymentInput {
  amountMinor: number;
  /** ISO 4217, upper case (e.g. "AUD") */
  currency: string;
  customerId: string;
  /** Order public id (metadata `orderId`) */
  orderId: string;
  /** Order reference, used as `transfer_group` for the later payout (ARCHITECTURE §5) */
  reference: string;
  /** "Save this card for next time" (off by default): only then `setup_future_usage` */
  saveCard: boolean;
  /** Same key → same payment, so a retried checkout never charges twice (R-ORD-07) */
  idempotencyKey: string;
}

/** Marks Sell More invoices, so plan billing and the Savers webhooks leave them alone. */
export const SELL_MORE_INVOICE_SOURCE = 'saveful-sell-more';

/** A fee Saveful charges a business (Sell More SM8), as one tax invoice. Amounts without tax; the provider adds it. */
export interface ServiceInvoiceInput {
  customerId: string;
  organisationId: number;
  currency: string;
  lines: { description: string; amountMinor: number }[];
  tax: { name: string; rateBps: number; marketCode: string };
  /** `CARD`: paid from the saved method with payServiceInvoice. `EMAIL`: sent to the customer, due in `dueDays`. */
  collect: { by: 'CARD' } | { by: 'EMAIL'; dueDays: number; email: string };
  /** Names this invoice for ever: asking again, even much later, returns the first one */
  key: string;
  /** Look for an invoice made by an earlier attempt from this moment on */
  since: Date;
}

export interface ServiceInvoiceInfo {
  id: string;
  status: 'OPEN' | 'PROCESSING' | 'PAID' | 'VOID';
  /** Set when a payment was just refused */
  failureReason: string | null;
  amountMinor: number;
  taxMinor: number;
  totalMinor: number;
  /** Tax invoice for the customer */
  url: string | null;
}

/**
 * Payment provider abstraction (ARCHITECTURE §5, brief §22 "no single-provider dependency").
 * S4 covers connected accounts and the saved business payment method. S7 adds consumer customers, payments and
 * ephemeral keys; S8–S9 add refund, transfer and reverseTransfer.
 */
export interface PaymentProvider {
  readonly key: PaymentProviderKey;

  /** Express connected account with the `transfers` capability and a daily payout schedule. */
  createConnectedAccount(input: CreateConnectedAccountInput): Promise<ConnectedAccountState>;
  /** Hosted onboarding link. Return/refresh URLs must be https. */
  createAccountLink(accountId: string, returnUrl: string, refreshUrl: string): Promise<AccountLink>;
  /** Current state (the source of truth when a webhook says the account changed). */
  getConnectedAccount(accountId: string): Promise<ConnectedAccountState>;

  /** Creates a customer for the organisation (when it has none yet). Returns the customer id. */
  createCustomer(input: { organisationId: number; name: string; email?: string | null }): Promise<string>;
  /** SetupIntent for saving a card / direct debit off-session on the customer. */
  createSetupIntent(input: { customerId: string; organisationId: number }): Promise<{ id: string; clientSecret: string }>;
  getCard(paymentMethodId: string): Promise<CardDetails>;
  /** Makes the method the customer's default for invoices and off-session charges. */
  setDefaultPaymentMethod(customerId: string, paymentMethodId: string): Promise<void>;
  detachPaymentMethod(paymentMethodId: string): Promise<void>;

  /** Customer for a consumer (R-ORD-09). Carries only the consumerRef: no name, email or phone (R-SEC-01). */
  createConsumerCustomer(input: { consumerRef: string; idempotencyKey: string }): Promise<string>;
  /** PaymentIntent on the platform account for an order (ARCHITECTURE §5 separate charges and transfers). */
  createPayment(input: CreatePaymentInput): Promise<PaymentInfo>;
  getPayment(paymentId: string): Promise<PaymentInfo>;
  /** Short-lived customer key for the app's payment SDK (CONTRACT §C checkout `ephemeralKeySecret`). */
  createEphemeralKey(customerId: string): Promise<string>;
  /** Charge, balance transaction and actual fee of a succeeded payment (S7b). */
  getPaymentSettlement(paymentId: string): Promise<PaymentSettlement>;
  /** Cancels an unpaid payment (reservation expiry). Rejects if it already succeeded. */
  cancelPayment(paymentId: string): Promise<PaymentInfo>;
  /** Refunds a succeeded payment (S7b stock gone; S9 refunds). The same key returns the first refund. */
  refundPayment(input: RefundInput): Promise<RefundInfo>;
  /** S9: current state of a refund (the `refund.updated` webhook re-reads it). */
  getRefund(refundId: string): Promise<RefundInfo>;
  /** The consumer's saved cards (R-ORD-09, CONTRACT §C payment-methods). */
  listCustomerCards(customerId: string): Promise<CardDetails[]>;
  /** S8b: transfers the business share; returns the transfer id. A key already used returns the first transfer. */
  createTransfer(input: CreateTransferInput): Promise<string>;
  /** S8b: transfer ids included in a connected account's payout (via the payout's balance transactions). */
  listPayoutTransferIds(accountId: string, payoutId: string): Promise<string[]>;
  /** S9: reverses part of a transfer; returns the reversal id. A key already used returns the first reversal. */
  reverseTransfer(input: ReverseTransferInput): Promise<string>;
  /** S9b: charges the business's saved method off-session. A card decline is returned, not thrown. */
  chargeSavedMethod(input: ChargeSavedMethodInput): Promise<SavedMethodChargeInfo>;
  /** S9b: re-reads such a charge (`processing` direct debits settle later). */
  getSavedMethodCharge(paymentId: string): Promise<SavedMethodChargeInfo>;
  /** S9c: re-reads a dispute (every `charge.dispute.*` webhook syncs from it). */
  getDispute(disputeId: string): Promise<DisputeInfo>;
  /** Sell More: makes and finalises an invoice. Never takes money. */
  createServiceInvoice(input: ServiceInvoiceInput): Promise<ServiceInvoiceInfo>;
  /** Takes the open amount from the saved method. A refusal is returned, not thrown; a paid invoice is returned as it is. */
  payServiceInvoice(invoiceId: string, paymentMethodId: string, idempotencyKey: string): Promise<ServiceInvoiceInfo>;
  getServiceInvoice(invoiceId: string): Promise<ServiceInvoiceInfo>;
  /** Cancels an invoice that has not been paid. */
  voidServiceInvoice(invoiceId: string): Promise<void>;
  /**
   * Credit note for part of an invoice, tax on top; a paid invoice is refunded. One note per `idempotencyKey`, however long
   * ago: returns what was really credited, which is the earlier amount when that note already exists.
   */
  creditServiceInvoice(input: { invoiceId: string; amountMinor: number; tax: ServiceInvoiceInput['tax']; description: string; idempotencyKey: string }): Promise<{ id: string; amountMinor: number; taxMinor: number }>;
  /** S9c: the platform's balance transactions created in [from, to), oldest first. */
  listBalanceTransactions(from: Date, to: Date): Promise<BalanceTxnInfo[]>;
}

/** Stripe-style account readiness (SPEC §4 step 2). */
export function isPayoutReady(state: Pick<ConnectedAccountState, 'chargesEnabled' | 'payoutsEnabled' | 'requirementsDue'>): boolean {
  return state.chargesEnabled && state.payoutsEnabled && state.requirementsDue.length === 0;
}
