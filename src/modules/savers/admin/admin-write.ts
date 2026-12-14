import { Logger } from '@nestjs/common';
import { AuditArea, Prisma } from '@prisma/client';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { reasonRequired } from '../savers.errors';

type Tx = Prisma.TransactionClient;

export const REASON_MIN = 3;
export const REASON_MAX = 500;

/** PB2 write rule: every admin write carries a reason of 3–500 characters, else 400 SAVERS_REASON_REQUIRED. */
export function requireReason(reason: unknown): string {
  const r = typeof reason === 'string' ? reason.trim() : '';
  if (r.length < REASON_MIN || r.length > REASON_MAX) throw reasonRequired();
  return r;
}

export interface AdminAuditEntry {
  organisationId: number;
  area: AuditArea;
  action: string;
  entityType: string;
  entityId: number | null;
  entityLabel: string | null;
  before: unknown;
  after: unknown;
  reason: string;
  summary: string;
}

const json = (v: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull =>
  v === null || v === undefined ? Prisma.JsonNull : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue);

/**
 * One audit row, written with the change in the caller's transaction (so a failed action leaves no audit, and an
 * audited action cannot be lost). `newValue` carries the reason.
 */
export async function adminAudit(tx: Tx, actor: ModuleSwitchActor, e: AdminAuditEntry): Promise<void> {
  const after = e.after && typeof e.after === 'object' && !Array.isArray(e.after) ? { ...(e.after as object), reason: e.reason } : { value: e.after, reason: e.reason };
  await tx.auditLog.create({
    data: {
      organisationId: e.organisationId,
      actorUserId: actor.userId,
      actorName: actor.name,
      actorEmail: actor.email,
      area: e.area,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      entityLabel: e.entityLabel,
      previousValue: json(e.before),
      newValue: json(after),
      summary: e.summary,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
    },
  });
}

/**
 * Writes that belong to no organisation (market settings, consumer flags) cannot go to `audit_logs` (organisationId
 * is required there). Their own row keeps who/when/why (MarketSettingVersion.changedByUserId + reason, ConsumerFlag
 * reviewedByUserId + note); this structured log line is the second record.
 */
export function platformAuditLog(logger: Logger, actor: ModuleSwitchActor, action: string, entity: string, reason: string, change: unknown): void {
  logger.log(JSON.stringify({ msg: 'savers admin change', action, entity, actorUserId: actor.userId, reason, change }));
}

/** Order event data shown to admins: keys that could hold a person's details are dropped. */
const PERSONAL = /email|phone|mobile|firstname|lastname|fullname|^name$|address|consumerref|purchaserref|recipient|nominee|collector|^ip$|ipaddress|useragent/i;
export function redactEventData(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (PERSONAL.test(k)) continue;
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? redactEventData(v) : v;
  }
  return out;
}
