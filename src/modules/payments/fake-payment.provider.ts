import { NotFoundException } from '@nestjs/common';
import { PaymentProviderKey } from '@prisma/client';
import {
  AccountLink,
  CardDetails,
  ConnectedAccountState,
  CreateConnectedAccountInput,
  CreatePaymentInput,
  PaymentInfo,
  PaymentProvider,
} from './payment-provider.interface';

/**
 * In-memory provider for local runs and specs (PAYMENTS_PROVIDER=fake). Never allowed in production.
 * Specs drive it with the `fake*` helpers, e.g. finishing onboarding, then send a signed webhook.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly key = PaymentProviderKey.FAKE;

  private seq = 0;
  readonly accounts = new Map<string, ConnectedAccountState & { country: string; organisationId: number }>();
  private readonly accountsByKey = new Map<string, string>();
  readonly customers = new Map<string, { organisationId: number; defaultPaymentMethodId: string | null }>();
  readonly setupIntents = new Map<string, { customerId: string; organisationId: number }>();
  readonly cards = new Map<string, CardDetails & { detached: boolean }>();
  readonly consumerCustomers = new Map<string, string>();
  readonly payments = new Map<string, PaymentInfo & { input: CreatePaymentInput }>();
  private readonly paymentsByKey = new Map<string, string>();
  ephemeralKeys = 0;
  /** Set to make createPayment throw (provider outage). */
  failPayments = false;

  createConnectedAccount(input: CreateConnectedAccountInput): Promise<ConnectedAccountState> {
    const existing = this.accountsByKey.get(input.idempotencyKey);
    if (existing) return Promise.resolve(this.snapshot(existing));
    const accountId = `acct_fake_${++this.seq}`;
    this.accounts.set(accountId, {
      accountId,
      country: input.country,
      organisationId: input.organisationId,
      chargesEnabled: false,
      payoutsEnabled: false,
      detailsSubmitted: false,
      requirementsDue: ['business_profile.url', 'external_account', 'tos_acceptance.date'],
    });
    this.accountsByKey.set(input.idempotencyKey, accountId);
    return Promise.resolve(this.snapshot(accountId));
  }

  createAccountLink(accountId: string, returnUrl: string, refreshUrl: string): Promise<AccountLink> {
    this.snapshot(accountId);
    const q = new URLSearchParams({ account: accountId, return_url: returnUrl, refresh_url: refreshUrl });
    return Promise.resolve({
      url: `https://connect.fake.test/setup/e/${accountId}?${q.toString()}`,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    });
  }

  getConnectedAccount(accountId: string): Promise<ConnectedAccountState> {
    return Promise.resolve(this.snapshot(accountId));
  }

  createCustomer(input: { organisationId: number }): Promise<string> {
    const id = `cus_fake_${++this.seq}`;
    this.customers.set(id, { organisationId: input.organisationId, defaultPaymentMethodId: null });
    return Promise.resolve(id);
  }

  createSetupIntent(input: { customerId: string; organisationId: number }): Promise<{ id: string; clientSecret: string }> {
    const id = `seti_fake_${++this.seq}`;
    this.setupIntents.set(id, input);
    return Promise.resolve({ id, clientSecret: `${id}_secret_fake` });
  }

  getCard(paymentMethodId: string): Promise<CardDetails> {
    const card = this.cards.get(paymentMethodId);
    if (!card) throw new NotFoundException(`No such payment method: ${paymentMethodId}`);
    const { detached: _detached, ...details } = card;
    return Promise.resolve(details);
  }

  setDefaultPaymentMethod(customerId: string, paymentMethodId: string): Promise<void> {
    const customer = this.customers.get(customerId);
    if (customer) customer.defaultPaymentMethodId = paymentMethodId;
    return Promise.resolve();
  }

  detachPaymentMethod(paymentMethodId: string): Promise<void> {
    const card = this.cards.get(paymentMethodId);
    if (card) card.detached = true;
    return Promise.resolve();
  }

  createConsumerCustomer(input: { consumerRef: string; idempotencyKey: string }): Promise<string> {
    const existing = this.consumerCustomers.get(input.idempotencyKey);
    if (existing) return Promise.resolve(existing);
    const id = `cus_fake_${++this.seq}`;
    this.consumerCustomers.set(input.idempotencyKey, id);
    return Promise.resolve(id);
  }

  createPayment(input: CreatePaymentInput): Promise<PaymentInfo> {
    if (this.failPayments) return Promise.reject(new Error('fake provider: payments unavailable'));
    const existing = this.paymentsByKey.get(input.idempotencyKey);
    if (existing) return this.getPayment(existing);
    const id = `pi_fake_${++this.seq}`;
    this.payments.set(id, {
      id,
      clientSecret: `${id}_secret_fake`,
      status: 'requires_payment_method',
      amountMinor: input.amountMinor,
      currency: input.currency,
      input,
    });
    this.paymentsByKey.set(input.idempotencyKey, id);
    return this.getPayment(id);
  }

  getPayment(paymentId: string): Promise<PaymentInfo> {
    const p = this.payments.get(paymentId);
    if (!p) return Promise.reject(new NotFoundException(`No such payment: ${paymentId}`));
    const { input: _input, ...info } = p;
    return Promise.resolve(info);
  }

  createEphemeralKey(customerId: string): Promise<string> {
    this.ephemeralKeys++;
    return Promise.resolve(`ek_fake_${customerId}_${this.ephemeralKeys}`);
  }

  // ─── spec helpers ──────────────────────────────────────────────────────────

  /** Changes what the provider reports for an account (e.g. onboarding finished, payouts lost). */
  fakeSetAccount(accountId: string, state: Partial<Omit<ConnectedAccountState, 'accountId'>>): void {
    const account = this.accounts.get(accountId);
    if (!account) throw new Error(`Unknown fake account ${accountId}`);
    Object.assign(account, state);
  }

  /** Onboarding completed: charges and payouts enabled, nothing due. */
  /** Forget everything (tests: ids and idempotency keys restart after each truncate). */
  fakeReset(): void {
    this.seq = 0;
    this.accounts.clear();
    this.accountsByKey.clear();
    this.customers.clear();
    this.setupIntents.clear();
    this.cards.clear();
    this.consumerCustomers.clear();
    this.payments.clear();
    this.paymentsByKey.clear();
    this.ephemeralKeys = 0;
    this.failPayments = false;
  }

  fakeVerify(accountId: string): void {
    this.fakeSetAccount(accountId, { chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: [] });
  }

  /** A card the client "confirmed" on a SetupIntent. */
  fakeAddCard(card: CardDetails): void {
    this.cards.set(card.paymentMethodId, { ...card, detached: false });
  }

  private snapshot(accountId: string): ConnectedAccountState {
    const a = this.accounts.get(accountId);
    if (!a) throw new NotFoundException(`No such account: ${accountId}`);
    return {
      accountId: a.accountId,
      chargesEnabled: a.chargesEnabled,
      payoutsEnabled: a.payoutsEnabled,
      detailsSubmitted: a.detailsSubmitted,
      requirementsDue: [...a.requirementsDue],
    };
  }
}
