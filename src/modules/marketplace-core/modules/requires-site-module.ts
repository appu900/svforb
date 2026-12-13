import {
  applyDecorators,
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  NotFoundException,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ModuleKey } from '@prisma/client';
import { moduleOff } from '../../savers/savers.errors';
import { ModuleAccessService } from './module-access.service';
import { SiteResolverRegistry } from './site-resolver.registry';

export interface RequiresSiteModuleOptions {
  /** Name of a SiteResolverRegistry entry that maps route param `:id` to its site (e.g. 'listing'). */
  idResolver?: string;
}

export const REQUIRES_SITE_MODULE = 'requiresSiteModule';

interface Meta {
  module: ModuleKey;
  opts: RequiresSiteModuleOptions;
}

type SiteRequest = {
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: Record<string, unknown> | null;
};

const toId = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Route needs a module in effect at a site (R-MOD-02). Site comes from, in order: route param `siteId`,
 * query `siteId`, body `siteId`, then (with `idResolver`) the site of route param `:id`.
 * No site → 400; `:id` not found by its resolver → 404; module not in effect → 403 SAVERS_MODULE_OFF. Put it after the auth guard.
 */
@Injectable()
export class SiteModuleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: ModuleAccessService,
    private readonly resolvers: SiteResolverRegistry,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const meta = this.reflector.getAllAndOverride<Meta | undefined>(REQUIRES_SITE_MODULE, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!meta) return true;

    const req = ctx.switchToHttp().getRequest<SiteRequest>();
    const siteId = await this.resolveSiteId(req, meta.opts);
    if (siteId === null) throw new BadRequestException('siteId is required');

    if (!(await this.access.isEffective(siteId, meta.module))) throw moduleOff();
    return true;
  }

  private async resolveSiteId(req: SiteRequest, opts: RequiresSiteModuleOptions): Promise<number | null> {
    const direct = toId(req.params?.siteId) ?? toId(req.query?.siteId) ?? toId(req.body?.siteId);
    if (direct !== null) return direct;
    if (!opts.idResolver) return null;

    const resolver = this.resolvers.get(opts.idResolver);
    if (!resolver) throw new Error(`No site resolver registered as "${opts.idResolver}"`);
    const id = toId(req.params?.id);
    if (id === null) return null;
    const siteId = await resolver(id);
    if (siteId === null) throw new NotFoundException();
    return siteId;
  }
}

export function RequiresSiteModule(module: ModuleKey, opts: RequiresSiteModuleOptions = {}) {
  return applyDecorators(SetMetadata(REQUIRES_SITE_MODULE, { module, opts } satisfies Meta), UseGuards(SiteModuleGuard));
}
