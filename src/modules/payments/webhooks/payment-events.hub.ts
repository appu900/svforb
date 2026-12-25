import { Injectable, Logger } from '@nestjs/common';

/** What Stripe told us about a consumer payment. The handler re-reads the provider before confirming (R-ORD-07). */
export type PaymentSignal = 'SUCCEEDED' | 'FAILED' | 'CANCELED';

export interface PaymentEventHandler {
  onPaymentSignal(paymentId: string, signal: PaymentSignal): Promise<void>;
}

/** A connected account's bank payout finished (Connect `payout.paid` / `payout.failed`, S8b). */
export type ConnectPayoutOutcome = 'PAID' | 'FAILED';

export interface PayoutEventHandler {
  onConnectPayout(accountId: string, payoutId: string, outcome: ConnectPayoutOutcome, failureCode: string | null): Promise<void>;
  /** The organisation's payout account can receive transfers again: retry held payouts. */
  onPayoutAccountReady(organisationId: number): Promise<void>;
}

/** A dispute on a platform charge changed (`charge.dispute.*`, S9c); the handler re-reads it and ignores non-Savers ones. */
export interface DisputeEventHandler {
  onDisputeUpdated(providerDisputeId: string): Promise<void>;
}

/** A Savers refund changed at the provider (`refund.updated` / `refund.failed`, S9); the handler re-reads it. */
export interface RefundEventHandler {
  onRefundUpdated(providerRefundId: string): Promise<void>;
}

/** A Sell More fee invoice was paid or refused, and a business saved a new card (SM8). The handler re-reads the invoice. */
export interface ServiceInvoiceEventHandler {
  onServiceInvoice(invoiceId: string): Promise<void>;
  onPaymentMethodSaved(organisationId: number): Promise<void>;
}

/**
 * PaymentsModule cannot import SaversModule (Savers imports Payments), so the Savers services register themselves
 * here on start-up and the webhook processor hands them `payment_intent.*` and Connect `payout.*` events.
 */
@Injectable()
export class PaymentEventsHub {
  private readonly logger = new Logger(PaymentEventsHub.name);
  private handler: PaymentEventHandler | null = null;
  private payoutHandler: PayoutEventHandler | null = null;
  private refundHandler: RefundEventHandler | null = null;
  private disputeHandler: DisputeEventHandler | null = null;
  private serviceInvoiceHandler: ServiceInvoiceEventHandler | null = null;

  register(handler: PaymentEventHandler): void {
    this.handler = handler;
  }

  registerPayouts(handler: PayoutEventHandler): void {
    this.payoutHandler = handler;
  }

  registerDisputes(handler: DisputeEventHandler): void {
    this.disputeHandler = handler;
  }

  async dispatchDispute(providerDisputeId: string): Promise<boolean> {
    if (!this.disputeHandler) return false;
    await this.disputeHandler.onDisputeUpdated(providerDisputeId);
    return true;
  }

  registerServiceInvoices(handler: ServiceInvoiceEventHandler): void {
    this.serviceInvoiceHandler = handler;
  }

  async dispatchServiceInvoice(invoiceId: string): Promise<boolean> {
    if (!this.serviceInvoiceHandler) return false;
    await this.serviceInvoiceHandler.onServiceInvoice(invoiceId);
    return true;
  }

  /** Never throws: the charges job retries anyway. */
  async paymentMethodSaved(organisationId: number): Promise<void> {
    try {
      await this.serviceInvoiceHandler?.onPaymentMethodSaved(organisationId);
    } catch (err) {
      this.logger.warn(`Retrying fees for org ${organisationId} after a new card failed: ${(err as Error).message}`);
    }
  }

  registerRefunds(handler: RefundEventHandler): void {
    this.refundHandler = handler;
  }

  async dispatchRefund(providerRefundId: string): Promise<boolean> {
    if (!this.refundHandler) return false;
    await this.refundHandler.onRefundUpdated(providerRefundId);
    return true;
  }

  async dispatch(paymentId: string, signal: PaymentSignal): Promise<boolean> {
    if (!this.handler) return false;
    await this.handler.onPaymentSignal(paymentId, signal);
    return true;
  }

  async dispatchPayout(accountId: string, payoutId: string, outcome: ConnectPayoutOutcome, failureCode: string | null): Promise<boolean> {
    if (!this.payoutHandler) return false;
    await this.payoutHandler.onConnectPayout(accountId, payoutId, outcome, failureCode);
    return true;
  }

  /** Never throws: the payout sweep retries held payouts anyway. */
  async payoutAccountReady(organisationId: number): Promise<void> {
    try {
      await this.payoutHandler?.onPayoutAccountReady(organisationId);
    } catch (err) {
      this.logger.warn(`Retrying held payouts for org ${organisationId} failed: ${(err as Error).message}`);
    }
  }
}
