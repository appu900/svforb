import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { DriversModule } from '../modules/drivers/drivers.module';
import { ListingGateway } from './listing.gateway';

@Module({
  imports: [
    DriversModule,
    // Verifies socket handshake tokens with the same secret AuthModule signs them with.
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({ secret: config.get<string>('JWT_SECRET') }),
    }),
  ],
  providers: [ListingGateway],
  exports: [ListingGateway],
})
export class GatewayModule {}
