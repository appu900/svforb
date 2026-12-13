import { Module } from '@nestjs/common';
import { FeeService } from './fees/fee.service';
import { MarketSettingsService } from './markets/market-settings.service';
import { ABN_LOOKUP_PROVIDER, NoAbnLookupProvider } from './verification/abn-lookup.provider';
import { VerificationService } from './verification/verification.service';

/**
 * Shared marketplace foundations (brief §35): markets/settings, fee engine, verification.
 * No routes in S1; Savers modules import this. PrismaModule and RedisModule are global.
 */
@Module({
  providers: [
    MarketSettingsService,
    FeeService,
    VerificationService,
    { provide: ABN_LOOKUP_PROVIDER, useClass: NoAbnLookupProvider },
  ],
  exports: [MarketSettingsService, FeeService, VerificationService],
})
export class MarketplaceCoreModule {}
