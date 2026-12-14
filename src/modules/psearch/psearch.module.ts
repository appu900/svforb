import { Module }               from '@nestjs/common';
import { PrismaModule } from '../../infra/prisma/prisma.module';
import { RedisModule } from '../../infra/redis/redis.module';
import { ProximityService } from './psearch.service';

@Module({
  imports:     [PrismaModule, RedisModule],
  providers:   [ProximityService],
  exports:     [ProximityService],
})
export class ProximityModule {}