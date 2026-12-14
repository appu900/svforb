import * as fs from 'fs';
import * as path from 'path';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RedisService } from '../../infra/redis/redis.service';
import { SaversClock } from '../savers/savers-clock';
import { ConsumerContextService, decodeConsumerName } from './consumer-context.service';
import { canonicalString, hmacHex, parseInternalKeys, sha256Hex, signatureMatches, signedHeaders } from './hmac';
import { InternalHmacGuard, InternalRequest } from './hmac.guard';

/** The shared cross-repo vector (master contracts/fixtures/hmac.json, synced into docs/savers/). */
const VECTOR = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../docs/savers/contracts/fixtures/hmac.json'), 'utf8')) as {
  secret: string;
  keyId: string;
  method: string;
  pathWithQuery: string;
  timestamp: string;
  nonce: string;
  rawBody: string;
  bodySha256: string;
  canonicalString: string;
  signature: string;
  headers: Record<string, string>;
};

describe('internal HMAC (ARCHITECTURE §4)', () => {
  it('reproduces the shared hmac.json vector exactly', () => {
    expect(sha256Hex(VECTOR.rawBody)).toBe(VECTOR.bodySha256);
    const canonical = canonicalString(VECTOR.method, VECTOR.pathWithQuery, VECTOR.timestamp, VECTOR.nonce, VECTOR.bodySha256);
    expect(canonical).toBe(VECTOR.canonicalString);
    expect(hmacHex(VECTOR.secret, canonical)).toBe(VECTOR.signature);
    const headers = signedHeaders({
      keyId: VECTOR.keyId,
      secret: VECTOR.secret,
      method: VECTOR.method,
      pathWithQuery: VECTOR.pathWithQuery,
      body: VECTOR.rawBody,
      now: new Date(Number(VECTOR.timestamp)),
      nonce: VECTOR.nonce,
    });
    expect(headers['X-Saveful-Signature']).toBe(VECTOR.signature);
  });

  it('signatureMatches is strict about format and length', () => {
    expect(signatureMatches(VECTOR.signature, VECTOR.signature.toUpperCase())).toBe(true);
    expect(signatureMatches(VECTOR.signature, VECTOR.signature.slice(0, 62))).toBe(false);
    expect(signatureMatches(VECTOR.signature, 'z'.repeat(64))).toBe(false);
  });

  it('parseInternalKeys: rotation keys per client; bad entries reported by key id only', () => {
    const { keys, problems } = parseInternalKeys(
      JSON.stringify({
        SV1_2026A: { client: 'SV1', secret: 'a'.repeat(32) },
        SV1_2026B: { client: 'SV1', secret: 'b'.repeat(32) },
        INDIA_WEB_2026A: { client: 'INDIA_WEB', secret: 'c'.repeat(32) },
        BAD_CLIENT: { client: 'OTHER', secret: 'd'.repeat(32) },
        SHORT: { client: 'SV1', secret: 'q9z-tiny' },
      }),
    );
    expect([...keys.keys()]).toEqual(['SV1_2026A', 'SV1_2026B', 'INDIA_WEB_2026A']);
    expect(problems).toHaveLength(2);
    expect(problems.join(' ')).not.toContain('q9z-tiny');
    expect(parseInternalKeys('{not json').problems).toEqual(['INTERNAL_HMAC_KEYS is not valid JSON']);
    expect(parseInternalKeys(undefined).keys.size).toBe(0);
  });

  it('decodeConsumerName: URI-decoded first name, blank or broken → null', () => {
    expect(decodeConsumerName('Ren%C3%A9e')).toBe('Renée');
    expect(decodeConsumerName('%E0%A4%A')).toBeNull();
    expect(decodeConsumerName('  ')).toBeNull();
  });
});

