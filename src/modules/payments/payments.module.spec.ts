import { ConfigService } from '@nestjs/config';
import { FakePaymentProvider } from './fake-payment.provider';
import { paymentProviderFactory } from './payments.module';
import { StripeConnectProvider } from './stripe/stripe-connect.provider';

const config = (values: Record<string, string | undefined>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

describe('paymentProviderFactory', () => {
  it('defaults to Stripe', () => {
    expect(paymentProviderFactory(config({}))).toBeInstanceOf(StripeConnectProvider);
    expect(paymentProviderFactory(config({ PAYMENTS_PROVIDER: ' Stripe ' }))).toBeInstanceOf(StripeConnectProvider);
  });

  it('uses the fake outside production only', () => {
    expect(paymentProviderFactory(config({ PAYMENTS_PROVIDER: 'fake', NODE_ENV: 'test' }))).toBeInstanceOf(FakePaymentProvider);
    expect(() => paymentProviderFactory(config({ PAYMENTS_PROVIDER: 'fake', NODE_ENV: 'production' }))).toThrow(/not allowed in production/);
  });

  it('rejects an unknown provider', () => {
    expect(() => paymentProviderFactory(config({ PAYMENTS_PROVIDER: 'paypal' }))).toThrow(/Unknown PAYMENTS_PROVIDER/);
  });
});
