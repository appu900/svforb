/**
 * S15 load test (k6, not npm): 200 concurrent buyers on 50 listings of 2 units (100 units in all), through the same
 * signed internal checkout sv1 uses. LOCAL TEST STACK ONLY: see test/load/README.md.
 *
 * Pass criteria (MILESTONES S15): no oversell (checked afterwards by `npm run savers:load-fixtures -- --verify`),
 * p95 checkout < 800 ms, zero 5xx. Every request gets 201 (reserved) or 409 SAVERS_INSUFFICIENT_STOCK.
 *
 *   k6 run -e BASE_URL=http://localhost:3999 test/load/savers-checkout.js
 */
import http from 'k6/http';
import crypto from 'k6/crypto';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const fixtures = JSON.parse(open('./fixtures.json'));
const BASE = __ENV.BASE_URL || 'http://localhost:3999';
// Test-only key from .env.test / contracts/fixtures/hmac.json. Never a real secret.
const KEY_ID = __ENV.HMAC_KEY_ID || 'SV1_2026A';
const SECRET = __ENV.HMAC_SECRET || 'test-secret-do-not-use-in-prod';
const PATH = '/api/v1/internal/savers/checkout';

const serverErrors = new Counter('server_errors');
const reserved = new Counter('reserved');
const soldOut = new Counter('sold_out');
const other = new Counter('other_status');

export const options = {
  scenarios: {
    buyers: { executor: 'per-vu-iterations', vus: 200, iterations: 1, maxDuration: '2m' },
  },
  // Keep-alive per VU (the default), so the checkout reuses the warm-up connection.
  noConnectionReuse: false,
  thresholds: {
    'http_req_duration{name:checkout}': ['p(95)<800'],
    server_errors: ['count==0'],
    other_status: ['count==0'],
  },
};

function hex(n) {
  return crypto.hexEncode(crypto.randomBytes(n));
}

function uuid() {
  const h = hex(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** All buyers fire at this instant (ms), after each has opened its keep-alive connection. */
export function setup() {
  return { startAt: Date.now() + 4000 }; // under Node's 5 s keep-alive timeout, so warm connections are still open
}

export default function (data) {
  // Open the connection first, spread over 3 s: a laptop's listen backlog (macOS somaxconn 128) resets a burst of 200
  // brand-new TCP connections before the app sees them. In production the load balancer keeps connections open.
  sleep(Math.random() * 3);
  http.get(`${BASE}/api/v1/health`, { tags: { name: 'warmup' } });
  const wait = data.startAt - Date.now();
  if (wait > 0) sleep(wait / 1000);

  // Two buyers per listing on average, picked at random: plenty of contention on each one.
  const listingId = fixtures.listings[Math.floor(Math.random() * fixtures.listings.length)];
  const body = JSON.stringify({
    siteRef: fixtures.siteRef,
    lines: [{ listingId, quantity: 1 }],
    fulfilmentType: 'SELF_COLLECT',
    termsAccepted: true,
    saveCard: false,
    expectedTotalMinor: fixtures.priceMinor,
  });
  const ts = String(Date.now());
  const nonce = uuid();
  const canonical = `POST\n${PATH}\n${ts}\n${nonce}\n${crypto.sha256(body, 'hex')}`;
  const res = http.post(`${BASE}${PATH}`, body, {
    tags: { name: 'checkout' },
    headers: {
      'Content-Type': 'application/json',
      'X-Saveful-Key-Id': KEY_ID,
      'X-Saveful-Timestamp': ts,
      'X-Saveful-Nonce': nonce,
      'X-Saveful-Signature': crypto.hmac('sha256', SECRET, canonical, 'hex'),
      'X-Saveful-Consumer': `usr_${hex(12)}`,
      'X-Saveful-Consumer-Name': 'Load',
      'Idempotency-Key': uuid(),
    },
  });
  if (res.status >= 500) serverErrors.add(1);
  if (res.status === 201) reserved.add(1);
  if (res.status === 409) soldOut.add(1);
  if (res.status !== 201 && res.status !== 409) other.add(1, { status: String(res.status) });
  if (res.status !== 201 && res.status !== 409 && __ENV.DEBUG) console.log(`status ${res.status}: ${String(res.body).slice(0, 200)}`);
  check(res, {
    '201 reserved or 409 sold out': (r) =>
      r.status === 201 || (r.status === 409 && String(r.body).includes('SAVERS_INSUFFICIENT_STOCK')),
  });
}
