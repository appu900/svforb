/**
 * SM12 load test (k6, not npm): 200 people searching and, in the middle of it, 50 businesses buying the same listing at the
 * same moment. LOCAL TEST STACK ONLY: see test/load/README.md.
 *
 * Pass: p95 of search < 800 ms and of buying < 1500 ms, no 5xx, and afterwards `npm run sell-more:load-fixtures -- --verify`
 * finds exactly 20 orders of 40 cartons. Every purchase gets 201 or 409.
 *
 *   k6 run -e BASE_URL=http://localhost:3999 test/load/sell-more-market.js
 */
import http from 'k6/http';
import crypto from 'k6/crypto';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const fixtures = JSON.parse(open('./sell-more.json'));
const BASE = `${__ENV.BASE_URL || 'http://localhost:3999'}/api/v1/sell-more`;
const SEARCHES = ['', 'q=yoghurt', 'category=DAIRY_EGGS', 'sort=PRICE_PER_KG', 'q=yog&distanceKm=50', 'page=2'];

const serverErrors = new Counter('server_errors');
const bought = new Counter('bought');
const soldOut = new Counter('sold_out');
const other = new Counter('other_status');

export const options = {
  scenarios: {
    searching: { executor: 'constant-vus', vus: 200, duration: '60s', exec: 'search' },
    buying: { executor: 'per-vu-iterations', vus: 50, iterations: 1, startTime: '20s', maxDuration: '40s', exec: 'buy' },
  },
  thresholds: {
    'http_req_duration{name:search}': ['p(95)<800'],
    'http_req_duration{name:buy}': ['p(95)<1500'],
    server_errors: ['count==0'],
    other_status: ['count==0'],
    bought: ['count==20'],
  },
};

const headers = (token, more) => Object.assign({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, more);

/** The API only takes a real UUID as Idempotency-Key. */
function uuid() {
  const h = crypto.hexEncode(crypto.randomBytes(16));
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function setup() {
  return { buyAt: Date.now() + 25000 };
}

export function search() {
  const buyer = fixtures.buyers[(__VU - 1) % fixtures.buyers.length];
  const token = buyer.tokens[Math.floor((__VU - 1) / fixtures.buyers.length) % buyer.tokens.length];
  if (__ITER === 0) sleep(Math.random() * 3); // people don't all arrive in the same millisecond
  const query = SEARCHES[Math.floor(Math.random() * SEARCHES.length)];
  const res = http.get(`${BASE}/market?siteId=${buyer.siteId}&${query}`, { headers: headers(token), tags: { name: 'search' } });
  if (res.status >= 500) serverErrors.add(1);
  check(res, { 'search 200': (r) => r.status === 200 });
  sleep(2 + Math.random());
}

export function buy(data) {
  const buyer = fixtures.buyers[exec.scenario.iterationInTest];
  const wait = data.buyAt - Date.now();
  if (wait > 0) sleep(wait / 1000);
  const body = { siteId: buyer.siteId, format: 'CARTON', quantity: 40, deliveryMethod: 'BUYER_COLLECTS', acceptedResaleLimits: ['NOT_FOR_RETAIL'], expectedGoodsMinor: 48000 };
  const res = http.post(`${BASE}/market/${fixtures.hotListing}/buy`, JSON.stringify(body), { headers: headers(buyer.tokens[0], { 'Idempotency-Key': uuid() }), tags: { name: 'buy' } });
  if (res.status === 201) bought.add(1);
  else if (res.status === 409) soldOut.add(1);
  else if (res.status >= 500) serverErrors.add(1);
  else other.add(1);
}
