import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';

/**
 * Service-to-service request signing (ARCHITECTURE §4, R-SEC-03). Used by InternalHmacGuard (sv1 / india-web →
 * svforb) and by the outbox dispatcher (svforb → sv1). Shared test vector: contracts/fixtures/hmac.json.
 *
 * signature = hex(HMAC-SHA256(secret, `${method}\n${pathWithQuery}\n${timestamp}\n${nonce}\n${sha256hex(rawBody)}`))
 */
export const HMAC_HEADER = {
  keyId: 'x-saveful-key-id',
  timestamp: 'x-saveful-timestamp',
  nonce: 'x-saveful-nonce',
  signature: 'x-saveful-signature',
  consumer: 'x-saveful-consumer',
  consumerName: 'x-saveful-consumer-name',
} as const;

/** |now − timestamp| allowed, in ms. */
export const HMAC_MAX_SKEW_MS = 300_000;
/** A nonce is remembered for twice the skew window, so a replay is caught for as long as its timestamp is valid. */
export const HMAC_NONCE_TTL_SECONDS = 600;

export const INTERNAL_CLIENTS = ['SV1', 'INDIA_WEB'] as const;
export type InternalClientName = (typeof INTERNAL_CLIENTS)[number];

export interface InternalKey {
  keyId: string;
  client: InternalClientName;
  secret: string;
}

export function sha256Hex(body: Buffer | string): string {
  return createHash('sha256').update(body).digest('hex');
}

export function canonicalString(method: string, pathWithQuery: string, timestamp: string, nonce: string, bodySha256: string): string {
  return `${method.toUpperCase()}\n${pathWithQuery}\n${timestamp}\n${nonce}\n${bodySha256}`;
}

export function hmacHex(secret: string, canonical: string): string {
  return createHmac('sha256', secret).update(canonical).digest('hex');
}

/** Constant-time comparison of two hex signatures; false for anything that is not 64 hex chars. */
export function signatureMatches(expectedHex: string, givenHex: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(givenHex)) return false;
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(givenHex.toLowerCase(), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface SignInput {
  keyId: string;
  secret: string;
  method: string;
  pathWithQuery: string;
  body: Buffer | string;
  now: Date;
  nonce?: string;
}

/** Headers for an outgoing signed request (header names as in ARCHITECTURE §4). */
export function signedHeaders(input: SignInput): Record<string, string> {
  const timestamp = String(input.now.getTime());
  const nonce = input.nonce ?? randomUUID();
  const signature = hmacHex(input.secret, canonicalString(input.method, input.pathWithQuery, timestamp, nonce, sha256Hex(input.body)));
  return {
    'X-Saveful-Key-Id': input.keyId,
    'X-Saveful-Timestamp': timestamp,
    'X-Saveful-Nonce': nonce,
    'X-Saveful-Signature': signature,
  };
}

/**
 * Parses `INTERNAL_HMAC_KEYS` = `{ "<keyId>": { "client": "SV1"|"INDIA_WEB", "secret": "…" } }`. Several key ids may
 * belong to one client (rotation). Malformed JSON or entries are skipped and reported by name only, never by value.
 */
export function parseInternalKeys(raw: string | undefined): { keys: Map<string, InternalKey>; problems: string[] } {
  const keys = new Map<string, InternalKey>();
  const problems: string[] = [];
  if (!raw?.trim()) return { keys, problems };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { keys, problems: ['INTERNAL_HMAC_KEYS is not valid JSON'] };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { keys, problems: ['INTERNAL_HMAC_KEYS must be a JSON object'] };
  }
  for (const [keyId, entry] of Object.entries(parsed as Record<string, unknown>)) {
    const e = entry as { client?: unknown; secret?: unknown } | null;
    const client = e?.client;
    const secret = e?.secret;
    if (typeof client !== 'string' || !(INTERNAL_CLIENTS as readonly string[]).includes(client)) {
      problems.push(`key ${keyId}: unknown client`);
      continue;
    }
    if (typeof secret !== 'string' || secret.length < 16) {
      problems.push(`key ${keyId}: secret missing or shorter than 16 characters`);
      continue;
    }
    keys.set(keyId, { keyId, client: client as InternalClientName, secret });
  }
  return { keys, problems };
}
