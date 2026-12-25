import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentProviderKey } from '@prisma/client';
// `export =` module without esModuleInterop: import the CommonJS export directly (as billing's StripeService does).
// No esModuleInterop: a default import of stripe is undefined at runtime (see billing/services/stripe.service.ts).
// eslint-disable-next-line @typescript-eslint/no-require-imports
import Stripe = require('stripe');
import {
  AccountLink,
  BalanceTxnInfo,
  DisputeInfo,
  ChargeSavedMethodInput,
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
  SavedMethodChargeInfo,
  SELL_MORE_INVOICE_SOURCE,
  ServiceInvoiceInfo,
  ServiceInvoiceInput,
} from '../payment-provider.interface';
import { SAVERS_BUSINESS_PM_PURPOSE } from '../payments.constants';

/**
 * Stripe Connect Express provider (ARCHITECTURE §5). Uses the existing STRIPE_SECRET_KEY on the platform account.
 * The client is created lazily so the app boots without Stripe keys; only these calls fail (503).
 */
export class StripeConnectProvider implements PaymentProvider {
  readonly key = PaymentProviderKey.STRIPE;
  private readonly logger = new Logger(StripeConnectProvider.name);
  private client: Stripe | null = null;
  private readonly taxRates = new Map<string, string>();

  constructor(private readonly config: ConfigService) {}

  private get stripe(): Stripe {
    if (!this.client) {
      const key = this.config.get<string>('STRIPE_SECRET_KEY');
      if (!key) throw new ServiceUnavailableException('Payments are not configured. STRIPE_SECRET_KEY is missing.');
      this.client = new Stripe(key);
      this.logger.log('Stripe Connect client initialised');
    }
    return this.client;
  }

  async createConnectedAccount(input: CreateConnectedAccountInput): Promise<ConnectedAccountState> {
    // business_type is left for Stripe's hosted onboarding to collect: svforb does not know whether an
    // organisation is a company or a sole trader (no field on the verification record yet).
    const account = await this.stripe.accounts.create(
      {
        type: 'express',
        country: input.country,
        ...(input.email ? { email: input.email } : {}),
        capabilities: { transfers: { requested: true } },
        settings: { payouts: { schedule: { interval: 'daily' } } },
        metadata: { organisationId: String(input.organisationId), source: 'saveful-savers' },
      },
      { idempotencyKey: input.idempotencyKey },
    );
    return toState(account);
  }

  async createAccountLink(accountId: string, returnUrl: string, refreshUrl: string): Promise<AccountLink> {
    const link = await this.stripe.accountLinks.create({
      account: accountId,
      return_url: returnUrl,
      refresh_url: refreshUrl,
      type: 'account_onboarding',
    });
    return { url: link.url, expiresAt: new Date(link.expires_at * 1000) };
  }

  async getConnectedAccount(accountId: string): Promise<ConnectedAccountState> {
    return toState(await this.stripe.accounts.retrieve(accountId));
  }

  async createCustomer(input: { organisationId: number; name: string; email?: string | null }): Promise<string> {
    const customer = await this.stripe.customers.create(
      {
        name: input.name,
        ...(input.email ? { email: input.email } : {}),
        metadata: { organisationId: String(input.organisationId) },
      },
      { idempotencyKey: `savers-customer:${input.organisationId}` },
    );
    return customer.id;
  }

  async createSetupIntent(input: { customerId: string; organisationId: number }): Promise<{ id: string; clientSecret: string }> {
    const intent = await this.stripe.setupIntents.create({
      customer: input.customerId,
      usage: 'off_session',
      automatic_payment_methods: { enabled: true },
      metadata: { organisationId: String(input.organisationId), purpose: SAVERS_BUSINESS_PM_PURPOSE },
    });
    if (!intent.client_secret) throw new ServiceUnavailableException('Stripe returned no client secret');
    return { id: intent.id, clientSecret: intent.client_secret };
  }

