/**
 * Browser origins allowed to open a socket (R-SEC-05).
 *
 * SOCKET_CORS_ORIGINS is a comma-separated list. When unset, the Saveful-enterPrise portal and
 * FRONTEND_URL are allowed. Requests with no Origin header (the native apps, servers) are not
 * subject to CORS; for them the JWT check in handleConnection is the gate.
 *
 * Read on every handshake, not at import time, because decorators run before ConfigModule loads .env.
 */
const DEFAULT_SOCKET_ORIGINS = ['https://enterprise.saveful.app'];

export function allowedSocketOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const configured = (env.SOCKET_CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
  if (configured.length) return configured;
  const frontend = env.FRONTEND_URL?.trim().replace(/\/$/, '');
  return frontend ? [...DEFAULT_SOCKET_ORIGINS, frontend] : DEFAULT_SOCKET_ORIGINS;
}

export function isAllowedSocketOrigin(origin: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!origin) return true;
  return allowedSocketOrigins(env).includes(origin.replace(/\/$/, ''));
}

/** socket.io / cors `origin` callback. */
export function socketCorsOrigin(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
): void {
  callback(null, isAllowedSocketOrigin(origin));
}
