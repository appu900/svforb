import { Injectable, Logger } from '@nestjs/common';
import { BusinessPaymentMethodService } from '../business-payment-method.service';
import { SELL_MORE_INVOICE_SOURCE } from '../payment-provider.interface';
import { SAVERS_BUSINESS_PM_PURPOSE } from '../payments.constants';
import { PayoutAccountsService } from '../payout-accounts.service';
import { ConnectPayoutOutcome, PaymentEventsHub, PaymentSignal } from './payment-events.hub';
import { StripeEventJob } from './payments-queue';

interface PaymentIntentObject {
  id?: string;
  metadata?: Record<string, string> | null;
}

/** Savers consumer payments (S7b), by Stripe event type. */
const PAYMENT_INTENT_SIGNALS: Record<string, PaymentSignal> = {
  'payment_intent.succeeded': 'SUCCEEDED',
  'payment_intent.payment_failed': 'FAILED',
  'payment_intent.canceled': 'CANCELED',
};

interface AccountObject {
  id?: string;
}

/** Connected-account bank payouts (S8b), mapped to Savers transfers through their balance transactions. */
const PAYOUT_OUTCOMES: Record<string, ConnectPayoutOutcome> = {
  'payout.paid': 'PAID',
  'payout.failed': 'FAILED',
};

/** Savers refunds (S9): the handler re-reads the refund from the provider. */
const REFUND_EVENTS = new Set(['refund.updated', 'refund.failed']);

const SERVICE_INVOICE_EVENTS = new Set(['invoice.paid', 'invoice.payment_failed', 'invoice.voided']);

interface RefundObject {
  id?: string;
  metadata?: Record<string, string> | null;
}

interface PayoutObject {
  id?: string;
  failure_code?: string | null;
}

interface SetupIntentObject {
  customer?: string | { id: string } | null;
  payment_method?: string | { id: string } | null;
  metadata?: Record<string, string> | null;
}

const idOf = (v: string | { id: string } | null | undefined): string | null => (typeof v === 'string' ? v : (v?.id ?? null));

/**
 * Handles one queued Stripe event. Handlers are idempotent (they re-read the provider or compare state), so a retry
 * after a partial failure is safe. Event types not listed are acknowledged and ignored.
 */
@Injectable()
export class PaymentsEventProcessor {
  private readonly logger = new Logger(PaymentsEventProcessor.name);

  constructor(
    private readonly payoutAccounts: PayoutAccountsService,
    private readonly businessPaymentMethods: BusinessPaymentMethodService,
    private readonly paymentEvents: PaymentEventsHub,
  ) {}

  async process(job: StripeEventJob): Promise<void> {
    const { source, event } = job;
    if (source === 'CONNECT' && event.type === 'account.updated') {
      const accountId = event.account ?? (event.data.object as AccountObject).id;
      if (accountId) await this.payoutAccounts.refresh(accountId);
      return;
    }
    const outcome = PAYOUT_OUTCOMES[event.type];
    if (source === 'CONNECT' && outcome) {
      const payout = event.data.object as PayoutObject;
      if (event.account && payout.id) {
        if (!(await this.paymentEvents.dispatchPayout(event.account, payout.id, outcome, payout.failure_code ?? null))) {
          throw new Error('No Savers payout handler registered');
        }
      }
      return;
    }
    if (source === 'PLATFORM' && event.type === 'setup_intent.succeeded') {
      const intent = event.data.object as SetupIntentObject;
      const orgId = Number(intent.metadata?.organisationId);
      const customerId = idOf(intent.customer);
      const paymentMethodId = idOf(intent.payment_method);
      if (intent.metadata?.purpose !== SAVERS_BUSINESS_PM_PURPOSE || !Number.isInteger(orgId) || !customerId || !paymentMethodId) {
        return;
      }
      await this.businessPaymentMethods.recordSetupSucceeded(orgId, customerId, paymentMethodId);
      await this.paymentEvents.paymentMethodSaved(orgId);
      return;
    }
    // S9c (R-PAY-05): every dispute change; the Savers handler matches the payment to an order or ignores it.
    if (source === 'PLATFORM' && event.type.startsWith('charge.dispute.')) {
      const dispute = event.data.object as { id?: string };
      if (dispute.id && !(await this.paymentEvents.dispatchDispute(dispute.id))) throw new Error('No Savers dispute handler registered');
      return;
    }
    if (source === 'PLATFORM' && REFUND_EVENTS.has(event.type)) {
      const refund = event.data.object as RefundObject;
      if (refund.id && refund.metadata?.source === 'saveful-savers') {
        if (!(await this.paymentEvents.dispatchRefund(refund.id))) throw new Error('No Savers refund handler registered');
      }
      return;
    }
    // Sell More fees (SM8). Plan invoices belong to the billing webhook.
    if (source === 'PLATFORM' && SERVICE_INVOICE_EVENTS.has(event.type)) {
      const invoice = event.data.object as RefundObject;
      if (invoice.id && invoice.metadata?.source === SELL_MORE_INVOICE_SOURCE) {
        if (!(await this.paymentEvents.dispatchServiceInvoice(invoice.id))) throw new Error('No Sell More invoice handler registered');
      }
      return;
    }
    const signal = PAYMENT_INTENT_SIGNALS[event.type];
    if (source === 'PLATFORM' && signal) {
      const intent = event.data.object as PaymentIntentObject;
      // Only Savers orders' intents (checkout sets this metadata); billing has its own webhook.
      if (intent.id && intent.metadata?.source === 'saveful-savers' && intent.metadata.orderId) {
        if (!(await this.paymentEvents.dispatch(intent.id, signal))) throw new Error('No Savers payment handler registered');
      }
      return;
    }
    this.logger.debug(`Ignored ${source} event ${event.type}`);
  }
}
