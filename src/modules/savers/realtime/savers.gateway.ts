import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { socketCorsOrigin } from '../../../gateway/socket-cors';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { ProductAccessPolicy } from '../products/product-access';
import { SAVERS_ERROR } from '../savers.errors';
import { saversEnabled } from '../savers.constants';

export const siteRoom = (siteId: number): string => `site:${siteId}`;

/** `subscribe` / `unsubscribe` acknowledgement (CONTRACT §J). */
export type SubscribeAck = { ok: true } | { ok: false; code: string };

const FORBIDDEN: SubscribeAck = { ok: false, code: SAVERS_ERROR.FORBIDDEN_SITE };
const UNAUTHORIZED = { message: 'Unauthorized' } as const;

/**
 * `/savers` namespace (ARCHITECTURE §7, CONTRACT §J). The handshake must carry a valid business JWT for an active
 * user (`auth: { token }` or `Authorization: Bearer`), else the socket is disconnected before it can subscribe; it is
 * also disconnected when the token expires. `subscribe { siteId }` joins `site:{siteId}` only for a site in the
 * caller's reach (ProductAccessPolicy, as the HTTP routes). Off while SAVERS_ENABLED is off.
 */
@WebSocketGateway({ cors: { origin: socketCorsOrigin, credentials: true }, namespace: '/savers' })
export class SaversGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Namespace;
  private readonly logger = new Logger(SaversGateway.name);
  private readonly expiry = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly access: ProductAccessPolicy,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    // Set before any await: a `subscribe` sent right after `connect` waits for this check instead of racing it.
    const pending = saversEnabled() ? this.authenticate(client) : Promise.resolve(null);
    client.data.auth = pending;
    const user = await pending;
    if (!user) {
      client.emit('error', UNAUTHORIZED);
      client.disconnect(true);
      return;
    }
    client.data.user = user;
    if (user.exp) {
      const ms = user.exp * 1000 - Date.now();
      this.expiry.set(client.id, setTimeout(() => client.disconnect(true), Math.max(0, Math.min(ms, 2_147_000_000))));
    }
  }

  handleDisconnect(client: Socket): void {
    clearTimeout(this.expiry.get(client.id));
    this.expiry.delete(client.id);
  }

  @SubscribeMessage('subscribe')
  async subscribe(@MessageBody() body: unknown, @ConnectedSocket() client: Socket): Promise<SubscribeAck> {
    const user = await ((client.data?.auth as Promise<Jwtpayload | null> | undefined) ?? Promise.resolve(null));
    const siteId = siteIdOf(body);
    if (!user || siteId === null) return FORBIDDEN;
    try {
      const caller = await this.access.resolve(user);
      if (!(await this.access.isSiteInReach(caller, siteId))) return FORBIDDEN;
    } catch {
      return FORBIDDEN;
    }
    await client.join(siteRoom(siteId));
    return { ok: true };
  }

  @SubscribeMessage('unsubscribe')
  async unsubscribe(@MessageBody() body: unknown, @ConnectedSocket() client: Socket): Promise<SubscribeAck> {
    const siteId = siteIdOf(body);
    if (siteId !== null) await client.leave(siteRoom(siteId));
    return { ok: true };
  }

  /** Local delivery to this process's sockets in the site room (RedisSaversRealtime fans out to every process). */
  emitToSite(siteId: number, event: string, payload: unknown): void {
    this.server?.to(siteRoom(siteId)).emit(event, payload);
  }

  private async authenticate(client: Socket): Promise<(Jwtpayload & { exp?: number }) | null> {
    const token = tokenOf(client);
    if (!token) return null;
    try {
      const payload = await this.jwt.verifyAsync<Jwtpayload & { exp?: number }>(token);
      if (!payload?.sub) return null;
      const user = await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { isActive: true } });
      return user?.isActive ? payload : null;
    } catch {
      return null;
    }
  }
}

function siteIdOf(body: unknown): number | null {
  const raw = (body as { siteId?: unknown } | null)?.siteId;
  const n = typeof raw === 'string' ? Number(raw) : raw;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;
}

function tokenOf(client: Socket): string | null {
  const auth = (client.handshake.auth as { token?: unknown } | undefined)?.token;
  if (typeof auth === 'string' && auth) return auth.replace(/^Bearer\s+/i, '');
  const header = client.handshake.headers.authorization;
  return typeof header === 'string' && /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, '') : null;
}
