import { Injectable } from '@nestjs/common';

/** What Stripe told us about a consumer payment. The handler re-reads the provider before confirming (R-ORD-07). */
export type PaymentSignal = 'SUCCEEDED' | 'FAILED' | 'CANCELED';

export interface PaymentEventHandler {
  onPaymentSignal(paymentId: string, signal: PaymentSignal): Promise<void>;
}

/**
 * PaymentsModule cannot import SaversModule (Savers imports Payments), so the Savers order service registers itself
 * here on start-up and the webhook processor hands it `payment_intent.*` events.
 */
@Injectable()
export class PaymentEventsHub {
  private handler: PaymentEventHandler | null = null;

  register(handler: PaymentEventHandler): void {
    this.handler = handler;
  }

  async dispatch(paymentId: string, signal: PaymentSignal): Promise<boolean> {
    if (!this.handler) return false;
    await this.handler.onPaymentSignal(paymentId, signal);
    return true;
  }
}
