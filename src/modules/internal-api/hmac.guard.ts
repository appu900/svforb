import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Consumer } from '@prisma/client';
import { Request } from 'express';
import { RedisService } from '../../infra/redis/redis.service';
import { SaversClock } from '../savers/savers-clock';
import { internalAuthInvalid } from '../savers/savers.errors';
import { CONSUMER_REF, ConsumerContextService, decodeConsumerName } from './consumer-context.service';
import {
  HMAC_HEADER,
  HMAC_MAX_SKEW_MS,
  HMAC_NONCE_TTL_SECONDS,
  InternalClientName,
  InternalKey,
  canonicalString,
  hmacHex,
  parseInternalKeys,
  sha256Hex,
  signatureMatches,
} from './hmac';
import { INTERNAL_CLIENT_KEY } from './internal-client.decorator';

export type InternalRequest = Request & {
  rawBody?: Buffer;
  internalClient?: InternalClientName;
  internalKeyId?: string;
  /** Set when the caller sent `X-Saveful-Consumer` */
  consumer?: Consumer;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{12,14}$/;

/**
 * Authenticates sv1 / india-web calls to `/internal/*` (ARCHITECTURE §4, R-SEC-03, E17). Every failure is the same
 * 401 `INTERNAL_AUTH_INVALID`; the reason is logged (never a secret or signature). Order: key known and allowed on
 * the route → timestamp within ±300 s → timing-safe signature → nonce unused (Redis SET NX EX 600; checked last so
 * unsigned requests cannot burn nonces). A business JWT carries none of these headers and is refused like any other.
 */
@Injectable()
export class InternalHmacGuard implements CanActivate {
  private readonly logger = new Logger(InternalHmacGuard.name);
  private cachedRaw: string | undefined;
  private cachedKeys = new Map<string, InternalKey>();

  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
    private readonly consumers: ConsumerContextService,
    private readonly clock: SaversClock,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<InternalRequest>();
    const keyId = header(req, HMAC_HEADER.keyId);
    const timestamp = header(req, HMAC_HEADER.timestamp);
    const nonce = header(req, HMAC_HEADER.nonce);
    const signature = header(req, HMAC_HEADER.signature);
    if (!keyId || !timestamp || !nonce || !signature) return this.deny(req, 'missing headers');

    const key = this.keys().get(keyId);
    if (!key) return this.deny(req, 'unknown key id', keyId);
    const allowed = this.reflector.getAllAndOverride<InternalClientName[] | undefined>(INTERNAL_CLIENT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!allowed?.includes(key.client)) return this.deny(req, 'client not allowed on this route', keyId);

    if (!TIMESTAMP.test(timestamp)) return this.deny(req, 'malformed timestamp', keyId);
    if (Math.abs(this.clock.now().getTime() - Number(timestamp)) > HMAC_MAX_SKEW_MS) return this.deny(req, 'stale timestamp', keyId);
    if (!UUID.test(nonce)) return this.deny(req, 'malformed nonce', keyId);

    const bodyHash = sha256Hex(req.rawBody ?? Buffer.alloc(0));
    const expected = hmacHex(key.secret, canonicalString(req.method, req.originalUrl, timestamp, nonce, bodyHash));
    if (!signatureMatches(expected, signature)) return this.deny(req, 'bad signature', keyId);

    const fresh = await this.redis
      .getClient()
      .set(`savers:internal:nonce:${keyId}:${nonce.toLowerCase()}`, '1', 'EX', HMAC_NONCE_TTL_SECONDS, 'NX');
    if (fresh !== 'OK') return this.deny(req, 'replayed nonce', keyId);

    req.internalClient = key.client;
    req.internalKeyId = keyId;

    const consumerRef = header(req, HMAC_HEADER.consumer);
    if (consumerRef !== undefined) {
      if (!CONSUMER_REF.test(consumerRef)) return this.deny(req, 'malformed consumer ref', keyId);
      req.consumer = await this.consumers.resolve(consumerRef, decodeConsumerName(header(req, HMAC_HEADER.consumerName)));
    }
    return true;
  }

  private keys(): Map<string, InternalKey> {
    const raw = process.env.INTERNAL_HMAC_KEYS;
    if (raw !== this.cachedRaw) {
      const { keys, problems } = parseInternalKeys(raw);
      for (const p of problems) this.logger.error(`INTERNAL_HMAC_KEYS: ${p}`);
      this.cachedRaw = raw;
      this.cachedKeys = keys;
    }
    return this.cachedKeys;
  }

  private deny(req: InternalRequest, reason: string, keyId?: string): never {
    this.logger.warn(JSON.stringify({ msg: 'internal auth refused', reason, keyId: keyId ?? null, method: req.method, path: req.path }));
    throw internalAuthInvalid();
  }
}

function header(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}
