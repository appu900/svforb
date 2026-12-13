import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { saversEnabled } from './savers.constants';

/**
 * Hides every Savers route until SAVERS_ENABLED=true.
 *
 * 404 rather than 403: a disabled feature should look like it does not exist,
 * not like something the caller is being kept out of (same as ConsolidatedEnabledGuard).
 */
@Injectable()
export class SaversEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!saversEnabled()) {
      throw new NotFoundException('Cannot GET this resource');
    }
    return true;
  }
}
