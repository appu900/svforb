import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { RedisService } from '../../../infra/redis/redis.service';
import { SaversGateway } from './savers.gateway';
import {
  ListingUpdatedEvent,
  OrderCancelledEvent,
  OrderCollectedEvent,
  OrderCreatedEvent,
  OrderNoShowEvent,
  SAVERS_SOCKET_EVENT,
  SaversRealtime,
} from './savers-realtime';

interface Envelope {
  event: string;
  payload: { siteId: number };
}

/**
 * Delivers Savers socket events from any process (HTTP handler or BullMQ job) to sockets on every process: publish to a
 * Redis channel, and each process emits what it receives to its own `/savers` site room. Scoped to Savers on purpose
 * (a socket.io adapter would change the existing `/listings` gateway too). Pub/sub ignores the Redis database
 * number, so the channel carries it. Never throws: the apps also poll every 15 s (ARCHITECTURE §7).
 */
@Injectable()
export class RedisSaversRealtime implements SaversRealtime, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisSaversRealtime.name);
  private subscriber: Redis | null = null;

  constructor(
    private readonly redis: RedisService,
    private readonly gateway: SaversGateway,
  ) {}

  private get channel(): string {
    return `savers:realtime:db${this.redis.getClient().options.db ?? 0}`;
  }

  async onModuleInit(): Promise<void> {
    try {
      this.subscriber = this.redis.getClient().duplicate();
      this.subscriber.on('message', (_channel: string, raw: string) => this.deliver(raw));
      this.subscriber.on('error', (err: Error) => this.logger.warn(`Savers realtime subscriber: ${err.message}`));
      await this.subscriber.subscribe(this.channel);
    } catch (err) {
      this.logger.warn(`Savers realtime is local-only: ${(err as Error).message}`);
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

  listingUpdated(event: ListingUpdatedEvent): void {
    this.publish(SAVERS_SOCKET_EVENT.LISTING_UPDATED, event);
  }

  orderCreated(event: OrderCreatedEvent): void {
    this.publish(SAVERS_SOCKET_EVENT.ORDER_CREATED, event);
  }

  orderCollected(event: OrderCollectedEvent): void {
    this.publish(SAVERS_SOCKET_EVENT.ORDER_COLLECTED, event);
  }

  orderNoShow(event: OrderNoShowEvent): void {
    this.publish(SAVERS_SOCKET_EVENT.ORDER_NO_SHOW, event);
  }

  orderCancelled(event: OrderCancelledEvent): void {
    this.publish(SAVERS_SOCKET_EVENT.ORDER_CANCELLED, event);
  }

  private publish(event: string, payload: { siteId: number }): void {
    const envelope: Envelope = { event, payload };
    if (!this.subscriber) {
      this.gateway.emitToSite(payload.siteId, event, payload);
      return;
    }
    this.redis
      .getClient()
      .publish(this.channel, JSON.stringify(envelope))
      .catch((err: Error) => {
        this.logger.warn(`Savers realtime publish failed, local delivery only: ${err.message}`);
        this.gateway.emitToSite(payload.siteId, event, payload);
      });
  }

  private deliver(raw: string): void {
    try {
      const { event, payload } = JSON.parse(raw) as Envelope;
      if (typeof event === 'string' && Number.isInteger(payload?.siteId)) this.gateway.emitToSite(payload.siteId, event, payload);
    } catch (err) {
      this.logger.warn(`Savers realtime: bad message: ${(err as Error).message}`);
    }
  }
}
