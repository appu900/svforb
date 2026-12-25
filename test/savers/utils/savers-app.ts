/**
 * Boots a small Nest app around the real Savers HTTP layer for *.e2e-spec.ts:
 * real JWT strategy, ValidationPipe (as main.ts), subscription write gate, HTTP cache, Prisma on the test DB,
 * Redis DB 5, a fake S3 presigner, the fake payment provider with webhook jobs run inline, a recording notifier, recording
 * listing scheduler and socket emitter, the internal (HMAC) API, and a recording outbox nudger with no outbox worker
 * (specs drive OutboxDispatcher themselves). Skips the rest of AppModule (firebase, queues, Stripe), which Savers routes do not need.
 * Only ever run under test/setup-env.ts, which refuses any non-test DATABASE_URL.
 */
import {
  Global,
  INestApplication,
  Module,
  Type,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import {
  EnterpriseRole,
  OrgRole,
  OrgType,
  PlatformRole,
  SiteRole,
} from '@prisma/client';
import { JwtStrategy } from '../../../src/common/strategies/jwt.strategy';
import { HttpCacheModule } from '../../../src/infra/http-cache/http-cache.module';
import { PrismaModule } from '../../../src/infra/prisma/prisma.module';
import { PrismaService } from '../../../src/infra/prisma/prisma.service';
import { RedisModule } from '../../../src/infra/redis/redis.module';
import { RedisService } from '../../../src/infra/redis/redis.service';
import { Jwtpayload } from '../../../src/modules/auth/interface/jwt.interface';
import { SaversModule } from '../../../src/modules/savers/savers.module';
import { SaversClock } from '../../../src/modules/savers/savers-clock';
import { SubscriptionInterceptor } from '../../../src/modules/subscriptions/interceptors/subscription.interceptor';
import { SubscriptionAccessService } from '../../../src/modules/subscriptions/services/subscription-access.service';
import { S3Service } from '../../../src/uploads/s3/s3.service';
import { BullModule } from '@nestjs/bullmq';
import { FakePaymentProvider } from '../../../src/modules/payments/fake-payment.provider';
import { PAYMENT_PROVIDER } from '../../../src/modules/payments/payment-provider.interface';
import { OrdersQueue } from '../../../src/modules/savers/orders/orders.queue';
import { OrdersWorker } from '../../../src/modules/savers/orders/orders.worker';
import { PaymentsEventProcessor } from '../../../src/modules/payments/webhooks/payments-event.processor';
import {
  PaymentsQueue,
  StripeEventJob,
} from '../../../src/modules/payments/webhooks/payments-queue';
import {
  SAVERS_BUSINESS_NOTIFIER,
  IssueRaisedNotice,
  ListingExpiringNotice,
  NewOrderNotice,
  NoShowNotice,
  PayoutFailedNotice,
  OrderCancelledNotice,
  WindowStartingNotice,
  SaversBusinessNotifier,
  StatementDelivery,
  StatementReadyNotice,
  RecurringConfirmNotice,
} from '../../../src/modules/savers/notifications/savers-business-notifier';
import { assertTestDatabaseUrl } from '../../../scripts/assert-test-db';
import {
  ListingsQueue,
  ScheduleInput,
} from '../../../src/modules/savers/listings/listings.queue';
import {
  ListingUpdatedEvent,
  OrderCollectedEvent,
  OrderCreatedEvent,
  OrderNoShowEvent,
  OrderCancelledEvent,
  SAVERS_REALTIME,
  SaversRealtime,
} from '../../../src/modules/savers/realtime/savers-realtime';
import { PayoutsQueue } from '../../../src/modules/savers/payouts/payouts.queue';
import { PayoutsWorker } from '../../../src/modules/savers/payouts/payouts.worker';
import { InternalApiModule } from '../../../src/modules/internal-api/internal-api.module';
import { OutboxQueue } from '../../../src/modules/outbox/outbox.queue';
import { OutboxWorker } from '../../../src/modules/outbox/outbox.worker';
import { ListingQueueService } from '../../../src/modules/foodlisting/queues/listing.queue.service';
import { ListingWorker } from '../../../src/modules/foodlisting/workers/listing.worker';
import { EnterpriseWorker } from '../../../src/modules/enterprise/workers/enterprise.worker';
import { EmailWorker } from '../../../src/modules/notifications/workers/email.worker';
import { NotificationWorker } from '../../../src/modules/notifications/workers/notification.worker';
import { BillingWorker } from '../../../src/modules/billing/workers/billing.worker';

/** SubscriptionsModule without its controller, notification and auth dependencies. */
@Global()
@Module({
  providers: [
    SubscriptionAccessService,
    { provide: APP_INTERCEPTOR, useClass: SubscriptionInterceptor },
  ],
  exports: [SubscriptionAccessService],
})
class TestSubscriptionsModule {}

export class FixedClock extends SaversClock {
  constructor(public at: Date) {
    super();
  }
  now(): Date {
    return new Date(this.at);
  }
}

/** Stands in for S3: no AWS credentials in tests. Records presign calls. */
export class FakeS3Service {
  presigned: { folder: string; contentType: string; ext: string }[] = [];
  createPresignedPut(
    folder: string,
    contentType: string,
    ext: string,
  ): Promise<{ uploadUrl: string; url: string }> {
    this.presigned.push({ folder, contentType, ext });
    const key = `${folder}/test-${this.presigned.length}.${ext}`;
    return Promise.resolve({
      uploadUrl: `https://test-bucket.s3.test.amazonaws.com/${key}?X-Amz-Signature=test`,
      url: `https://test-bucket.s3.test.amazonaws.com/${key}`,
    });
  }
  isOwn(url: string): boolean {
    return url.startsWith('https://test-bucket.s3.test.amazonaws.com/');
  }
  /** Sell More private files: `objects` stands in for the bucket; specs put the bytes there. */
  objects = new Map<string, Buffer>();
  createPrivatePut(key: string): Promise<string> {
    return Promise.resolve(`https://test-bucket.s3.test.amazonaws.com/${key}?X-Amz-Signature=put`);
  }
  createPrivateGet(key: string, filename: string): Promise<string> {
    return Promise.resolve(`https://test-bucket.s3.test.amazonaws.com/${key}?name=${filename}`);
  }
  copyKey(from: string, to: string): Promise<void> {
    const file = this.objects.get(from);
    if (file) this.objects.set(to, file);
    return Promise.resolve();
  }
  inspect(key: string, bytes = 16): Promise<{ sizeBytes: number; start: Buffer } | null> {
    const file = this.objects.get(key);
    return Promise.resolve(file ? { sizeBytes: file.length, start: file.subarray(0, bytes) } : null);
  }
  /** S11c issue photos: a fake 15-minute read link. */
  createPresignedGet(key: string): Promise<string> {
    return Promise.resolve(`https://test-bucket.s3.test.amazonaws.com/${key}?X-Amz-Signature=get`);
  }
  /** Account deletion removes issue photos; set `deleteFails` to make the next deletes throw. */
  deleted: string[] = [];
  deleteFails = false;
  deleteKey(key: string): Promise<void> {
    if (this.deleteFails) return Promise.reject(new Error('AccessDenied'));
    this.deleted.push(key);
    return Promise.resolve();
  }
}

/** Records Savers business notifications instead of pushing them. */
export class RecordingNotifier implements SaversBusinessNotifier {
  sent: {
    type: string;
    organisationId: number;
    listingId?: string;
    remaining?: number;
    orderId?: string;
    reference?: string | null;
    orders?: number;
    items?: number;
    windowStart?: string;
    reason?: string;
    code?: string | null;
  }[] = [];
  recurringConfirm(n: RecurringConfirmNotice): Promise<void> {
    this.sent.push({ type: 'SAVERS_RECURRING_CONFIRM', organisationId: n.organisationId, listingId: n.listingId, reason: n.reason, code: n.code ?? null });
    return Promise.resolve();
  }
  verificationChanged(organisationId: number): Promise<void> {
    this.sent.push({ type: 'SAVERS_VERIFICATION_CHANGED', organisationId });
    return Promise.resolve();
  }
  newOrder(n: NewOrderNotice): Promise<void> {
    this.sent.push({
      type: 'SAVERS_NEW_ORDER',
      organisationId: n.organisationId,
      orderId: n.orderId,
    });
    return Promise.resolve();
  }
  listingExpiring(n: ListingExpiringNotice): Promise<void> {
    this.sent.push({
      type: 'SAVERS_LISTING_EXPIRING',
      organisationId: n.organisationId,
      listingId: n.listingId,
      remaining: n.remaining,
    });
    return Promise.resolve();
  }
  windowStarting(n: WindowStartingNotice): Promise<void> {
    this.sent.push({
      type: 'SAVERS_WINDOW_STARTING',
      organisationId: n.organisationId,
      orders: n.orders,
      items: n.items,
      windowStart: n.windowStart.toISOString(),
    });
    return Promise.resolve();
  }
  noShow(n: NoShowNotice): Promise<void> {
    this.sent.push({
      type: 'SAVERS_NO_SHOW',
      organisationId: n.organisationId,
      orderId: n.orderId,
    });
    return Promise.resolve();
  }
  payoutFailed(n: PayoutFailedNotice): Promise<void> {
    this.sent.push({
      type: 'SAVERS_PAYOUT_FAILED',
      organisationId: n.organisationId,
      reference: n.reference,
    });
    return Promise.resolve();
  }
  orderCancelled(n: OrderCancelledNotice): Promise<void> {
    this.sent.push({
      type: 'SAVERS_ORDER_CANCELLED',
      organisationId: n.organisationId,
      orderId: n.orderId,
      reference: n.reference,
    });
    return Promise.resolve();
  }
  issueRaised(n: IssueRaisedNotice): Promise<void> {
    this.sent.push({ type: 'SAVERS_ISSUE_RAISED', organisationId: n.organisationId, orderId: n.orderId });
    return Promise.resolve();
  }
  /** S13: statements "emailed"; set `statementFails` to make the next sends fail. */
  statements: StatementReadyNotice[] = [];
  statementFails = false;
  statementReady(n: StatementReadyNotice, alreadySent: readonly string[]): Promise<StatementDelivery> {
    if (this.statementFails) return Promise.resolve({ sentTo: [], complete: false });
    this.statements.push(n);
    return Promise.resolve({ sentTo: alreadySent.length ? [] : ['admin@test.local'], complete: true });
  }
}

/**
 * Runs queued webhook jobs straight away (no BullMQ round trip), so a webhook request has been processed when it
 * returns. Set `fail` to make enqueueing throw.
 */
export class InlinePaymentsQueue {
  processor?: PaymentsEventProcessor;
  jobs: StripeEventJob[] = [];
  fail = false;
  async enqueueStripeEvent(job: StripeEventJob): Promise<void> {
    if (this.fail) throw new Error('queue unavailable');
    this.jobs.push(job);
    await this.processor?.process(job);
  }
}

/** Records lifecycle scheduling instead of adding BullMQ jobs; specs run the lifecycle steps themselves. */
export class RecordingListingsQueue {
  scheduled: { id: number; availableFrom: string; collectionEnd: string }[] =
    [];
  schedule(l: ScheduleInput): Promise<void> {
    this.scheduled.push({
      id: l.id,
      availableFrom: l.availableFrom.toISOString(),
      collectionEnd: l.collectionEnd.toISOString(),
    });
    return Promise.resolve();
  }
  imports: number[] = [];
  enqueueImport(jobId: number): Promise<void> {
    this.imports.push(jobId);
    return Promise.resolve();
  }
}

/** Records reservation expiry and no-show scheduling; specs call the services themselves. */
export class RecordingOrdersQueue {
  scheduled: { orderId: number; expiresAt: string }[] = [];
  noShows: { orderId: number; dueAt: string }[] = [];
  windows: { siteId: number; windowStart: string; noticeAt: string }[] = [];
  scheduleExpiry(orderId: number, expiresAt: Date): Promise<void> {
    this.scheduled.push({ orderId, expiresAt: expiresAt.toISOString() });
    return Promise.resolve();
  }
  scheduleWindowStarting(
    siteId: number,
    windowStart: Date,
    noticeAt: Date,
    now: Date,
  ): Promise<void> {
    if (noticeAt > now)
      this.windows.push({
        siteId,
        windowStart: windowStart.toISOString(),
        noticeAt: noticeAt.toISOString(),
      });
    return Promise.resolve();
  }
  scheduleNoShow(orderId: number, dueAt: Date): Promise<void> {
    this.noShows.push({ orderId, dueAt: dueAt.toISOString() });
    return Promise.resolve();
  }
}

/** Records payout enqueues; specs call PayoutService.pay / sweep themselves. */
export class RecordingPayoutsQueue {
  enqueued: number[] = [];
  refunds: number[] = [];
  enqueue(orderId: number): Promise<void> {
    this.enqueued.push(orderId);
    return Promise.resolve();
  }
  enqueueRefund(refundId: number): Promise<void> {
    this.refunds.push(refundId);
    return Promise.resolve();
  }
}

/** Records socket emits (S8 will send them). */
export class RecordingRealtime implements SaversRealtime {
  events: ListingUpdatedEvent[] = [];
  orders: OrderCreatedEvent[] = [];
  collected: OrderCollectedEvent[] = [];
  noShows: OrderNoShowEvent[] = [];
  cancelled: OrderCancelledEvent[] = [];
  listingUpdated(event: ListingUpdatedEvent): void {
    this.events.push(event);
  }
  orderCreated(event: OrderCreatedEvent): void {
    this.orders.push(event);
  }
  orderCollected(event: OrderCollectedEvent): void {
    this.collected.push(event);
  }
  orderNoShow(event: OrderNoShowEvent): void {
    this.noShows.push(event);
  }
  orderCancelled(event: OrderCancelledEvent): void {
    this.cancelled.push(event);
  }
}

/** Counts dispatcher nudges instead of adding BullMQ jobs. */
export class RecordingOutboxQueue {
  nudges = 0;
  nudge(): void {
    this.nudges++;
  }
}

export interface SaversTestApp {
  app: INestApplication;
  prisma: PrismaService;
  clock: FixedClock;
  s3: FakeS3Service;
  payments: FakePaymentProvider;
  notifier: RecordingNotifier;
  queue: InlinePaymentsQueue;
  listingsQueue: RecordingListingsQueue;
  realtime: RecordingRealtime;
  outboxQueue: RecordingOutboxQueue;
  ordersQueue: RecordingOrdersQueue;
  payoutsQueue: RecordingPayoutsQueue;
  connectQueue: RecordingConnectListingQueue;
  token(payload: Partial<Jwtpayload> & { sub: number }): string;
  close(): Promise<void>;
}

/** S11 Donate now: the Connect listing queue (new-listing fan-out, expiry) records instead of reaching Redis. */
export class RecordingConnectListingQueue {
  newListings: { listingId: number }[] = [];
  expiries: number[] = [];
  async onModuleInit(): Promise<void> {}
  async enqueueNewListing(payload: { listingId: number }): Promise<void> {
    this.newListings.push(payload);
  }
  async enqueueListingExpiry(listingId: number): Promise<void> {
    this.expiries.push(listingId);
  }
  async enqueueExpireSiteNotifications(): Promise<void> {}
}

export interface SaversAppOptions {
  /** S8c socket specs: the real `/savers` gateway and Redis fan-out instead of RecordingRealtime. */
  realSocket?: boolean;
  /** Sell More specs add their module and overrides on top of the same app. */
  imports?: Type<unknown>[];
  configure?: (builder: TestingModuleBuilder) => void;
}

export async function createSaversApp(
  now: Date,
  options: SaversAppOptions = {},
): Promise<SaversTestApp> {
  assertTestDatabaseUrl(process.env.DATABASE_URL);
  const clock = new FixedClock(now);
  const s3 = new FakeS3Service();
  const payments = new FakePaymentProvider();
  const notifier = new RecordingNotifier();
  const queue = new InlinePaymentsQueue();
  const listingsQueue = new RecordingListingsQueue();
  const realtime = new RecordingRealtime();
  const outboxQueue = new RecordingOutboxQueue();
  const ordersQueue = new RecordingOrdersQueue();
  const payoutsQueue = new RecordingPayoutsQueue();
  const connectQueue = new RecordingConnectListingQueue();
  const builder = Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      // PaymentsModule registers a queue; jobs never reach Redis in specs (InlinePaymentsQueue).
      BullModule.forRoot({
        prefix: '{svforb-test}',
        connection: { url: process.env.REDIS_URL, maxRetriesPerRequest: null },
      }),
      PrismaModule,
      RedisModule,
      HttpCacheModule,
      PassportModule,
      TestSubscriptionsModule,
      SaversModule,
      InternalApiModule,
      ...(options.imports ?? []),
    ],
    providers: [JwtStrategy],
  })
    .overrideProvider(SaversClock)
    .useValue(clock)
    .overrideProvider('S3_CLIENT')
    .useValue({})
    .overrideProvider(S3Service)
    .useValue(s3)
    .overrideProvider(PAYMENT_PROVIDER)
    .useValue(payments)
    .overrideProvider(SAVERS_BUSINESS_NOTIFIER)
    .useValue(notifier)
    .overrideProvider(PaymentsQueue)
    .useValue(queue)
    .overrideProvider(ListingsQueue)
    .useValue(listingsQueue)
    .overrideProvider(OutboxQueue)
    .useValue(outboxQueue)
    .overrideProvider(OrdersQueue)
    .useValue(ordersQueue)
    // No BullMQ worker for orders either: specs drive expiry directly.
    .overrideProvider(OrdersWorker)
    .useValue({})
    .overrideProvider(PayoutsQueue)
    .useValue(payoutsQueue)
    .overrideProvider(PayoutsWorker)
    .useValue({})
    // No BullMQ worker: a 5 s tick must not race the specs that run the dispatcher.
    .overrideProvider(OutboxWorker)
    .useValue({})
    // S11: SaversModule imports the Connect listing module (Donate now); its workers never run in specs.
    .overrideProvider(ListingQueueService)
    .useValue(connectQueue)
    .overrideProvider(ListingWorker)
    .useValue({})
    .overrideProvider(EnterpriseWorker)
    .useValue({})
    .overrideProvider(EmailWorker)
    .useValue({})
    .overrideProvider(NotificationWorker)
    .useValue({})
    .overrideProvider(BillingWorker)
    .useValue({});
  // Socket specs keep the real gateway + Redis fan-out; every other spec records emits.
  if (!options.realSocket)
    builder.overrideProvider(SAVERS_REALTIME).useValue(realtime);
  options.configure?.(builder);
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication({ logger: false, rawBody: true });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  // Listen once, on 127.0.0.1. Left unbound, supertest binds a new random port on every interface per request,
  // and on a developer machine that port can already be held on 127.0.0.1 by another local app, which then
  // answers instead (random 404s / hangs). Binding to 127.0.0.1 lets the OS skip ports in use there.
  await app.listen(0, '127.0.0.1');
  queue.processor = app.get(PaymentsEventProcessor);

  const jwt = new JwtService({ secret: process.env.JWT_SECRET });
  return {
    app,
    prisma: app.get(PrismaService),
    clock,
    s3,
    payments,
    notifier,
    queue,
    listingsQueue,
    realtime,
    outboxQueue,
    ordersQueue,
    payoutsQueue,
    connectQueue,
    token: (payload) =>
      jwt.sign(
        {
          email: 'e2e@example.test',
          platformRole: PlatformRole.ORG_USER,
          ...payload,
        },
        { expiresIn: '1h' },
      ),
    close: async () => {
      // Wait for Redis to finish closing so its "closed" log lands before Jest tears down.
      const redis = app.get(RedisService).getClient();
      const ended = new Promise((resolve) => redis.once('end', resolve));
      await app.close();
      await ended;
    },
  };
}

export { EnterpriseRole, OrgRole, OrgType, PlatformRole, SiteRole };
