import { Request } from 'express';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { sellMoreError } from '../sell-more.errors';

export type SellMoreRequest = Request & { user: Jwtpayload };

/** Audit identity of the signed-in user. */
export async function actorOf(prisma: PrismaService, req: SellMoreRequest): Promise<ModuleSwitchActor> {
  const user = await prisma.user.findUnique({
    where: { id: req.user.sub },
    select: { id: true, firstName: true, lastName: true, email: true },
  });
  return {
    userId: user?.id ?? null,
    name: `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim() || req.user.email || 'Unknown user',
    email: user?.email ?? req.user.email ?? '',
    ipAddress: req.ip ?? null,
    userAgent: req.headers['user-agent'] ?? null,
  };
}

/** Every admin write carries a reason of 3–500 characters (CONTRACT §C). */
export function requireReason(reason: unknown): string {
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (text.length < 3 || text.length > 500) throw sellMoreError('REASON_REQUIRED', 'Please give a reason (3 to 500 characters).');
  return text;
}
