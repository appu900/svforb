/**
 * S6 outbox → sv1 (E18, ARCHITECTURE §4, CONTRACT §F) against a mock sv1 on 127.0.0.1: signed batches of ≤ 50,
 * retries with backoff while sv1 is down, delivered once it is back, DEAD after 12 attempts, nothing lost when the
 * process dies mid-batch. Event payloads are the real S5 ones (publish, restock) and are written to the contract
 * fixtures under `npm run savers:contract:write`.
 */
import * as http from 'http';
import { AddressInfo } from 'net';
import { OrgType, OutboxStatus, SaversListingStatus } from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { canonicalString, hmacHex, sha256Hex, signatureMatches } from '../../src/modules/internal-api/hmac';
import { EVENT_DATA_SCHEMAS, EventsBatchSchema } from '../../src/modules/internal-api/contract/internal-savers.contract';
import { OUTBOX_CLAIM_LEASE_MS, OUTBOX_MAX_ATTEMPTS, outboxRetryDelayMs } from '../../src/modules/outbox/outbox.constants';
import { OutboxDispatcher } from '../../src/modules/outbox/outbox.dispatcher';
import { OutboxService } from '../../src/modules/outbox/outbox.service';
import { ListingsService, runAfter } from '../../src/modules/savers/listings/listings.service';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const EVENTS_PATH = '/api/internal/savers/events';
/** Test-only pair; sv1 holds the same (SVFORB_EVENTS_KEY_ID / SVFORB_EVENTS_HMAC_SECRET). */
const KEY_ID = 'SVFORB_2026A';
const SECRET = 'test-events-secret-do-not-use';

type Mode = 'down' | 'up' | 'acceptFirstOnly';
interface Received {
  eventIds: string[];
  signatureOk: boolean;
  body: unknown;
}

/** A minimal sv1 events receiver: verifies the HMAC like sv1's guard will, then answers per `mode`. */
class MockSv1 {
  mode: Mode = 'up';
  received: Received[] = [];
  private server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const h = (n: string) => String(req.headers[n] ?? '');
      const expected = hmacHex(SECRET, canonicalString(req.method ?? '', req.url ?? '', h('x-saveful-timestamp'), h('x-saveful-nonce'), sha256Hex(raw)));
      const body = JSON.parse(raw.toString('utf8')) as { events: { eventId: string }[] };
      const eventIds = body.events.map((e) => e.eventId);
      this.received.push({ eventIds, signatureOk: h('x-saveful-key-id') === KEY_ID && signatureMatches(expected, h('x-saveful-signature')), body });
      if (this.mode === 'down') {
        res.writeHead(500).end('{"message":"down"}');
        return;
      }
      const accepted = this.mode === 'acceptFirstOnly' ? eventIds.slice(0, 1) : eventIds;
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ accepted }));
    });
  });

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}${EVENTS_PATH}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  deliveries(eventId: string): number {
    return this.received.filter((r) => r.eventIds.includes(eventId)).length;
  }
}