  async getCard(paymentMethodId: string): Promise<CardDetails> {
    const pm = await this.stripe.paymentMethods.retrieve(paymentMethodId);
    if (pm.card) {
      return {
        paymentMethodId: pm.id,
        brand: pm.card.brand,
        last4: pm.card.last4,
        expMonth: pm.card.exp_month,
        expYear: pm.card.exp_year,
      };
    }
    return {
      paymentMethodId: pm.id,
      brand: pm.type,
      last4: pm.au_becs_debit?.last4 ?? '',
      expMonth: null,
      expYear: null,
    };
  }

  async setDefaultPaymentMethod(customerId: string, paymentMethodId: string): Promise<void> {
    await this.stripe.customers.update(customerId, { invoice_settings: { default_payment_method: paymentMethodId } });
  }

  async detachPaymentMethod(paymentMethodId: string): Promise<void> {
    await this.stripe.paymentMethods.detach(paymentMethodId);
  }

  async createConsumerCustomer(input: { consumerRef: string; idempotencyKey: string }): Promise<string> {
    const customer = await this.stripe.customers.create(
      { metadata: { consumerRef: input.consumerRef, source: 'saveful-savers' } },
      { idempotencyKey: input.idempotencyKey },
    );
    return customer.id;
  }

  async createPayment(input: CreatePaymentInput): Promise<PaymentInfo> {
    const intent = await this.stripe.paymentIntents.create(
      {
        amount: input.amountMinor,
        currency: input.currency.toLowerCase(),
        customer: input.customerId,
        automatic_payment_methods: { enabled: true },
        ...(input.saveCard ? { setup_future_usage: 'off_session' as const } : {}),
        transfer_group: input.reference,
        metadata: { orderId: input.orderId, reference: input.reference, source: 'saveful-savers' },
      },
      { idempotencyKey: input.idempotencyKey },
    );
    return toPayment(intent);
  }

  async getPayment(paymentId: string): Promise<PaymentInfo> {
    return toPayment(await this.stripe.paymentIntents.retrieve(paymentId));
  }

  async createEphemeralKey(customerId: string): Promise<string> {
    // Must match the API version the app's Stripe SDK expects (STRIPE_EPHEMERAL_KEY_API_VERSION, DEPLOYMENT.md).
    const apiVersion = this.config.get<string>('STRIPE_EPHEMERAL_KEY_API_VERSION') || Stripe.API_VERSION;
    const key = await this.stripe.ephemeralKeys.create({ customer: customerId }, { apiVersion });
    if (!key.secret) throw new ServiceUnavailableException('Stripe returned no ephemeral key secret');
    return key.secret;
  }

  async getPaymentSettlement(paymentId: string): Promise<PaymentSettlement> {
    const intent = await this.stripe.paymentIntents.retrieve(paymentId, { expand: ['latest_charge.balance_transaction'] });
    const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
    const txn = charge && typeof charge.balance_transaction === 'object' ? charge.balance_transaction : null;
    return {
      chargeId: charge?.id ?? (typeof intent.latest_charge === 'string' ? intent.latest_charge : null),
      balanceTxnId: txn?.id ?? (typeof charge?.balance_transaction === 'string' ? charge.balance_transaction : null),
      feeMinor: txn ? txn.fee : null,
    };
  }

  async cancelPayment(paymentId: string): Promise<PaymentInfo> {
    return toPayment(await this.stripe.paymentIntents.cancel(paymentId, { cancellation_reason: 'abandoned' }));
  }

  async refundPayment(input: RefundInput): Promise<RefundInfo> {
    const refund = await this.stripe.refunds.create(
      {
        payment_intent: input.paymentId,
        ...(input.amountMinor !== undefined ? { amount: input.amountMinor } : {}),
        metadata: { reason: input.reason, source: 'saveful-savers' },
      },
      { idempotencyKey: input.idempotencyKey },
    );
    return toRefund(refund);
  }

