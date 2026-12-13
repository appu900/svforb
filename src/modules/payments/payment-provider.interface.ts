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

/**
 * Payment provider abstraction (ARCHITECTURE §5, brief §22 "no single-provider dependency").
 * S4 covers connected accounts and the saved business payment method. S7–S9 add createPayment, refund, transfer,
 * reverseTransfer and customerSession for checkout, refunds and payouts.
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
}

/** Stripe-style account readiness (SPEC §4 step 2). */
export function isPayoutReady(state: Pick<ConnectedAccountState, 'chargesEnabled' | 'payoutsEnabled' | 'requirementsDue'>): boolean {
  return state.chargesEnabled && state.payoutsEnabled && state.requirementsDue.length === 0;
}
