import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { DriverLocationService } from '../modules/drivers/service/driver.location.service';
import { HttpCacheService } from '../infra/http-cache/http-cache.service';
import { PrismaService } from '../infra/prisma/prisma.service';
import { Jwtpayload } from '../modules/auth/interface/jwt.interface';
import { socketCorsOrigin } from './socket-cors';

const UNAUTHORIZED = { status: 'error', message: 'Unauthorized' } as const;

export interface ListingEvents {
  listingId: number;
  eventType: string;
  message: string;
  claimId?: number;
  driverInfo?: {
    id: number;
    name: string;
    vehicleType?: string | null;
    phoneNumber: string;
  };
  timestamp: string;
}

@WebSocketGateway({ cors: { origin: socketCorsOrigin, credentials: true }, namespace: '/listings' })
export class ListingGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Server;
  private logger = new Logger(ListingGateway.name);

  constructor(
    private readonly driverService: DriverLocationService,
    private readonly httpCache: HttpCacheService,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Every connection must carry a valid JWT for an active user, sent as
   * `auth: { token }` in the socket.io handshake (or an `Authorization: Bearer` header).
   * Anything else is disconnected before it can join a room (R-SEC-05).
   */
  async handleConnection(client: Socket) {
    // Stored before any await: a message sent right after `connect` waits for this check instead of racing it.
    const pending = this.authenticate(client);
    client.data.auth = pending;
    const user = await pending;
    if (!user) {
      this.logger.warn(`Rejected unauthenticated socket=${client.id}`);
      client.emit('error', UNAUTHORIZED);
      client.disconnect(true);
      return;
    }
    client.data.user = user;
    this.logger.log(`Client connected: ${client.id} user=${user.sub}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  private async authenticate(client: Socket): Promise<Jwtpayload | null> {
    const token = tokenFrom(client);
    if (!token) return null;
    try {
      const payload = await this.jwt.verifyAsync<Jwtpayload>(token);
      if (!payload?.sub) return null;
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: { isActive: true },
      });
      return user?.isActive ? payload : null;
    } catch {
      return null;
    }
  }

  /** The handshake's user; waits for the check when a message arrives before it finished. */
  private async userOf(client: Socket): Promise<Jwtpayload | null> {
    const pending = client.data?.auth as Promise<Jwtpayload | null> | undefined;
    return pending ? await pending : null;
  }

  // Restaurant subscribes to listing-level events (all claims, status changes)
  @SubscribeMessage('subscribe:listing')
  async handleListingSubscribe(
    @MessageBody() data: { listingId: number },
    @ConnectedSocket() client: Socket,
  ) {
    if (!(await this.userOf(client))) return UNAUTHORIZED;
    const room = `listing:${data.listingId}`;
    client.join(room);
    this.logger.log(`socket=${client.id} joined listing room=${room}`);
    return { status: 'subscribed', room };
  }

  // Charity + Restaurant subscribe to a specific claim (driver location, driver assigned)
  @SubscribeMessage('subscribe:claim')
  async handleClaimSubscribe(
    @MessageBody() data: { claimId: number },
    @ConnectedSocket() client: Socket,
  ) {
    if (!(await this.userOf(client))) return UNAUTHORIZED;
    const room = `claim:${data.claimId}`;
    client.join(room);
    this.logger.log(`socket=${client.id} joined claim room=${room}`);
    return { status: 'subscribed', room };
  }

  // Driver taps "Accept" — creates DB record, joins claim room, broadcasts to both rooms
  @SubscribeMessage('driver:accept')
  async handleDriverAccept(
    @MessageBody() data: { driverId?: number; listingId: number; claimId: number },
    @ConnectedSocket() client: Socket,
  ) {
    const user = await this.userOf(client);
    if (!user) return UNAUTHORIZED;
    // The driver is whoever holds the token, as on POST /drivers/pickup/accept.
    if (data.driverId !== undefined && data.driverId !== user.sub) {
      return { status: 'error', message: 'Forbidden' };
    }
    const driverId = user.sub;
    let result: Awaited<ReturnType<DriverLocationService['acceptPickup']>>;

    try {
      result = await this.driverService.acceptPickup(driverId, data.claimId, data.listingId);
    } catch (err: any) {
      return { status: 'error', message: err.message };
    }

    // Accepting over the socket bypasses the HTTP writes that normally do this.
    await this.httpCache.invalidate(['activity']);

    const driver = await this.driverService.getDriverInfo(driverId);
    if (!driver) return { status: 'error', message: 'Driver is not live' };

    client.join(`claim:${data.claimId}`);

    const driverInfo = {
      id: driver.userId,
      name: driver.name,
      vehicleType: driver.vehicleType,
      phoneNumber: driver.phone,
    };

    this.server.to(`claim:${data.claimId}`).emit('listing.event', {
      listingId: data.listingId,
      eventType: 'DRIVER_ASSIGNED',
      message: `${driver.name} is on the way to collect`,
      claimId: data.claimId,
      driverInfo,
      timestamp: new Date().toISOString(),
    });

    this.server.to(`listing:${data.listingId}`).emit('listing.event', {
      listingId: data.listingId,
      eventType: 'DRIVER_ASSIGNED',
      message: `${driver.name} is heading to collect claim #${data.claimId}`,
      claimId: data.claimId,
      driverInfo,
      timestamp: new Date().toISOString(),
    });

    this.logger.log(
      `Driver ${driverId} (${driver.name}) accepted claim=${data.claimId} listing=${data.listingId}`,
    );

    // Return restaurant coords so driver app can show map immediately
    return {
      status: 'accepted',
      pickupId: result.pickup.id,
      claimRoom: `claim:${data.claimId}`,
      restaurant: result.restaurant,
    };
  }

  // Driver streams location → only to claim room (so each charity sees only their driver)
  @SubscribeMessage('driver:location')
  async handleDriverLocation(
    @MessageBody() data: { driverId?: number; claimId: number; lat: number; lng: number },
    @ConnectedSocket() client: Socket,
  ) {
    const user = await this.userOf(client);
    if (!user) return UNAUTHORIZED;
    if (data.driverId !== undefined && data.driverId !== user.sub) {
      return { status: 'error', message: 'Forbidden' };
    }
    const driverId = user.sub;
    const updated = await this.driverService.updateLocation(driverId, data.lat, data.lng);
    if (!updated) {
      return { status: 'error', message: 'Driver session expired — go live again' };
    }

    this.server.to(`claim:${data.claimId}`).emit('driver.location', {
      driverId,
      driverName: updated.name,
      claimId: data.claimId,
      lat: data.lat,
      lng: data.lng,
      timestamp: new Date().toISOString(),
    });

    return { status: 'ok' };
  }

  pushListingEvents(listingId: number, event: ListingEvents) {
    this.server.to(`listing:${listingId}`).emit('listing.event', event);
  }
}

/** Handshake `auth.token` (socket.io convention, CONTRACT §J) or an `Authorization: Bearer` header. */
function tokenFrom(client: Socket): string | null {
  const fromAuth: unknown = client.handshake?.auth?.token;
  if (typeof fromAuth === 'string' && fromAuth.length) {
    return fromAuth.replace(/^Bearer\s+/i, '');
  }
  const header = client.handshake?.headers?.authorization;
  if (typeof header === 'string' && /^Bearer\s+/i.test(header)) {
    return header.replace(/^Bearer\s+/i, '');
  }
  return null;
}
