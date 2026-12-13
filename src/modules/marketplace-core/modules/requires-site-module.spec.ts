import { BadRequestException, Controller, ExecutionContext, Get, HttpException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ModuleKey } from '@prisma/client';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ModuleAccessService } from './module-access.service';
import { REQUIRES_SITE_MODULE, RequiresSiteModule, SiteModuleGuard } from './requires-site-module';
import { SiteResolverRegistry } from './site-resolver.registry';

@Controller()
class DemoController {
  @Get()
  @RequiresSiteModule(ModuleKey.SAVERS)
  bySite() {}

  @Get()
  @RequiresSiteModule(ModuleKey.SAVERS, { idResolver: 'listing' })
  byListing() {}

  @Get()
  open() {}
}

type Bag = Record<string, unknown>;

function ctx(handler: () => void, req: { params?: Bag; query?: Bag; body?: Bag }): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => DemoController,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('@RequiresSiteModule / SiteModuleGuard', () => {
  let isEffective: jest.Mock;
  let registry: SiteResolverRegistry;
  let guard: SiteModuleGuard;
  const proto = DemoController.prototype;

  beforeEach(() => {
    isEffective = jest.fn().mockResolvedValue(true);
    registry = new SiteResolverRegistry();
    guard = new SiteModuleGuard(new Reflector(), { isEffective } as unknown as ModuleAccessService, registry);
  });

  it('attaches metadata and the guard', () => {
    expect(Reflect.getMetadata(REQUIRES_SITE_MODULE, proto.bySite)).toEqual({ module: ModuleKey.SAVERS, opts: {} });
    expect(Reflect.getMetadata(GUARDS_METADATA, proto.bySite)).toEqual([SiteModuleGuard]);
  });

  it('passes routes without the decorator', async () => {
    await expect(guard.canActivate(ctx(proto.open, {}))).resolves.toBe(true);
    expect(isEffective).not.toHaveBeenCalled();
  });

  it('takes siteId from the route param first, then query, then body', async () => {
    await guard.canActivate(ctx(proto.bySite, { params: { siteId: '7' }, query: { siteId: '8' }, body: { siteId: 9 } }));
    await guard.canActivate(ctx(proto.bySite, { params: {}, query: { siteId: '8' }, body: { siteId: 9 } }));
    await guard.canActivate(ctx(proto.bySite, { params: {}, query: {}, body: { siteId: 9 } }));
    expect(isEffective.mock.calls).toEqual([
      [7, ModuleKey.SAVERS],
      [8, ModuleKey.SAVERS],
      [9, ModuleKey.SAVERS],
    ]);
  });

  it('400 when no site can be found or siteId is not a positive integer', async () => {
    await expect(guard.canActivate(ctx(proto.bySite, { params: {}, query: {}, body: {} }))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(guard.canActivate(ctx(proto.bySite, { params: { siteId: 'abc' } }))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('403 SAVERS_MODULE_OFF when the module is not in effect at the site', async () => {
    isEffective.mockResolvedValue(false);
    const err = await guard.canActivate(ctx(proto.bySite, { params: { siteId: '7' } })).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(403);
    expect(err.getResponse()).toMatchObject({ code: 'SAVERS_MODULE_OFF' });
  });

  it('resolves :id through the named resolver', async () => {
    registry.register('listing', async (id) => (id === 55 ? 12 : null));
    await guard.canActivate(ctx(proto.byListing, { params: { id: '55' } }));
    expect(isEffective).toHaveBeenCalledWith(12, ModuleKey.SAVERS);
    await expect(guard.canActivate(ctx(proto.byListing, { params: { id: '56' } }))).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('fails loudly when the named resolver was never registered', async () => {
    await expect(guard.canActivate(ctx(proto.byListing, { params: { id: '55' } }))).rejects.toThrow(
      'No site resolver registered as "listing"',
    );
  });

  it('refuses to register the same resolver name twice', () => {
    registry.register('listing', async () => 1);
    expect(() => registry.register('listing', async () => 2)).toThrow('already registered');
  });
});
