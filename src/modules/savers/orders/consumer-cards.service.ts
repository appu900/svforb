import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Consumer } from '@prisma/client';
import { PAYMENT_PROVIDER, PaymentProvider } from '../../payments/payment-provider.interface';

/** CONTRACT §C saved card (R-ORD-09): masked details only, never card data. */
export interface SavedCardView {
  id: string;
  brand: string;
  last4: string;
  expMonth: number | null;
  expYear: number | null;
}

/** Saved cards live on the consumer's provider customer (created at first checkout). */
@Injectable()
export class ConsumerCardsService {
  constructor(@Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider) {}

  async list(consumer: Consumer): Promise<SavedCardView[]> {
    if (!consumer.providerCustomerId) return [];
    const cards = await this.provider.listCustomerCards(consumer.providerCustomerId);
    return cards.map((c) => ({ id: c.paymentMethodId, brand: c.brand, last4: c.last4, expMonth: c.expMonth, expYear: c.expYear }));
  }

  /** Only the caller's own card; anyone else's (or an unknown id) is 404. */
  async remove(consumer: Consumer, paymentMethodId: string): Promise<void> {
    const own = await this.list(consumer);
    if (!own.some((c) => c.id === paymentMethodId)) throw new NotFoundException('Card not found');
    await this.provider.detachPaymentMethod(paymentMethodId);
  }
}