  async chargeSavedMethod(input: ChargeSavedMethodInput): Promise<SavedMethodChargeInfo> {
    try {
      const intent = await this.stripe.paymentIntents.create(
        {
          amount: input.amountMinor,
          currency: input.currency.toLowerCase(),
          customer: input.customerId,
          payment_method: input.paymentMethodId,
          off_session: true,
          confirm: true,
          description: 'Saveful Savers: processing fees on refunds your business caused',
          // Not 'saveful-savers': the order webhook routing must never see these.
          metadata: { source: 'saveful-savers-business-charge', organisationId: String(input.organisationId), collectionId: String(input.collectionId) },
        },
        { idempotencyKey: input.idempotencyKey },
      );
      return toSavedMethodCharge(intent);
    } catch (err) {
      // A declined or authentication-required off-session charge: Stripe throws, with the PaymentIntent attached.
      if (err instanceof Stripe.errors.StripeCardError) {
        const intent = (err.raw as { payment_intent?: Stripe.PaymentIntent } | undefined)?.payment_intent;
        return { id: intent?.id ?? null, status: intent?.status ?? 'requires_payment_method', failureReason: err.code ?? err.decline_code ?? 'card_error' };
      }
      throw err;
    }
  }

  async getSavedMethodCharge(paymentId: string): Promise<SavedMethodChargeInfo> {
    return toSavedMethodCharge(await this.stripe.paymentIntents.retrieve(paymentId));
  }

  // ─── Sell More fees (SM8) ──────────────────────────────────────────────────

  async createServiceInvoice(input: ServiceInvoiceInput): Promise<ServiceInvoiceInfo> {
    // Stripe forgets idempotency keys after a day, so an earlier attempt is looked up by its own key first.
    let invoice = await this.findServiceInvoice(input);
    const taxRate = await this.serviceTaxRate(input.tax);
    if (!invoice) {
      if (input.collect.by === 'EMAIL') {
        const customer = await this.stripe.customers.retrieve(input.customerId);
        // Stripe can't send an invoice to a customer without an address.
        if (!customer.deleted && !customer.email) await this.stripe.customers.update(input.customerId, { email: input.collect.email });
      }
      invoice = await this.stripe.invoices.create(
        {
          customer: input.customerId,
          currency: input.currency.toLowerCase(),
          ...(input.collect.by === 'EMAIL' ? { collection_method: 'send_invoice' as const, days_until_due: input.collect.dueDays } : { collection_method: 'charge_automatically' as const }),
          // Our own jobs decide when to charge and try again, and nothing is final before every line is on it.
          auto_advance: false,
          pending_invoice_items_behavior: 'exclude',
          default_tax_rates: [taxRate],
          metadata: { source: SELL_MORE_INVOICE_SOURCE, organisationId: String(input.organisationId), key: input.key },
        },
        { idempotencyKey: `sell-more:invoice:${input.key}` },
      );
    }
    if (!invoice.id) throw new ServiceUnavailableException('Stripe returned no invoice id');
    if (invoice.status === 'draft') {
      const present = await this.stripe.invoices.listLineItems(invoice.id, { limit: 100 }).autoPagingToArray({ limit: 1000 });
      for (const [i, line] of input.lines.entries()) {
        if (present.some((p) => p.metadata?.line === String(i))) continue;
        await this.stripe.invoiceItems.create(
          { customer: input.customerId, invoice: invoice.id, amount: line.amountMinor, currency: input.currency.toLowerCase(), description: line.description, metadata: { line: String(i) } },
          { idempotencyKey: `sell-more:invoice:${input.key}:line:${i}` },
        );
      }
      invoice = await this.stripe.invoices.finalizeInvoice(invoice.id, { auto_advance: input.collect.by === 'EMAIL' });
      if (input.collect.by === 'EMAIL' && invoice.id) invoice = await this.stripe.invoices.sendInvoice(invoice.id);
    }
    return toServiceInvoice(invoice);
  }

