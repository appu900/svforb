import { CanActivate, Controller, ExecutionContext, Get, HttpException, HttpStatus, Injectable, Logger, Query, Res, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { RedisService } from '../../../infra/redis/redis.service';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { APP_RETURN_URL, PORTAL_RETURN_PATH, STRIPE_RETURN_RATE_LIMIT } from './activation.constants';
import { SaversStripeReturnQueryDto } from './activation.dto';

/** Fixed window per IP. A Redis failure lets the request through: this route reveals nothing. */
@Injectable()
export class StripeReturnRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(StripeReturnRateLimitGuard.name);

  constructor(private readonly redis: RedisService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    try {
      const count = await this.redis.incrementWithExpiry(`savers:stripe-return:${req.ip ?? 'unknown'}`, 60);
      if (count > STRIPE_RETURN_RATE_LIMIT) throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.warn(`Rate limit check failed: ${(err as Error).message}`);
    }
    return true;
  }
}

/**
 * Public https landing for Stripe onboarding (Stripe needs https return/refresh URLs). No auth and no data: it only
 * forwards to the business app deep link or the portal page with `result`. The app then re-reads the checklist.
 */
@ApiTags('Savers activation')
@Controller('savers/activation')
@UseGuards(SaversEnabledGuard, StripeReturnRateLimitGuard)
@NoCache()
export class SaversStripeReturnController {
  constructor(private readonly config: ConfigService) {}

  @Get('stripe-return')
  @ApiOperation({ summary: 'Public 302 back to the app (savefulbusiness://…) or the portal after Stripe onboarding' })
  @ApiResponse({ status: 302, description: 'Redirect' })
  @ApiResponse({ status: 400, description: 'Unknown target or result' })
  @ApiResponse({ status: 429, description: 'Rate limited' })
  stripeReturn(@Query() query: SaversStripeReturnQueryDto, @Res() res: Response): void {
    const result = encodeURIComponent(query.result);
    if (query.target === 'APP') return res.redirect(302, `${APP_RETURN_URL}?result=${result}`);

    const origin = this.config.get<string>('PORTAL_ORIGIN')?.replace(/\/$/, '');
    if (!origin) throw new ServiceUnavailableException('PORTAL_ORIGIN is not configured');
    return res.redirect(302, `${origin}${PORTAL_RETURN_PATH}?result=${result}`);
  }
}
