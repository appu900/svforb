import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { RedisService } from '../../../infra/redis/redis.service';
import { SellMoreLive } from '../common/live';
import { SellMoreGateway } from './sell-more.gateway';

interface Envelope {
  organisationId: number;
  event: string;
  payload: object;
}

/** Live updates from any process to sockets on every process, as RedisSaversRealtime. Never throws: clients also refresh. */
@Injectable()
export class SellMoreRealtime implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SellMoreRealtime.name);
  private subscriber: Redis | null = null;

  constructor(
    private readonly redis: RedisService,
    private readonly gateway: SellMoreGateway,
    private readonly live: SellMoreLive,
  ) {}

  private get channel(): string {
    return `sell-more:realtime:db${this.redis.getClient().options.db ?? 0}`;
  }

  async onModuleInit(): Promise<void> {
    this.live.attach((organisationId, event, payload) => this.publish({ organisationId, event, payload }));
    try {
      const sub = this.redis.getClient().duplicate();
      sub.on('message', (_channel: string, raw: string) => this.deliver(raw));
      sub.on('error', (err: Error) => this.logger.warn(`Sell More realtime subscriber: ${err.message}`));
      await sub.subscribe(this.channel);
      this.subscriber = sub;
    } catch (err) {
      this.logger.warn(`Sell More realtime is local-only: ${(err as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    const sub = this.subscriber;
    this.subscriber = null;
    if (!sub) return;
    try {
      await sub.quit();
    } catch {
      sub.disconnect();
    }
  }

  private publish(e: Envelope): void {
    const local = () => this.gateway.emitTo(e.organisationId, e.event, e.payload);
    if (!this.subscriber) return local();
    this.redis
      .getClient()
      .publish(this.channel, JSON.stringify(e))
      .catch((err: Error) => {
        this.logger.warn(`Sell More realtime publish failed, local delivery only: ${err.message}`);
        local();
      });
  }

  private deliver(raw: string): void {
    try {
      const e = JSON.parse(raw) as Envelope;
      if (typeof e.event === 'string' && Number.isInteger(e.organisationId)) this.gateway.emitTo(e.organisationId, e.event, e.payload);
    } catch (err) {
      this.logger.warn(`Sell More realtime: bad message: ${(err as Error).message}`);
    }
  }
}
