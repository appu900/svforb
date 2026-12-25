import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { sellMoreEnabled } from '../marketplace-core/feature-switches';

/** Hides every Sell More route while SELL_MORE_ENABLED=false (404, as SaversEnabledGuard). */
@Injectable()
export class SellMoreEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!sellMoreEnabled()) {
      throw new NotFoundException('Cannot GET this resource');
    }
    return true;
  }
}