  async payServiceInvoice(invoiceId: string, paymentMethodId: string, idempotencyKey: string): Promise<ServiceInvoiceInfo> {
    const now = await this.getServiceInvoice(invoiceId);
    if (now.status !== 'OPEN') return now;
    try {
      await this.stripe.invoices.pay(invoiceId, { payment_method: paymentMethodId, off_session: true }, { idempotencyKey });
      return await this.getServiceInvoice(invoiceId);
    } catch (err) {
      const refused = err instanceof Stripe.errors.StripeCardError || (err instanceof Stripe.errors.StripeInvalidRequestError && (err.code ?? '').startsWith('invoice_payment_intent'));
      const after = await this.getServiceInvoice(invoiceId);
      if (after.status !== 'OPEN') return after;
      if (!refused) throw err;
      return { ...after, failureReason: err.decline_code ?? err.code ?? 'card_error' };
    }
  }

  async getServiceInvoice(invoiceId: string): Promise<ServiceInvoiceInfo> {
    return toServiceInvoice(await this.stripe.invoices.retrieve(invoiceId, { expand: ['payments.data.payment.payment_intent'] }));
  }

  async voidServiceInvoice(invoiceId: string): Promise<void> {
    const invoice = await this.stripe.invoices.retrieve(invoiceId);
    if (invoice.status === 'draft') await this.stripe.invoices.del(invoiceId);
    else if (invoice.status === 'open' || invoice.status === 'uncollectible') await this.stripe.invoices.voidInvoice(invoiceId);
  }

  async creditServiceInvoice(input: { invoiceId: string; amountMinor: number; tax: ServiceInvoiceInput['tax']; description: string; idempotencyKey: string }): Promise<{ id: string; amountMinor: number; taxMinor: number }> {
    // Stripe forgets idempotency keys after a day, so an earlier note is looked up first.
    for await (const n of this.stripe.creditNotes.list({ invoice: input.invoiceId, limit: 100 })) {
      if (n.metadata?.key === input.idempotencyKey && n.status !== 'void') return { id: n.id, amountMinor: n.subtotal, taxMinor: n.total - n.subtotal };
    }
    const body = {
      invoice: input.invoiceId,
      lines: [{ type: 'custom_line_item' as const, description: input.description, quantity: 1, unit_amount: input.amountMinor, tax_rates: [await this.serviceTaxRate(input.tax)] }],
    };
    const invoice = await this.getServiceInvoice(input.invoiceId);
    // Stripe works out the tax; a paid invoice must be told where the money goes: back to the card.
    const preview = invoice.status === 'PAID' ? await this.stripe.creditNotes.preview({ ...body, refund_amount: input.amountMinor + taxOf(input.amountMinor, input.tax.rateBps) }) : null;
    const note = await this.stripe.creditNotes.create(
      { ...body, ...(preview ? { refund_amount: preview.total } : {}), metadata: { source: SELL_MORE_INVOICE_SOURCE, key: input.idempotencyKey } },
      { idempotencyKey: input.idempotencyKey },
    );
    return { id: note.id, amountMinor: input.amountMinor, taxMinor: note.total - input.amountMinor };
  }

  private async findServiceInvoice(input: ServiceInvoiceInput): Promise<Stripe.Invoice | null> {
    const from = Math.floor(input.since.getTime() / 1000) - 3600;
    for await (const invoice of this.stripe.invoices.list({ customer: input.customerId, created: { gte: from }, limit: 100 })) {
      if (invoice.metadata?.source === SELL_MORE_INVOICE_SOURCE && invoice.metadata.key === input.key && invoice.status !== 'void') return invoice;
    }
    return null;
  }

  /** One Stripe tax rate per market and percentage, found again by its key. */
  private async serviceTaxRate(tax: ServiceInvoiceInput['tax']): Promise<string> {
    const key = `${SELL_MORE_INVOICE_SOURCE}:${tax.marketCode}:${tax.name}:${tax.rateBps}`;
    const known = this.taxRates.get(key);
    if (known) return known;
    let id: string | null = null;
    for await (const rate of this.stripe.taxRates.list({ active: true, limit: 100 })) {
      if (rate.metadata?.key === key) {
        id = rate.id;
        break;
      }
    }
    id ??= (await this.stripe.taxRates.create({ display_name: tax.name, percentage: tax.rateBps / 100, inclusive: false, metadata: { key } }, { idempotencyKey: `tax:${key}` })).id;
    this.taxRates.set(key, id);
    return id;
  }

