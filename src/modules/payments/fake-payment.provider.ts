import { NotFoundException } from '@nestjs/common';
import { PaymentProviderKey } from '@prisma/client';
import {
  AccountLink,
  CardDetails,
  ConnectedAccountState,
  CreateConnectedAccountInput,
  CreatePaymentInput,
  CreateTransferInput,
  PaymentInfo,
  PaymentProvider,
  PaymentSettlement,
  RefundInfo,
  RefundInput,
  ReverseTransferInput,
  ChargeSavedMethodInput,
  BalanceTxnInfo,
  DisputeInfo,
  SavedMethodChargeInfo,
  ServiceInvoiceInfo,
  ServiceInvoiceInput,
} from './payment-provider.interface';

/** Fake fee per TESTING §1: 1.75% + 30c, rounded half up. */
export function fakeFeeMinor(amountMinor: number): number {
  return Math.floor((amountMinor * 175 + 5_000) / 10_000) + 30;
}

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
  readonly refunds = new Map<string, RefundInput & { id: string; status: string; failureReason: string | null; amountMinor: number }>();
  /** Status new refunds get (specs set 'pending' to drive the webhook path). */
  refundStatus: 'succeeded' | 'pending' | 'failed' = 'succeeded';
  /** Set to make refundPayment throw (provider outage). */
  failRefunds = false;
  readonly reversals = new Map<string, ReverseTransferInput & { id: string }>();
  /** S9b off-session business charges; `savedMethodOutcome` decides the next one. */
  readonly savedMethodCharges = new Map<string, ChargeSavedMethodInput & SavedMethodChargeInfo & { id: string }>();
  private readonly savedMethodChargesByKey = new Map<string, string>();
  savedMethodOutcome: 'succeeded' | 'processing' | 'declined' = 'succeeded';
  /** Sell More fee invoices; `serviceInvoiceOutcome` decides the next payment. */
  readonly serviceInvoices = new Map<string, ServiceInvoiceInfo & { input: ServiceInvoiceInput; payments: number; creditedMinor: number; notes: Map<string, { id: string; amountMinor: number; taxMinor: number }> }>();
  private readonly serviceInvoiceKeys = new Set<string>();
  serviceInvoiceOutcome: 'succeeded' | 'processing' | 'declined' = 'succeeded';
  failInvoices = false;
  /** The next payment goes through, but the answer is lost. */
  crashAfterPayment = false;
  /** S9c disputes, and the platform balance log specs build with {@link fakeRecordBalance} (or edit directly). */
  readonly disputes = new Map<string, DisputeInfo>();
  balanceTxns: BalanceTxnInfo[] = [];
  private readonly balanced = new Set<string>();
  private readonly reversalsByKey = new Map<string, string>();
  private readonly refundsByKey = new Map<string, string>();
  /** Saved cards per consumer customer. */
  readonly customerCards = new Map<string, string[]>();
  readonly transfers = new Map<string, CreateTransferInput & { id: string }>();
  private readonly transfersByKey = new Map<string, string>();
  /** Number of createTransfer calls to fail before succeeding (provider error). */
  failTransfers = 0;
  transferCalls = 0;
  readonly payouts = new Map<string, { accountId: string; transferIds: string[] }>();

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

  getPaymentSettlement(paymentId: string): Promise<PaymentSettlement> {
    const p = this.payments.get(paymentId);
    if (!p) return Promise.reject(new NotFoundException(`No such payment: ${paymentId}`));
    if (p.status !== 'succeeded') return Promise.resolve({ chargeId: null, balanceTxnId: null, feeMinor: null });
    const n = paymentId.replace('pi_fake_', '');
    return Promise.resolve({ chargeId: `ch_fake_${n}`, balanceTxnId: `txn_fake_${n}`, feeMinor: fakeFeeMinor(p.amountMinor) });
  }

  cancelPayment(paymentId: string): Promise<PaymentInfo> {
    const p = this.payments.get(paymentId);
    if (!p) return Promise.reject(new NotFoundException(`No such payment: ${paymentId}`));
    if (p.status === 'succeeded') return Promise.reject(new Error(`fake provider: ${paymentId} already succeeded`));
    p.status = 'canceled';
    return this.getPayment(paymentId);
  }

  refundPayment(input: RefundInput): Promise<RefundInfo> {
    if (this.failRefunds) return Promise.reject(new Error('fake provider: refund failed'));
    const existing = this.refundsByKey.get(input.idempotencyKey);
    if (existing) return this.getRefund(existing);
    const p = this.payments.get(input.paymentId);
    if (!p || p.status !== 'succeeded') return Promise.reject(new Error(`fake provider: ${input.paymentId} cannot be refunded`));
    const id = `re_fake_${++this.seq}`;
    const amountMinor = input.amountMinor ?? p.amountMinor;
    this.refunds.set(id, { ...input, id, amountMinor, status: this.refundStatus, failureReason: this.refundStatus === 'failed' ? 'unknown' : null });
    this.refundsByKey.set(input.idempotencyKey, id);
    return this.getRefund(id);
  }

  getRefund(refundId: string): Promise<RefundInfo> {
    const r = this.refunds.get(refundId);
    if (!r) return Promise.reject(new NotFoundException(`No such refund: ${refundId}`));
    return Promise.resolve({ id: r.id, status: r.status, amountMinor: r.amountMinor, failureReason: r.failureReason });
  }

  reverseTransfer(input: ReverseTransferInput): Promise<string> {
    const existing = this.reversalsByKey.get(input.idempotencyKey);
    if (existing) return Promise.resolve(existing);
    const transfer = this.transfers.get(input.transferId);
    if (!transfer) return Promise.reject(new Error(`fake provider: no transfer ${input.transferId}`));
    // Like Stripe: never more than the transfer still holds.
    const reversed = [...this.reversals.values()].filter((r) => r.transferId === input.transferId).reduce((sum, r) => sum + r.amountMinor, 0);
    if (reversed + input.amountMinor > transfer.amountMinor) {
      return Promise.reject(Object.assign(new Error('fake provider: reversal exceeds the transfer'), { code: 'amount_too_large' }));
    }
    const id = `trr_fake_${++this.seq}`;
    this.reversals.set(id, { ...input, id });
    this.reversalsByKey.set(input.idempotencyKey, id);
    return Promise.resolve(id);
  }

  listCustomerCards(customerId: string): Promise<CardDetails[]> {
    const ids = this.customerCards.get(customerId) ?? [];
    return Promise.all(ids.filter((id) => this.cards.get(id)?.detached === false).map((id) => this.getCard(id)));
  }

  createTransfer(input: CreateTransferInput): Promise<string> {
    this.transferCalls++;
    if (this.failTransfers > 0) {
      this.failTransfers--;
      return Promise.reject(Object.assign(new Error('fake provider: transfer failed'), { code: 'fake_transfer_failed' }));
    }
    const existing = this.transfersByKey.get(input.idempotencyKey);
    if (existing) return Promise.resolve(existing);
    const id = `tr_fake_${++this.seq}`;
    this.transfers.set(id, { ...input, id });
    this.transfersByKey.set(input.idempotencyKey, id);
    return Promise.resolve(id);
  }

  listPayoutTransferIds(accountId: string, payoutId: string): Promise<string[]> {
    const p = this.payouts.get(payoutId);
    return Promise.resolve(p && p.accountId === accountId ? [...p.transferIds] : []);
  }

  chargeSavedMethod(input: ChargeSavedMethodInput): Promise<SavedMethodChargeInfo> {
    const existing = this.savedMethodChargesByKey.get(input.idempotencyKey);
    if (existing) return this.getSavedMethodCharge(existing);
    const id = `pi_fake_bc_${++this.seq}`;
    const declined = this.savedMethodOutcome === 'declined';
    this.savedMethodCharges.set(id, {
      ...input,
      id,
      status: declined ? 'requires_payment_method' : this.savedMethodOutcome,
      failureReason: declined ? 'card_declined' : null,
    });
    this.savedMethodChargesByKey.set(input.idempotencyKey, id);
    return this.getSavedMethodCharge(id);
  }

  getSavedMethodCharge(paymentId: string): Promise<SavedMethodChargeInfo> {
    const c = this.savedMethodCharges.get(paymentId);
    if (!c) return Promise.reject(new NotFoundException(`No such payment: ${paymentId}`));
    return Promise.resolve({ id: c.id, status: c.status, failureReason: c.failureReason });
  }

  // ─── Sell More fees (SM8) ──────────────────────────────────────────────────

  createServiceInvoice(input: ServiceInvoiceInput): Promise<ServiceInvoiceInfo> {
    if (this.failInvoices) return Promise.reject(new Error('fake provider: invoices unavailable'));
    const existing = [...this.serviceInvoices.values()].find((i) => i.input.key === input.key && i.status !== 'VOID');
    if (existing) return this.getServiceInvoice(existing.id);
    const id = `in_fake_${++this.seq}`;
    const amountMinor = input.lines.reduce((n, l) => n + l.amountMinor, 0);
    const taxMinor = input.lines.reduce((n, l) => n + Math.round((l.amountMinor * input.tax.rateBps) / 10_000), 0);
    this.serviceInvoices.set(id, { id, status: 'OPEN', failureReason: null, amountMinor, taxMinor, totalMinor: amountMinor + taxMinor, url: `https://invoice.fake.test/${id}`, input, payments: 0, creditedMinor: 0, notes: new Map() });
    return this.getServiceInvoice(id);
  }

  payServiceInvoice(invoiceId: string, _paymentMethodId: string, idempotencyKey: string): Promise<ServiceInvoiceInfo> {
    const i = this.serviceInvoices.get(invoiceId);
    if (!i) return Promise.reject(new NotFoundException(`No such invoice: ${invoiceId}`));
    if (i.status !== 'OPEN' || this.serviceInvoiceKeys.has(idempotencyKey)) return this.getServiceInvoice(invoiceId);
    this.serviceInvoiceKeys.add(idempotencyKey);
    if (this.serviceInvoiceOutcome === 'declined') return this.getServiceInvoice(invoiceId).then((info) => ({ ...info, failureReason: 'card_declined' }));
    i.status = this.serviceInvoiceOutcome === 'processing' ? 'PROCESSING' : 'PAID';
    i.payments++;
    if (this.crashAfterPayment) {
      this.crashAfterPayment = false;
      return Promise.reject(new Error('fake provider: connection lost after the payment'));
    }
    return this.getServiceInvoice(invoiceId);
  }

  getServiceInvoice(invoiceId: string): Promise<ServiceInvoiceInfo> {
    const i = this.serviceInvoices.get(invoiceId);
    if (!i) return Promise.reject(new NotFoundException(`No such invoice: ${invoiceId}`));
    const { input: _input, payments: _payments, creditedMinor: _credited, notes: _notes, ...info } = i;
    return Promise.resolve(info);
  }

  voidServiceInvoice(invoiceId: string): Promise<void> {
    const i = this.serviceInvoices.get(invoiceId);
    if (i && i.status === 'OPEN') i.status = 'VOID';
    return Promise.resolve();
  }

  creditServiceInvoice(input: { invoiceId: string; amountMinor: number; tax: ServiceInvoiceInput['tax']; idempotencyKey: string }): Promise<{ id: string; amountMinor: number; taxMinor: number }> {
    const i = this.serviceInvoices.get(input.invoiceId);
    if (!i) return Promise.reject(new NotFoundException(`No such invoice: ${input.invoiceId}`));
    let note = i.notes.get(input.idempotencyKey);
    if (!note) {
      note = { id: `cn_fake_${input.idempotencyKey}`, amountMinor: input.amountMinor, taxMinor: Math.round((input.amountMinor * input.tax.rateBps) / 10_000) };
      i.notes.set(input.idempotencyKey, note);
      i.creditedMinor += note.amountMinor + note.taxMinor;
    }
    return Promise.resolve({ ...note });
  }

  getDispute(disputeId: string): Promise<DisputeInfo> {
    const d = this.disputes.get(disputeId);
    if (!d) return Promise.reject(new NotFoundException(`No such dispute: ${disputeId}`));
    return Promise.resolve({ ...d, balanceMoves: [...d.balanceMoves] });
  }

  listBalanceTransactions(from: Date, to: Date): Promise<BalanceTxnInfo[]> {
    return Promise.resolve(this.balanceTxns.filter((b) => b.createdAt >= from && b.createdAt < to).map((b) => ({ ...b })));
  }

  // ─── spec helpers ──────────────────────────────────────────────────────────

  /** A consumer disputes a succeeded payment: the amount and a dispute fee are withdrawn. */
  fakeOpenDispute(paymentId: string, opts: { amountMinor?: number; feeMinor?: number; status?: string; reason?: string; at?: Date } = {}): string {
    const p = this.payments.get(paymentId);
    if (!p) throw new Error(`Unknown fake payment ${paymentId}`);
    const id = `dp_fake_${++this.seq}`;
    const amountMinor = opts.amountMinor ?? p.amountMinor;
    this.disputes.set(id, {
      id,
      chargeId: `ch_fake_${paymentId.replace('pi_fake_', '')}`,
      paymentIntentId: paymentId,
      amountMinor,
      currency: p.currency,
      reason: opts.reason ?? 'fraudulent',
      status: opts.status ?? 'needs_response',
      createdAt: opts.at ?? new Date(),
      balanceMoves: [{ id: `txn_fake_dp_${++this.seq}`, amountMinor: -amountMinor, feeMinor: opts.feeMinor ?? 2500 }],
    });
    return id;
  }

  /** The dispute ends: `won` reinstates the amount (the fee is kept, as in AU). */
  fakeCloseDispute(disputeId: string, status: 'won' | 'lost' | 'warning_closed'): void {
    const d = this.disputes.get(disputeId);
    if (!d) throw new Error(`Unknown fake dispute ${disputeId}`);
    d.status = status;
    if (status === 'won') d.balanceMoves.push({ id: `txn_fake_dp_${++this.seq}`, amountMinor: d.amountMinor, feeMinor: 0 });
  }

  /** Writes the balance transactions of everything that moved money and is not in the log yet, dated `at`. */
  fakeRecordBalance(at: Date): void {
    const add = (key: string, b: Omit<BalanceTxnInfo, 'id' | 'createdAt'>) => {
      if (this.balanced.has(key)) return;
      this.balanced.add(key);
      this.balanceTxns.push({ id: `txn_fake_bal_${++this.seq}`, createdAt: at, ...b });
    };
    const none = { paymentIntentId: null, transferId: null, transferGroup: null };
    for (const p of this.payments.values()) {
      if (p.status !== 'succeeded') continue;
      add(`pay:${p.id}`, {
        ...none, kind: 'charge', type: 'charge', amountMinor: p.amountMinor, feeMinor: fakeFeeMinor(p.amountMinor), currency: p.currency,
        objectId: `ch_fake_${p.id.replace('pi_fake_', '')}`, paymentIntentId: p.id, transferGroup: p.input.reference,
      });
    }
    for (const c of this.savedMethodCharges.values()) {
      if (c.status !== 'succeeded') continue;
      add(`bc:${c.id}`, { ...none, kind: 'charge', type: 'charge', amountMinor: c.amountMinor, feeMinor: fakeFeeMinor(c.amountMinor), currency: c.currency, objectId: `ch_${c.id}`, paymentIntentId: c.id });
    }
    for (const r of this.refunds.values()) {
      if (r.status !== 'succeeded') continue;
      add(`re:${r.id}`, { ...none, kind: 'refund', type: 'refund', amountMinor: -r.amountMinor, feeMinor: 0, currency: this.payments.get(r.paymentId)?.currency ?? 'AUD', objectId: r.id, paymentIntentId: r.paymentId });
    }
    for (const tr of this.transfers.values()) {
      add(`tr:${tr.id}`, { ...none, kind: 'transfer', type: 'transfer', amountMinor: -tr.amountMinor, feeMinor: 0, currency: tr.currency, objectId: tr.id, transferGroup: tr.transferGroup });
    }
    for (const rv of this.reversals.values()) {
      const currency = this.transfers.get(rv.transferId)?.currency ?? 'AUD';
      add(`trr:${rv.id}`, { ...none, kind: 'transfer_reversal', type: 'transfer_refund', amountMinor: rv.amountMinor, feeMinor: 0, currency, objectId: rv.id, transferId: rv.transferId });
    }
    for (const d of this.disputes.values()) {
      for (const m of d.balanceMoves) {
        if (this.balanced.has(`dp:${m.id}`)) continue;
        this.balanced.add(`dp:${m.id}`);
        this.balanceTxns.push({ ...none, id: m.id, createdAt: at, kind: 'dispute', type: 'adjustment', amountMinor: m.amountMinor, feeMinor: m.feeMinor, currency: d.currency, objectId: d.id, paymentIntentId: d.paymentIntentId });
      }
    }
  }

  /** A processing direct debit settled (or failed). */
  fakeSetSavedMethodCharge(paymentId: string, status: 'succeeded' | 'requires_payment_method', failureReason: string | null = null): void {
    const c = this.savedMethodCharges.get(paymentId);
    if (!c) throw new Error(`Unknown fake business charge ${paymentId}`);
    c.status = status;
    c.failureReason = failureReason;
  }

  /** The app confirmed the payment and it succeeded (or failed); specs then send the webhook. */
  fakeSetPaymentStatus(paymentId: string, status: 'succeeded' | 'requires_payment_method' | 'canceled' | 'processing'): void {
    const p = this.payments.get(paymentId);
    if (!p) throw new Error(`Unknown fake payment ${paymentId}`);
    p.status = status;
  }

  /** A card saved on a consumer customer (setup_future_usage). */
  fakeAddCustomerCard(customerId: string, card: CardDetails): void {
    this.fakeAddCard(card);
    this.customerCards.set(customerId, [...(this.customerCards.get(customerId) ?? []), card.paymentMethodId]);
  }

  /** The provider settled a pending refund (specs then send `refund.updated`). */
  fakeSetRefundStatus(refundId: string, status: 'succeeded' | 'failed' | 'canceled', failureReason: string | null = null): void {
    const r = this.refunds.get(refundId);
    if (!r) throw new Error(`Unknown fake refund ${refundId}`);
    r.status = status;
    r.failureReason = failureReason;
  }

  /** A connected-account payout that includes these transfers; returns its id (specs then send the webhook). */
  fakeCreatePayout(accountId: string, transferIds: string[]): string {
    const id = `po_fake_${++this.seq}`;
    this.payouts.set(id, { accountId, transferIds });
    return id;
  }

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
    this.refunds.clear();
    this.refundsByKey.clear();
    this.customerCards.clear();
    this.transfers.clear();
    this.transfersByKey.clear();
    this.failTransfers = 0;
    this.transferCalls = 0;
    this.payouts.clear();
    this.refundStatus = 'succeeded';
    this.failRefunds = false;
    this.reversals.clear();
    this.reversalsByKey.clear();
    this.savedMethodCharges.clear();
    this.savedMethodChargesByKey.clear();
    this.savedMethodOutcome = 'succeeded';
    this.disputes.clear();
    this.balanceTxns = [];
    this.balanced.clear();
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
