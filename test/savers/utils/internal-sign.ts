/** Signs internal (sv1 → svforb) requests for specs, exactly as sv1's SvforbClient will (ARCHITECTURE §4). */
import { signedHeaders } from '../../../src/modules/internal-api/hmac';

/** Matches .env.test INTERNAL_HMAC_KEYS (test-only value, also in contracts/fixtures/hmac.json). */
export const TEST_SV1_KEY = { keyId: 'SV1_2026A', secret: 'test-secret-do-not-use-in-prod' };

export function internalHeaders(
  method: string,
  pathWithQuery: string,
  body: string,
  now: Date,
  over: { keyId?: string; secret?: string; nonce?: string; consumer?: string; consumerName?: string } = {},
): Record<string, string> {
  const headers = signedHeaders({
    keyId: over.keyId ?? TEST_SV1_KEY.keyId,
    secret: over.secret ?? TEST_SV1_KEY.secret,
    method,
    pathWithQuery,
    body,
    now,
    nonce: over.nonce,
  });
  if (over.consumer) headers['X-Saveful-Consumer'] = over.consumer;
  if (over.consumerName) headers['X-Saveful-Consumer-Name'] = encodeURIComponent(over.consumerName);
  if (body) headers['Content-Type'] = 'application/json';
  return headers;
}
