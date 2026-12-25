import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { sellMoreEnabled } from '../marketplace-core/feature-switches';

/** Hides every Sell More route until SELL_MORE_ENABLED=true (404, as SaversEnabledGuard). */
@Injectable()
export class SellMoreEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!sellMoreEnabled()) {
      throw new NotFoundException('Cannot GET this resource');
    }
    return true;
  }
}