describe('InternalHmacGuard with the shared vector', () => {
  const previous = process.env.INTERNAL_HMAC_KEYS;
  let nonces: Set<string>;
  let consumers: { resolve: jest.Mock };
  let guard: InternalHmacGuard;

  const clock = { now: () => new Date(Number(VECTOR.timestamp) + 30_000) } as SaversClock;
  const reflector = { getAllAndOverride: () => ['SV1'] } as unknown as Reflector;

  function ctx(headers: Record<string, string>, over: Partial<InternalRequest> = {}): { context: ExecutionContext; req: InternalRequest } {
    const req = {
      method: VECTOR.method,
      originalUrl: VECTOR.pathWithQuery,
      path: VECTOR.pathWithQuery.split('?')[0],
      rawBody: Buffer.from(VECTOR.rawBody),
      headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
      ...over,
    } as unknown as InternalRequest;
    const context = {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => undefined,
      getClass: () => undefined,
    } as unknown as ExecutionContext;
    return { context, req };
  }

  beforeEach(() => {
    process.env.INTERNAL_HMAC_KEYS = JSON.stringify({ [VECTOR.keyId]: { client: 'SV1', secret: VECTOR.secret } });
    nonces = new Set();
    const redis = {
      getClient: () => ({
        set: (key: string) => {
          if (nonces.has(key)) return Promise.resolve(null);
          nonces.add(key);
          return Promise.resolve('OK');
        },
      }),
    } as unknown as RedisService;
    consumers = { resolve: jest.fn((ref: string, displayName: string | null) => Promise.resolve({ id: 1, consumerRef: ref, displayName })) };
    guard = new InternalHmacGuard(reflector, redis, consumers as unknown as ConsumerContextService, clock);
  });

  afterAll(() => {
    process.env.INTERNAL_HMAC_KEYS = previous;
  });

  it('accepts the vector request, sets the client and resolves the consumer', async () => {
    const { context, req } = ctx(VECTOR.headers);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.internalClient).toBe('SV1');
    expect(consumers.resolve).toHaveBeenCalledWith('usr_665f1c2ab3d4e5f6a7b8c9d0', 'Mike');
  });

  it.each([
    ['tampered body', {}, { rawBody: Buffer.from(VECTOR.rawBody.replace('600', '1')) }],
    ['different query', {}, { originalUrl: '/api/v1/internal/savers/checkout?dryRun=true' }],
    ['unknown key', { 'X-Saveful-Key-Id': 'SV1_2025Z' }, {}],
    ['missing signature', { 'X-Saveful-Signature': '' }, {}],
    ['malformed consumer', { 'X-Saveful-Consumer': 'someone@example.com' }, {}],
  ])('refuses %s with 401 INTERNAL_AUTH_INVALID', async (_name, headers, req) => {
    const { context } = ctx({ ...VECTOR.headers, ...headers }, req as Partial<InternalRequest>);
    await expect(guard.canActivate(context)).rejects.toMatchObject({ response: { statusCode: 401, code: 'INTERNAL_AUTH_INVALID' } });
  });

  it('refuses a replayed nonce and a stale timestamp', async () => {
    await guard.canActivate(ctx(VECTOR.headers).context);
    await expect(guard.canActivate(ctx(VECTOR.headers).context)).rejects.toMatchObject({ response: { code: 'INTERNAL_AUTH_INVALID' } });
    const late = new InternalHmacGuard(
      reflector,
      { getClient: () => ({ set: () => Promise.resolve('OK') }) } as unknown as RedisService,
      consumers as unknown as ConsumerContextService,
      { now: () => new Date(Number(VECTOR.timestamp) + 300_001) } as SaversClock,
    );
    await expect(late.canActivate(ctx(VECTOR.headers).context)).rejects.toMatchObject({ response: { code: 'INTERNAL_AUTH_INVALID' } });
  });

  it('refuses a key whose client is not allowed on the route (INDIA_WEB on an SV1 route)', async () => {
    process.env.INTERNAL_HMAC_KEYS = JSON.stringify({ [VECTOR.keyId]: { client: 'INDIA_WEB', secret: VECTOR.secret } });
    await expect(guard.canActivate(ctx(VECTOR.headers).context)).rejects.toMatchObject({ response: { code: 'INTERNAL_AUTH_INVALID' } });
  });
});
