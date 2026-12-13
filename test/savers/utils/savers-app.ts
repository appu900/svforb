/**
 * Boots a small Nest app around the real Savers HTTP layer for *.e2e-spec.ts:
 * real JWT strategy, ValidationPipe (as main.ts), subscription write gate, HTTP cache, Prisma on the test DB,
 * Redis DB 5, a fake S3 presigner. Skips the rest of AppModule (firebase, queues, Stripe), which Savers routes do not need.
 * Only ever run under test/setup-env.ts, which refuses any non-test DATABASE_URL.
 */
import { Global, INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { EnterpriseRole, OrgRole, OrgType, PlatformRole, SiteRole } from '@prisma/client';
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
import { assertTestDatabaseUrl } from '../../../scripts/assert-test-db';

/** SubscriptionsModule without its controller, notification and auth dependencies. */
@Global()
@Module({
  providers: [SubscriptionAccessService, { provide: APP_INTERCEPTOR, useClass: SubscriptionInterceptor }],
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
  createPresignedPut(folder: string, contentType: string, ext: string): Promise<{ uploadUrl: string; url: string }> {
    this.presigned.push({ folder, contentType, ext });
    const key = `${folder}/test-${this.presigned.length}.${ext}`;
    return Promise.resolve({
      uploadUrl: `https://test-bucket.s3.test.amazonaws.com/${key}?X-Amz-Signature=test`,
      url: `https://test-bucket.s3.test.amazonaws.com/${key}`,
    });
  }
}

export interface SaversTestApp {
  app: INestApplication;
  prisma: PrismaService;
  clock: FixedClock;
  s3: FakeS3Service;
  token(payload: Partial<Jwtpayload> & { sub: number }): string;
  close(): Promise<void>;
}

export async function createSaversApp(now: Date): Promise<SaversTestApp> {
  assertTestDatabaseUrl(process.env.DATABASE_URL);
  const clock = new FixedClock(now);
  const s3 = new FakeS3Service();
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      PrismaModule,
      RedisModule,
      HttpCacheModule,
      PassportModule,
      TestSubscriptionsModule,
      SaversModule,
    ],
    providers: [JwtStrategy],
  })
    .overrideProvider(SaversClock)
    .useValue(clock)
    .overrideProvider('S3_CLIENT')
    .useValue({})
    .overrideProvider(S3Service)
    .useValue(s3)
    .compile();

  const app = moduleRef.createNestApplication({ logger: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.init();

  const jwt = new JwtService({ secret: process.env.JWT_SECRET });
  return {
    app,
    prisma: app.get(PrismaService),
    clock,
    s3,
    token: (payload) =>
      jwt.sign({ email: 'e2e@example.test', platformRole: PlatformRole.ORG_USER, ...payload }, { expiresIn: '1h' }),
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
