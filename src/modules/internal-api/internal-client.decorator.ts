import { SetMetadata } from '@nestjs/common';
import { InternalClientName } from './hmac';

export const INTERNAL_CLIENT_KEY = 'savers:internal-client';

/** Which internal callers may use a route (InternalHmacGuard). A route without it is refused (fail closed). */
export const InternalClient = (...clients: InternalClientName[]) => SetMetadata(INTERNAL_CLIENT_KEY, clients);
