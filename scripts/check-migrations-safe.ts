/**
 * npm run migrations:check — production migration safety (no data loss, old code keeps working).
 *
 * Reads the SQL files only; never connects to a database. Every migration from SINCE onwards (the Savers work and
 * anything later) must be **additive**: new tables, new nullable or defaulted columns, new indexes, new enum values,
 * foreign keys on new tables. The release runs `prisma migrate deploy` while the previous build may still be serving,
 * so a migration must also leave that build working.
 *
 * Refused (per statement, outside tables created by the same migration):
 *   DROP TABLE / COLUMN / TYPE / CONSTRAINT / INDEX, RENAME, ALTER COLUMN … TYPE, SET NOT NULL, DROP DEFAULT,
 *   TRUNCATE, DELETE, UPDATE, ADD COLUMN … NOT NULL without DEFAULT, ALTER TYPE … RENAME.
 * A refused statement that was reviewed by hand goes into REVIEWED with the reason (exact statement text).
 *
 * Exit 1 with the offending statements, else 0.
 */
import * as fs from 'fs';
import * as path from 'path';

/** First Savers migration: everything before it is already in production. */
const SINCE = '20261213120000';

/** Reviewed by hand: `<migration folder>|<statement, whitespace collapsed>` → why it is safe. */
const REVIEWED: Record<string, string> = {
  '20261213120000_savers_markets_fees_verification|UPDATE "sites" s SET "marketCode" = \'AU\' FROM "organisations" o WHERE s."organisationId" = o."id" AND o."region" = \'AU\' AND s."marketCode" IS NULL':
    'Backfills only the new, still-empty sites.marketCode column.',
  '20261213120000_savers_markets_fees_verification|UPDATE "organisations" o SET "timezone" = m."timezoneDefault" FROM "markets" m WHERE o."timezone" IS NULL AND o."region"::text = m."code"':
    'Backfills only the new organisations.timezone column where still null.',
  '20261216090000_savers_activation_payments|DROP INDEX "stripe_webhook_events_stripeEventId_key"':
    'Replaced by the (source, stripeEventId) unique index created just before; existing rows get source BILLING, so old and new builds both still dedupe billing events.',
};

/** UPDATEs whose text starts with this prefix were reviewed (the statement is long; see REVIEWED reasons). */
const REVIEWED_PREFIX: Record<string, string> = {
  '20261213120000_savers_markets_fees_verification|UPDATE "organisations" o SET "timezone" = first_site."timezone" FROM':
    'Backfills only the new organisations.timezone column from the organisation\'s first site.',
};

const RULES: [RegExp, string][] = [
  [/^DROP\s+(TABLE|TYPE|INDEX|VIEW|SCHEMA|EXTENSION)\b/i, 'drops an object'],
  [/\bDROP\s+COLUMN\b/i, 'drops a column (data loss)'],
  [/\bDROP\s+CONSTRAINT\b/i, 'drops a constraint'],
  [/\bRENAME\b/i, 'renames (the running build still uses the old name)'],
  [/\bALTER\s+COLUMN\s+"?\w+"?\s+(SET\s+DATA\s+)?TYPE\b/i, 'changes a column type (rewrite, possible data loss)'],
  [/\bSET\s+NOT\s+NULL\b/i, 'makes an existing column NOT NULL'],
  [/\bDROP\s+DEFAULT\b/i, 'drops a default the running build may rely on'],
  [/^TRUNCATE\b/i, 'truncates'],
  [/^DELETE\b/i, 'deletes rows'],
  [/^UPDATE\b/i, 'rewrites existing rows'],
];

interface Finding {
  migration: string;
  statement: string;
  reason: string;
}

export function checkMigration(name: string, sql: string): Finding[] {
  const body = sql.replace(/--[^\n]*/g, '');
  const created = new Set([...body.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?/gi)].map((m) => m[1]));
  const findings: Finding[] = [];
  for (const raw of splitStatements(body)) {
    const statement = raw.replace(/\s+/g, ' ').trim();
    if (!statement) continue;
    const target = /^(?:ALTER\s+TABLE(?:\s+ONLY)?|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+"?(\w+)"?/i.exec(statement)?.[1];
    if (target && created.has(target)) continue; // a table this migration creates has no production data yet
    const key = `${name}|${statement}`;
    if (REVIEWED[key] || Object.keys(REVIEWED_PREFIX).some((p) => key.startsWith(p))) continue;
    for (const [rule, reason] of RULES) {
      if (rule.test(statement)) findings.push({ migration: name, statement, reason });
    }
    if (/\bADD\s+COLUMN\b/i.test(statement)) {
      for (const column of statement.split(/\bADD\s+COLUMN\b/i).slice(1)) {
        if (/\bNOT\s+NULL\b/i.test(column) && !/\bDEFAULT\b/i.test(column)) {
          findings.push({ migration: name, statement, reason: 'adds a NOT NULL column without a DEFAULT (fails on existing rows; the running build cannot insert)' });
        }
      }
    }
    if (/^ALTER\s+TYPE\b/i.test(statement) && !/\bADD\s+VALUE\b/i.test(statement)) {
      findings.push({ migration: name, statement, reason: 'changes an enum other than adding a value' });
    }
  }
  return findings;
}

/** Splits on semicolons outside quotes and $$ bodies. */
function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (quote) {
      if (sql.startsWith(quote, i)) {
        current += quote;
        i += quote.length - 1;
        quote = null;
        continue;
      }
    } else if (sql.startsWith('$$', i)) {
      quote = '$$';
      current += '$$';
      i += 1;
      continue;
    } else if (c === "'" || c === '"') {
      quote = c;
    } else if (c === ';') {
      out.push(current);
      current = '';
      continue;
    }
    current += c;
  }
  out.push(current);
  return out;
}

function main(): void {
  const dir = path.resolve(__dirname, '..', 'prisma', 'migrations');
  const names = fs
    .readdirSync(dir)
    .filter((n) => n >= SINCE && fs.existsSync(path.join(dir, n, 'migration.sql')))
    .sort();
  const findings = names.flatMap((n) => checkMigration(n, fs.readFileSync(path.join(dir, n, 'migration.sql'), 'utf8')));
  if (findings.length) {
    console.error(`migrations:check: ${findings.length} unsafe statement(s). Make the change additive, or review it and add it to REVIEWED:`);
    for (const f of findings) console.error(`- ${f.migration}: ${f.reason}\n    ${f.statement.slice(0, 300)}`);
    process.exit(1);
  }
  console.log(`migrations:check: ${names.length} migration(s) since ${SINCE} are additive.`);
}

if (require.main === module) main();
