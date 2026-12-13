import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { FeeService } from './fees/fee.service';
import { MarketSettingsService } from './markets/market-settings.service';
import { MarketplaceCoreModule } from './marketplace-core.module';
import { VerificationService } from './verification/verification.service';

/** Stands in for the real global PrismaModule and RedisModule. */
@Global()
@Module({
  providers: [
    { provide: PrismaService, useValue: {} },
    { provide: RedisService, useValue: {} },
  ],
  exports: [PrismaService, RedisService],
})
class FakeInfraModule {}

describe('MarketplaceCoreModule', () => {
  it('resolves its services with only the global Prisma and Redis modules', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [FakeInfraModule, MarketplaceCoreModule] }).compile();
    expect(moduleRef.get(MarketSettingsService)).toBeInstanceOf(MarketSettingsService);
    expect(moduleRef.get(FeeService)).toBeInstanceOf(FeeService);
    expect(moduleRef.get(VerificationService)).toBeInstanceOf(VerificationService);
  });
});
