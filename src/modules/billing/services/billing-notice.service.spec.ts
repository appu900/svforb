import { Prisma } from '@prisma/client';
import { BillingNoticeService, paymentFailedCopy } from './billing-notice.service';

describe('BillingNoticeService (S16 task 7)', () => {
  const invoice = (over: Record<string, unknown> = {}) =>
    ({ id: 'in_1', attempt_count: 1, amount_due: 4900, currency: 'aud', hosted_invoice_url: 'https://evil.example/x', ...over }) as never;

  function build() {
    const prisma = {
      billingPaymentNotice: {
        create: jest.fn().mockResolvedValue({ id: 7 }),
        delete: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      orgMemeberShip: {
        findMany: jest.fn().mockResolvedValue([{ userId: 1, user: { email: 'owner@example.test' } }]),
      },
    };
    const notifications = { send: jest.fn().mockResolvedValue({}) };
    const email = { sendSaversNotification: jest.fn().mockResolvedValue(undefined) };
    const service = new BillingNoticeService(prisma as never, notifications as never, email as never);
    return { service, prisma, notifications, email };
  }

  it('sends push + email once; a replay of the same attempt (unique key) sends nothing', async () => {
    const { service, prisma, notifications, email } = build();
    expect(await service.paymentFailed(10, invoice())).toBe(true);
    expect(notifications.send).toHaveBeenCalledTimes(1);
    expect(email.sendSaversNotification).toHaveBeenCalledTimes(1);
    // Only Stripe's own pages are linked from an email.
    expect(email.sendSaversNotification.mock.calls[0][0].text).not.toContain('evil.example');

    prisma.billingPaymentNotice.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
    );
    expect(await service.paymentFailed(10, invoice())).toBe(false);
    expect(notifications.send).toHaveBeenCalledTimes(1);
  });

  it('when the push cannot be queued the marker is removed and the error rethrown (Stripe retries)', async () => {
    const { service, prisma, notifications } = build();
    notifications.send.mockRejectedValueOnce(new Error('redis down'));
    await expect(service.paymentFailed(10, invoice())).rejects.toThrow('redis down');
    expect(prisma.billingPaymentNotice.delete).toHaveBeenCalledWith({ where: { id: 7 } });
  });

  it('a paid invoice says thanks only after a failure on it', async () => {
    const { service, prisma, notifications } = build();
    expect(await service.paymentRecovered(10, invoice({ amount_paid: 4900 }))).toBe(false);
    prisma.billingPaymentNotice.findFirst.mockResolvedValueOnce({ id: 3 });
    expect(await service.paymentRecovered(10, invoice({ amount_paid: 4900 }))).toBe(true);
    expect(notifications.send.mock.calls[0][0]).toMatchObject({ title: 'Payment received, thanks' });
  });

  it('copy (DRAFT)', () => {
    expect(paymentFailedCopy(4900, 'aud').body).toBe("Your Saveful payment didn't go through. Please check your card details.");
    expect(paymentFailedCopy(4900, 'aud').emailLines[0]).toContain('$49.00');
  });
});