  async getDispute(disputeId: string): Promise<DisputeInfo> {
    const d = await this.stripe.disputes.retrieve(disputeId);
    return {
      id: d.id,
      chargeId: idOf(d.charge),
      paymentIntentId: idOf(d.payment_intent),
      amountMinor: d.amount,
      currency: d.currency.toUpperCase(),
      reason: d.reason,
      status: d.status,
      createdAt: new Date(d.created * 1000),
      balanceMoves: (d.balance_transactions ?? []).map((bt) => ({ id: bt.id, amountMinor: bt.amount, feeMinor: bt.fee })),
    };
  }

  async listBalanceTransactions(from: Date, to: Date): Promise<BalanceTxnInfo[]> {
    const out: BalanceTxnInfo[] = [];
    const list = this.stripe.balanceTransactions.list({
      created: { gte: Math.floor(from.getTime() / 1000), lt: Math.floor(to.getTime() / 1000) },
      limit: 100,
      expand: ['data.source'],
    });
    for await (const bt of list) out.push(toBalanceTxn(bt));
    return out.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async getRefund(refundId: string): Promise<RefundInfo> {
    return toRefund(await this.stripe.refunds.retrieve(refundId));
  }

  async reverseTransfer(input: ReverseTransferInput): Promise<string> {
    // Stripe forgets idempotency keys after 24 h: reuse an earlier reversal made with this key.
    const earlier = await this.stripe.transfers.listReversals(input.transferId, { limit: 100 });
    const found = earlier.data.find((r) => r.metadata?.reversalKey === input.idempotencyKey);
    if (found) return found.id;
    const reversal = await this.stripe.transfers.createReversal(
      input.transferId,
      { amount: input.amountMinor, metadata: { reversalKey: input.idempotencyKey, source: 'saveful-savers' } },
      { idempotencyKey: input.idempotencyKey },
    );
    return reversal.id;
  }

  async createTransfer(input: CreateTransferInput): Promise<string> {
    // Stripe forgets idempotency keys after 24 h: look for an earlier transfer of this order first (R-PAY-01).
    const earlier = await this.stripe.transfers.list({ transfer_group: input.transferGroup, limit: 100 });
    const found = earlier.data.find((t) => t.metadata?.payoutKey === input.idempotencyKey);
    if (found) return found.id;
    const transfer = await this.stripe.transfers.create(
      {
        amount: input.amountMinor,
        currency: input.currency.toLowerCase(),
        destination: input.destination,
        source_transaction: input.sourceTransaction,
        transfer_group: input.transferGroup,
        metadata: { orderId: input.orderId, payoutKey: input.idempotencyKey, source: 'saveful-savers' },
      },
      { idempotencyKey: input.idempotencyKey },
    );
    return transfer.id;
  }

  async listPayoutTransferIds(accountId: string, payoutId: string): Promise<string[]> {
    // On the connected account each transfer arrives as a payment whose charge points back at the transfer.
    const ids: string[] = [];
    for await (const txn of this.stripe.balanceTransactions.list(
      { payout: payoutId, type: 'payment', expand: ['data.source'], limit: 100 },
      { stripeAccount: accountId },
    )) {
      const source = txn.source;
      if (source && typeof source === 'object' && source.object === 'charge') {
        const transfer = source.source_transfer;
        const id = typeof transfer === 'string' ? transfer : (transfer?.id ?? null);
        if (id) ids.push(id);
      }
    }
    return ids;
  }

  async listCustomerCards(customerId: string): Promise<CardDetails[]> {
    const list = await this.stripe.customers.listPaymentMethods(customerId, { type: 'card', limit: 100 });
    return list.data
      .filter((pm) => pm.card)
      .map((pm) => ({
        paymentMethodId: pm.id,
        brand: pm.card?.brand ?? 'card',
        last4: pm.card?.last4 ?? '',
        expMonth: pm.card?.exp_month ?? null,
        expYear: pm.card?.exp_year ?? null,
      }));
  }
}

function toPayment(intent: Stripe.PaymentIntent): PaymentInfo {
  if (!intent.client_secret) throw new ServiceUnavailableException('Stripe returned no client secret');
  return {
    id: intent.id,
    clientSecret: intent.client_secret,
    status: intent.status,
    amountMinor: intent.amount,
    currency: intent.currency.toUpperCase(),
  };
}

function toState(account: Stripe.Account): ConnectedAccountState {
  const due = new Set([...(account.requirements?.currently_due ?? []), ...(account.requirements?.past_due ?? [])]);
  return {
    accountId: account.id,
    chargesEnabled: Boolean(account.charges_enabled),
    payoutsEnabled: Boolean(account.payouts_enabled),
    detailsSubmitted: Boolean(account.details_submitted),
    requirementsDue: [...due].sort(),
  };
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
}

/** Stripe balance transaction → BalanceTxnInfo; `source` is expanded by the list call. */
function toBalanceTxn(bt: Stripe.BalanceTransaction): BalanceTxnInfo {
  const src = (typeof bt.source === 'object' ? bt.source : null) as (Record<string, unknown> & { object?: string; id?: string }) | null;
  const base = {
    id: bt.id,
    type: bt.type,
    amountMinor: bt.amount,
    feeMinor: bt.fee,
    currency: bt.currency.toUpperCase(),
    createdAt: new Date(bt.created * 1000),
    objectId: src?.id ?? (typeof bt.source === 'string' ? bt.source : null),
    paymentIntentId: null as string | null,
    transferId: null as string | null,
    transferGroup: null as string | null,
  };
  const str = (v: unknown): string | null => idOf(v as string | { id: string } | null | undefined);
  switch (src?.object) {
    case 'charge':
      return { ...base, kind: 'charge', paymentIntentId: str(src.payment_intent), transferGroup: (src.transfer_group as string | null) ?? null };
    case 'refund':
      return { ...base, kind: 'refund', paymentIntentId: str(src.payment_intent) };
    case 'transfer':
      return { ...base, kind: 'transfer', transferGroup: (src.transfer_group as string | null) ?? null };
    case 'transfer_reversal':
      return { ...base, kind: 'transfer_reversal', transferId: str(src.transfer) };
    case 'dispute':
      return { ...base, kind: 'dispute', paymentIntentId: str(src.payment_intent) };
    default:
      return { ...base, kind: 'other' };
  }
}

const taxOf = (amountMinor: number, rateBps: number): number => Math.round((amountMinor * rateBps) / 10_000);

function toServiceInvoice(invoice: Stripe.Invoice): ServiceInvoiceInfo {
  const processing = (invoice.payments?.data ?? []).some((p) => typeof p.payment.payment_intent === 'object' && p.payment.payment_intent?.status === 'processing');
  const amountMinor = invoice.total_excluding_tax ?? invoice.total;
  return {
    id: invoice.id ?? '',
    status: invoice.status === 'paid' ? 'PAID' : invoice.status === 'void' ? 'VOID' : processing ? 'PROCESSING' : 'OPEN',
    failureReason: null,
    amountMinor,
    taxMinor: invoice.total - amountMinor,
    totalMinor: invoice.total,
    url: invoice.hosted_invoice_url ?? invoice.invoice_pdf ?? null,
  };
}

function toSavedMethodCharge(intent: Stripe.PaymentIntent): SavedMethodChargeInfo {
  return { id: intent.id, status: intent.status, failureReason: intent.last_payment_error?.code ?? null };
}

function toRefund(refund: Stripe.Refund): RefundInfo {
  return { id: refund.id, status: refund.status ?? 'pending', amountMinor: refund.amount, failureReason: refund.failure_reason ?? null };
}
