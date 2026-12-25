import { Inject, Injectable, Logger } from '@nestjs/common';
import { PaymentProviderKey } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { PAYMENT_PROVIDER, PaymentProvider } from './payment-provider.interface';

/** CONTRACT B.10 `GET /savers/business-payment-method`. */
export interface BusinessPaymentMethodView {
  brand: string;
  last4: string;
  expMonth: number | null;
  expYear: number | null;
}

/**
 * Saved business payment method (foundation #7, R-FEE-02): a SetupIntent on the organisation's existing Stripe
 * customer (OrgSubscription.stripeCustomerId), or a customer created for it when there is none. The method becomes
 * known when the platform webhook reports `setup_intent.succeeded`; it is then the customer's default.
 */
@Injectable()
export class BusinessPaymentMethodService {
  private readonly logger = new Logger(BusinessPaymentMethodService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  async setup(organisationId: number): Promise<{ clientSecret: string }> {
    const customerId = await this.customerFor(organisationId);
    const intent = await this.provider.createSetupIntent({ customerId, organisationId });
    return { clientSecret: intent.clientSecret };
  }

  async get(organisationId: number): Promise<BusinessPaymentMethodView | null> {
    const row = await this.prisma.businessPaymentMethod.findUnique({ where: { organisationId } });
    if (!row?.providerPaymentMethodId || !row.brand || !row.last4) return null;
    return { brand: row.brand, last4: row.last4, expMonth: row.expMonth, expYear: row.expYear };
  }

  async remove(organisationId: number): Promise<void> {
    const row = await this.prisma.businessPaymentMethod.findUnique({ where: { organisationId } });
    if (!row?.providerPaymentMethodId) return;
    await this.provider.detachPaymentMethod(row.providerPaymentMethodId);
    await this.prisma.businessPaymentMethod.update({
      where: { organisationId },
      data: { providerPaymentMethodId: null, brand: null, last4: null, expMonth: null, expYear: null },
    });
  }

  /**
   * `setup_intent.succeeded` for this organisation: store the new method, make it the default and detach the one it
   * replaces. Ignored when the customer does not match (a stale or foreign intent). Idempotent.
   */
  async recordSetupSucceeded(organisationId: number, customerId: string, paymentMethodId: string): Promise<void> {
    const row = await this.prisma.businessPaymentMethod.findUnique({ where: { organisationId } });
    if (!row || row.providerCustomerId !== customerId) {
      this.logger.warn(`setup_intent.succeeded for org ${organisationId} with an unknown customer: ignored`);
      return;
    }
    if (row.providerPaymentMethodId === paymentMethodId) return;

    const card = await this.provider.getCard(paymentMethodId);
    await this.provider.setDefaultPaymentMethod(customerId, paymentMethodId);
    await this.prisma.businessPaymentMethod.update({
      where: { organisationId },
      data: {
        providerPaymentMethodId: paymentMethodId,
        brand: card.brand,
        last4: card.last4,
        expMonth: card.expMonth,
        expYear: card.expYear,
      },
    });
    if (row.providerPaymentMethodId) {
      await this.provider.detachPaymentMethod(row.providerPaymentMethodId).catch((err: Error) => {
        this.logger.warn(`Could not detach replaced payment method for org ${organisationId}: ${err.message}`);
      });
    }
  }

  /** The organisation's customer at the provider; made when there is none yet. */
  async customerFor(organisationId: number): Promise<string> {
    const row = await this.prisma.businessPaymentMethod.findUnique({ where: { organisationId } });
    if (row) return row.providerCustomerId;

    // Reuse the billing customer only with the real provider: it is a Stripe id.
    const subscription =
      this.provider.key === PaymentProviderKey.STRIPE
        ? await this.prisma.orgSubscription.findUnique({ where: { organisationId }, select: { stripeCustomerId: true } })
        : null;
    let customerId = subscription?.stripeCustomerId ?? null;
    if (!customerId) {
      const org = await this.prisma.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { name: true } });
      customerId = await this.provider.createCustomer({ organisationId, name: org.name });
    }
    const saved = await this.prisma.businessPaymentMethod.upsert({
      where: { organisationId },
      create: { organisationId, provider: this.provider.key, providerCustomerId: customerId },
      update: {},
    });
    return saved.providerCustomerId;
  }
}
