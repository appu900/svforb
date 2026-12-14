import { ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { createHash, timingSafeEqual } from 'crypto';
import { PlatformRole } from '@prisma/client';
import { Request } from 'express';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { PrismaService } from '../../../infra/prisma/prisma.service';

/** Header carrying the one-time bootstrap secret. */
export const PLATFORM_ADMIN_BOOTSTRAP_HEADER = 'x-platform-admin-bootstrap';

/**
 * Constant-time comparison of two secrets. Both sides are hashed first so the
 * buffers always have equal length and the length of the secret does not leak.
 */
export function bootstrapSecretMatches(provided: string | undefined, expected: string | undefined): boolean {
  if (!expected || !provided) return false;
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Lets a request through when either
 *  - the bootstrap header matches PLATFORM_ADMIN_BOOTSTRAP_SECRET, that env var is set, and no platform
 *    admin exists yet (one-time: it creates the first admin only; unset the env var afterwards), or
 *  - the caller holds a valid JWT for a platform admin (the Saveful-enterPrise admin UI).
 *
 * Without a token → 401 (from the JWT strategy); with a non-admin token → 403.
 */
@Injectable()
export class PlatformAdminOrBootstrapGuard extends AuthGuard('jwt') {
  private readonly logger = new Logger(PlatformAdminOrBootstrapGuard.name);
  private readonly platformAdmin = new PlatformAdminGuard();

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers[PLATFORM_ADMIN_BOOTSTRAP_HEADER];
    const provided = Array.isArray(header) ? header[0] : header;

    if (bootstrapSecretMatches(provided, process.env.PLATFORM_ADMIN_BOOTSTRAP_SECRET)) {
      const admins = await this.prisma.user.count({ where: { platformRole: PlatformRole.PLATFORM_ADMIN } });
      if (admins === 0) {
        this.logger.warn('First platform admin authorised by bootstrap secret; unset PLATFORM_ADMIN_BOOTSTRAP_SECRET now');
        return true;
      }
      this.logger.warn('Bootstrap secret refused: a platform admin already exists');
    }

    await super.canActivate(context);
    return this.platformAdmin.canActivate(context);
  }
}
