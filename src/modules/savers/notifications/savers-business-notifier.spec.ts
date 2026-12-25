import { BadRequestException, Logger } from '@nestjs/common';
import type { PrismaService } from '../../../infra/prisma/prisma.service';
import type { EmailQueueService } from '../../notifications/queues/email.queue.service';
import { NotificationService } from '../../notifications/services/notification.service';
import { PushSaversBusinessNotifier } from './savers-business-notifier';

const PUSH_USER = 1;
const EMAIL_USER = 2;
const order = { organisationId: 7, siteId: 3, orderId: 'ord_1', reference: 'SV-ABC123', units: 2, collectionStart: new Date('2026-11-30T05:00:00Z'), timezone: 'Australia/Melbourne' };

/** One admin with the default (push), one site user who chose email. */
function setup(push: { send: (...args: never[]) => Promise<unknown> }) {
  const emails: string[] = [];
  const prisma = {
    orgMemeberShip: { findMany: jest.fn().mockResolvedValue([{ userId: PUSH_USER }]) },
    siteAccess: { findMany: jest.fn().mockResolvedValue([{ userId: EMAIL_USER }]) },
    businessNotificationPreference: { findMany: jest.fn().mockResolvedValue([{ userId: EMAIL_USER, channel: 'EMAIL' }]) },
    user: { findMany: jest.fn().mockResolvedValue([{ email: 'staff@x.test' }]) },
  } as unknown as PrismaService;
  const email = {
    sendSaversNotification: jest.fn((p: { to: string }) => {
      emails.push(p.to);
      return Promise.resolve();
    }),
  } as unknown as EmailQueueService;
  return { notifier: new PushSaversBusinessNotifier(prisma, push as unknown as NotificationService, email), emails };
}

describe('Savers business notifications: email does not depend on push', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  it('with the real push service and no registered phone, the email still goes out', async () => {
    const db = { deviceToken: { count: jest.fn().mockResolvedValue(0) } };
    const service = Object.assign(Object.create(NotificationService.prototype) as object, { prisma: db, logger: new Logger('test') }) as unknown as NotificationService;
    const send = jest.spyOn(service, 'send');
    const { notifier, emails } = setup(service as never);
    await notifier.newOrder(order);
    expect(send).toHaveBeenCalledTimes(1);
    await expect(send.mock.results[0].value).resolves.toMatchObject({ targetCount: 0 });
    expect(emails).toEqual(['staff@x.test']);
  });

  it('a push that fails does not stop the email, and nothing is thrown', async () => {
    const send = jest.fn().mockRejectedValue(new BadRequestException('push down'));
    const { notifier, emails } = setup({ send });
    await expect(notifier.newOrder(order)).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ targetUserIds: [String(PUSH_USER)] }));
    expect(emails).toEqual(['staff@x.test']);
  });
});
