import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { socketCorsOrigin } from '../../../gateway/socket-cors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { sellMoreEnabled } from '../../marketplace-core/feature-switches';
import { SellMoreAccessService } from '../access/sell-more-access.service';

type Token = Jwtpayload & { exp?: number };
const orgRoom = (organisationId: number): string => `org:${organisationId}`;
const RECHECK_MS = 5 * 60_000;

/**
 * `/sell-more` namespace (CONTRACT §E). Signs in like `/savers`. The server puts the socket in the room of its own
 * organisation; there is nothing to subscribe to, so a client can't ask for another one. Closed when the login ends or the
 * person loses access.
 */
@WebSocketGateway({ cors: { origin: socketCorsOrigin, credentials: true }, namespace: '/sell-more' })
export class SellMoreGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Namespace;
  private readonly logger = new Logger(SellMoreGateway.name);
  private readonly timers = new Map<string, NodeJS.Timeout[]>();

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const user = await this.authenticate(client);
    const organisationId = user && (await this.organisationOf(user));
    if (!user || !organisationId) return this.refuse(client);
    // It may have gone while we were looking.
    if (!client.connected) return;
    await client.join(orgRoom(organisationId));
    const timers = [
      setInterval(() => {
        void this.organisationOf(user).then((id) => {
          if (id !== organisationId) this.refuse(client);
        });
      }, RECHECK_MS),
    ];
    if (user.exp) timers.push(setTimeout(() => client.disconnect(true), Math.max(0, Math.min(user.exp * 1000 - Date.now(), 2_147_000_000))));
    for (const t of timers) t.unref();
    this.timers.set(client.id, timers);
    client.emit('ready', {});
  }

  handleDisconnect(client: Socket): void {
    for (const t of this.timers.get(client.id) ?? []) clearTimeout(t);
    this.timers.delete(client.id);
  }

  /** To this process's sockets only; SellMoreRealtime reaches every process. */
  emitTo(organisationId: number, event: string, payload: object): void {
    this.server?.to(orgRoom(organisationId)).emit(event, payload);
  }

  private refuse(client: Socket): void {
    client.emit('error', { message: 'Unauthorized' });
    client.disconnect(true);
  }

  private async authenticate(client: Socket): Promise<Token | null> {
    const token = tokenOf(client);
    if (!token || !sellMoreEnabled()) return null;
    try {
      const payload = await this.jwt.verifyAsync<Token>(token);
      return payload?.sub ? payload : null;
    } catch {
      return null;
    }
  }

  /** Null when the person may not use Sell More (any more). */
  private async organisationOf(user: Token): Promise<number | null> {
    try {
      const row = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { isActive: true } });
      if (!row?.isActive) return null;
      const caller = await this.access.caller(user);
      return caller.maySell || caller.mayBuy || caller.viewOnly ? caller.organisationId : null;
    } catch (err) {
      this.logger.debug(`Sell More socket refused: ${(err as Error).message}`);
      return null;
    }
  }
}

function tokenOf(client: Socket): string | null {
  const auth = (client.handshake.auth as { token?: unknown } | undefined)?.token;
  if (typeof auth === 'string' && auth) return auth.replace(/^Bearer\s+/i, '');
  const header = client.handshake.headers.authorization;
  return typeof header === 'string' && /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, '') : null;
}