describe('S6 outbox dispatcher → sv1 (E18, local test DB)', () => {
  let t: SaversTestApp;
  let sv1: MockSv1;
  let dispatcher: OutboxDispatcher;
  let orgId: number;
  let siteId: number;
  const saved: Record<string, string | undefined> = {};

  const at = (ms: number) => {
    t.clock.at = new Date(NOW.getTime() + ms);
  };
  const rows = () => t.prisma.outboxEvent.findMany({ orderBy: { id: 'asc' } });
  /** A real `savers.listing.published` row, written the way S5's publish writes it. */
  const published = async (name = 'Bakery Bag') => {
    const l = await insertListing(t.prisma, { organisationId: orgId, siteId, lat: -37.8136, lng: 144.9631, name });
    await t.prisma.$transaction((tx) => t.app.get(ListingsService).publishedEvent(tx, l, NOW));
    return (await t.prisma.outboxEvent.findFirstOrThrow({ where: { aggregateId: l.publicId } })).eventId;
  };

  beforeAll(async () => {
    t = await createSaversApp(NOW);
    dispatcher = t.app.get(OutboxDispatcher);
    sv1 = new MockSv1();
    const url = await sv1.start();
    for (const k of ['SV1_EVENTS_URL', 'SV1_HMAC_KEY_ID', 'SV1_HMAC_SECRET']) saved[k] = process.env[k];
    process.env.SV1_EVENTS_URL = url;
    process.env.SV1_HMAC_KEY_ID = KEY_ID;
    process.env.SV1_HMAC_SECRET = SECRET;
  });

  afterAll(async () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await sv1.stop();
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    t.outboxQueue.nudges = 0;
    sv1.mode = 'up';
    sv1.received = [];
    await truncateSavers(t.prisma);
    await truncateTables(t.prisma, ['audit_logs', 'organisations', 'sites']);
    await seedSavers(t.prisma);
    orgId = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE })).id;
    siteId = (await createSite(t.prisma, orgId, { marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: -37.8136, longitude: 144.9631 })).id;
  });

  it('sends a signed CONTRACT §F batch; the real published / restocked payloads validate; insert nudges the dispatcher', async () => {
    await published();
    expect(t.outboxQueue.nudges).toBe(1);
    // Restock: a SOLD_OUT listing gets units back (S5 onRemainingChanged).
    const l = await insertListing(t.prisma, { organisationId: orgId, siteId, lat: -37.8136, lng: 144.9631, name: 'Back again', status: SaversListingStatus.SOLD_OUT });
    const effects: (() => Promise<void>)[] = [];
    await t.prisma.$transaction((tx) => t.app.get(ListingsService).onRemainingChanged(tx, l, 0, 2, effects));
    await runAfter(effects, { warn: () => undefined } as never);

    const res = await dispatcher.dispatchDue();
    expect(res).toEqual({ batches: 1, delivered: 2, retrying: 0, dead: 0 });
    expect(sv1.received).toHaveLength(1);
    expect(sv1.received[0].signatureOk).toBe(true);
    const batch = EventsBatchSchema.parse(sv1.received[0].body);
    for (const e of batch.events) EVENT_DATA_SCHEMAS[e.type].parse(e.data);
    expect(batch.events.map((e) => e.type)).toEqual(['savers.listing.published', 'savers.listing.restocked']);
    expect(batch.events[0].data).toMatchObject({ siteRef: `site_${siteId}` });
    expect((await rows()).map((r) => [r.status, r.attempts, r.lastError])).toEqual([
      [OutboxStatus.DELIVERED, 1, null],
      [OutboxStatus.DELIVERED, 1, null],
    ]);
    for (const e of batch.events) recordFixture(`events/${e.type}.json`, { events: [e] });
  });

  it('E18: sv1 down for 10 minutes → retried with backoff, delivered once it returns, marked DELIVERED', async () => {
    const id = await published();
    sv1.mode = 'down';
    // Attempts at 0, +1 m, +3 m, +7 m (backoff 1, 2, 4 min); polling every 5 s in between sends nothing extra.
    let elapsed = 0;
    while (elapsed < 10 * 60_000) {
      at(elapsed);
      await dispatcher.dispatchDue();
      elapsed += 5_000;
    }
    expect(sv1.deliveries(id)).toBe(4);
    let [row] = await rows();
    expect(row).toMatchObject({ status: OutboxStatus.FAILED, attempts: 4, lastError: 'HTTP 500' });
    expect(row.nextAttemptAt.getTime()).toBe(7 * 60_000 + NOW.getTime() + outboxRetryDelayMs(4));

    sv1.mode = 'up';
    at(15 * 60_000);
    expect(await dispatcher.dispatchDue()).toEqual({ batches: 1, delivered: 1, retrying: 0, dead: 0 });
    [row] = await rows();
    expect(row).toMatchObject({ status: OutboxStatus.DELIVERED, attempts: 5, lastError: null });
    at(60 * 60_000);
    await dispatcher.dispatchDue();
    expect(sv1.deliveries(id)).toBe(5); // never sent again once delivered
  });

  it('only what sv1 accepts is DELIVERED; the rest is retried', async () => {
    const first = await published('One');
    const second = await published('Two');
    sv1.mode = 'acceptFirstOnly';
    expect(await dispatcher.dispatchDue()).toEqual({ batches: 1, delivered: 1, retrying: 1, dead: 0 });
    const byId = new Map((await rows()).map((r) => [r.eventId, r]));
    expect(byId.get(first)).toMatchObject({ status: OutboxStatus.DELIVERED });
    expect(byId.get(second)).toMatchObject({ status: OutboxStatus.FAILED, attempts: 1, lastError: 'not accepted by sv1' });
  });

  it('12 failed attempts → DEAD with an alert log; backoff tops out at 6 h', async () => {
    await published();
    sv1.mode = 'down';
    const errors: string[] = [];
    const logger = (dispatcher as unknown as { logger: { error: (m: string) => void } }).logger;
    const spy = jest.spyOn(logger, 'error').mockImplementation((m: string) => void errors.push(m));
    let clock = 0;
    for (let attempt = 1; attempt <= OUTBOX_MAX_ATTEMPTS; attempt++) {
      at(clock);
      await dispatcher.dispatchDue();
      clock += outboxRetryDelayMs(attempt);
    }
    spy.mockRestore();
    const [row] = await rows();
    expect(row).toMatchObject({ status: OutboxStatus.DEAD, attempts: 12 });
    expect(errors).toHaveLength(1);
    expect(JSON.parse(errors[0])).toMatchObject({ alert: 'SAVERS_OUTBOX_DEAD', eventId: row.eventId, attempts: 12 });
    expect(outboxRetryDelayMs(11)).toBe(6 * 60 * 60_000);
    at(clock + 24 * 60 * 60_000);
    sv1.mode = 'up';
    expect((await dispatcher.dispatchDue()).batches).toBe(0); // DEAD is left for an admin replay
  });

  it('process dies after claiming a batch: the rows come back after the lease and are delivered', async () => {
    const id = await published();
    const claimed = await dispatcher.claim(); // …and the process dies here
    expect(claimed.map((c) => c.eventId)).toEqual([id]);
    expect((await rows())[0].status).toBe(OutboxStatus.PENDING);
    expect((await dispatcher.dispatchDue()).batches).toBe(0); // another worker leaves leased rows alone
    at(OUTBOX_CLAIM_LEASE_MS);
    expect(await dispatcher.dispatchDue()).toMatchObject({ delivered: 1 });
    expect((await rows())[0].status).toBe(OutboxStatus.DELIVERED);
  });

  it('process dies after sv1 accepted but before marking: re-sent after the lease (at-least-once; sv1 dedupes by eventId)', async () => {
    const id = await published();
    const original = (dispatcher as unknown as { markDelivered: (r: unknown[]) => Promise<void> }).markDelivered;
    const spy = jest.spyOn(dispatcher as unknown as { markDelivered: (r: unknown[]) => Promise<void> }, 'markDelivered').mockRejectedValueOnce(new Error('killed'));
    await expect(dispatcher.dispatchDue()).rejects.toThrow('killed');
    spy.mockImplementation(original.bind(dispatcher));
    at(OUTBOX_CLAIM_LEASE_MS);
    await dispatcher.dispatchDue();
    spy.mockRestore();
    expect(sv1.deliveries(id)).toBe(2);
    expect((await rows())[0]).toMatchObject({ status: OutboxStatus.DELIVERED, attempts: 1 });
  });

  it('batches of at most 50, oldest first, all in one run', async () => {
    const outbox = t.app.get(OutboxService);
    await t.prisma.$transaction(async (tx) => {
      for (let i = 0; i < 120; i++) {
        await outbox.add(tx, { type: 'savers.listing.published', aggregateType: 'SaversListing', aggregateId: `bulk-${i}`, data: { n: i }, occurredAt: NOW });
      }
    });
    expect(await dispatcher.dispatchDue()).toEqual({ batches: 3, delivered: 120, retrying: 0, dead: 0 });
    expect(sv1.received.map((r) => r.eventIds.length)).toEqual([50, 50, 20]);
    const sent = sv1.received.flatMap((r) => r.eventIds);
    expect(sent).toEqual((await rows()).map((r) => r.eventId));
  });

  it('sv1 not configured: nothing is claimed, rows stay PENDING', async () => {
    await published();
    const url = process.env.SV1_EVENTS_URL;
    delete process.env.SV1_EVENTS_URL;
    try {
      expect((await dispatcher.dispatchDue()).batches).toBe(0);
    } finally {
      process.env.SV1_EVENTS_URL = url;
    }
    expect((await rows())[0]).toMatchObject({ status: OutboxStatus.PENDING, attempts: 0 });
    expect(sv1.received).toHaveLength(0);
  });
});
