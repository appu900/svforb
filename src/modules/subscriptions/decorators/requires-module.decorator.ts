import { SetMetadata } from '@nestjs/common';
import { PlanModule } from '../subscription.constants';

export const REQUIRES_MODULE = 'requiresModule';

/**
 * Restricts a route (or a whole controller) to orgs whose plan includes
 * `module`. Checked by the global SubscriptionInterceptor on writes only,
 * after the plain entitlement check — reads stay open so an org can still see
 * what it recorded before changing plan.
 *
 * Plan modules only. Savers / Sell More are per-site switches: use @RequiresSiteModule.
 */
export const RequiresModule = (module: PlanModule) => SetMetadata(REQUIRES_MODULE, module);
