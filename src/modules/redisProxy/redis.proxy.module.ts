import { Module } from '@nestjs/common';
import { RedisProxyService } from './redis.proxy,service';
import { RedisService } from '../../infra/redis/redis.service';
import { RedisModule } from '../../infra/redis/redis.module';

@Module({
  imports: [RedisModule],
  providers: [RedisProxyService],
})
export class RedisProxyModule {}
