import { Injectable } from '@nestjs/common';
import { signedHeaders } from '../internal-api/hmac';
import { OUTBOX_HTTP_TIMEOUT_MS } from './outbox.constants';

/** CONTRACT §F envelope. */
export interface OutboxEnvelope {
  eventId: string;
  type: string;
  occurredAt: string;
  version: number;
  data: Record<string, unknown>;
}

export type Sv1SendResult = { ok: true; accepted: string[] } | { ok: false; error: string };

export interface Sv1EventsConfig {
  url: URL;
  keyId: string;
  secret: string;
}

/**
 * POSTs event batches to sv1 `POST /api/internal/savers/events`, signed like sv1's own calls to svforb
 * (ARCHITECTURE §4) with `SV1_HMAC_KEY_ID` / `SV1_HMAC_SECRET`. Config is read on each call; unset → not configured.
 */
@Injectable()
export class Sv1EventsClient {
  config(): Sv1EventsConfig | null {
    const raw = process.env.SV1_EVENTS_URL?.trim();
    const keyId = process.env.SV1_HMAC_KEY_ID?.trim();
    const secret = process.env.SV1_HMAC_SECRET;
    if (!raw || !keyId || !secret) return null;
    try {
      const url = new URL(raw);
      return url.protocol === 'https:' || url.protocol === 'http:' ? { url, keyId, secret } : null;
    } catch {
      return null;
    }
  }

  async send(config: Sv1EventsConfig, events: OutboxEnvelope[], now: Date): Promise<Sv1SendResult> {
    const body = JSON.stringify({ events });
    const headers = signedHeaders({
      keyId: config.keyId,
      secret: config.secret,
      method: 'POST',
      pathWithQuery: `${config.url.pathname}${config.url.search}`,
      body,
      now,
    });
    let res: Response;
    try {
      res = await fetch(config.url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(OUTBOX_HTTP_TIMEOUT_MS),
      });
    } catch (err) {
      return { ok: false, error: `network: ${(err as Error).message}` };
    }
    const text = await res.text().catch(() => '');
    if (res.status !== 200) return { ok: false, error: `HTTP ${res.status}` };
    try {
      const parsed = JSON.parse(text) as { accepted?: unknown };
      if (!Array.isArray(parsed.accepted)) return { ok: false, error: 'reply has no accepted[]' };
      return { ok: true, accepted: parsed.accepted.filter((a): a is string => typeof a === 'string') };
    } catch {
      return { ok: false, error: 'reply is not JSON' };
    }
  }
}
