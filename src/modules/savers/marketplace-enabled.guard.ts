import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { sellMoreEnabled } from '../marketplace-core/feature-switches';
import { saversEnabled } from './savers.constants';

/**
 * For the few `/savers` routes both marketplaces use (products, taxonomy, modules): open when either switch is on.
 * Every other Savers route keeps SaversEnabledGuard.
 */
@Injectable()
export class MarketplaceEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!saversEnabled() && !sellMoreEnabled()) {
      throw new NotFoundException('Cannot GET this resource');
    }
    return true;
  }
}
