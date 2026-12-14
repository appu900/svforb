/**
 * Contract fixture writer (TESTING §5, S6 task 5). `npm run savers:contract:write` resolves SAVERS_MASTER_DIR and
 * passes `SAVERS_CONTRACT_OUT` = `<master>/contracts/fixtures`; specs then record real responses there. Otherwise
 * this does nothing. (A separate name, because test/setup-env.ts blanks keys that only the real .env defines.)
 */
import * as fs from 'fs';
import * as path from 'path';

const REL = /^(business|internal|events|admin|analytics)\/[a-z0-9._-]+\.json$/;

export function contractWriteEnabled(): boolean {
  return !!process.env.SAVERS_CONTRACT_OUT;
}

/**
 * Writes `value` to `<master>/contracts/fixtures/<rel>`. With `key`, merges it as one top-level entry (e.g.
 * `request`, `response200`, `response404NotAvailable`) so several specs can fill one file.
 */
export function recordFixture(rel: string, value: unknown, key?: string): void {
  if (!contractWriteEnabled()) return;
  if (!REL.test(rel)) throw new Error(`Unexpected fixture path: ${rel}`);
  const file = path.join(process.env.SAVERS_CONTRACT_OUT as string, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let out: unknown = value;
  if (key) {
    const existing: Record<string, unknown> = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>) : {};
    out = { ...existing, [key]: value };
  }
  fs.writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
}
