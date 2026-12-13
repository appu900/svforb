import { JwtService } from '@nestjs/jwt';
import { PlatformRole } from '@prisma/client';
import { Socket } from 'socket.io';
import { DriverLocationService } from '../modules/drivers/service/driver.location.service';
import { HttpCacheService } from '../infra/http-cache/http-cache.service';
import { PrismaService } from '../infra/prisma/prisma.service';
import { ListingGateway } from './listing.gateway';
import { allowedSocketOrigins, isAllowedSocketOrigin } from './socket-cors';

const SECRET = 'unit-test-jwt-secret';

type FakeSocket = Socket & { emit: jest.Mock; disconnect: jest.Mock; join: jest.Mock };

function fakeSocket(handshake: { auth?: Record<string, unknown>; headers?: Record<string, string> } = {}): FakeSocket {
  return {
    id: 'sock-1',
    handshake: { auth: handshake.auth ?? {}, headers: handshake.headers ?? {} },
    data: {},
    emit: jest.fn(),
    disconnect: jest.fn(),
    join: jest.fn(),
  } as unknown as FakeSocket;
}

describe('ListingGateway auth (R-SEC-05)', () => {
  const jwt = new JwtService({ secret: SECRET });
  let activeUser: { isActive: boolean } | null;
  let driverService: { updateLocation: jest.Mock; acceptPickup: jest.Mock; getDriverInfo: jest.Mock };
  let gateway: ListingGateway;
  const roomEmit = jest.fn();

  beforeEach(() => {
    activeUser = { isActive: true };
    driverService = {
      updateLocation: jest.fn().mockResolvedValue({ name: 'Dee' }),
      acceptPickup: jest.fn().mockResolvedValue({ pickup: { id: 5 }, restaurant: {} }),
      getDriverInfo: jest.fn().mockResolvedValue({ userId: 7, name: 'Dee', vehicleType: null, phone: '' }),
    };
    const prisma = { user: { findUnique: jest.fn(async () => activeUser) } };
    gateway = new ListingGateway(
      driverService as unknown as DriverLocationService,
      { invalidate: jest.fn() } as unknown as HttpCacheService,
      jwt,
      prisma as unknown as PrismaService,
    );
    roomEmit.mockClear();
    gateway.server = { to: () => ({ emit: roomEmit }) } as unknown as ListingGateway['server'];
  });

  const token = (sub = 7, opts: { expiresIn?: number; secret?: string } = {}) =>
    new JwtService({ secret: opts.secret ?? SECRET }).sign(
      { sub, email: 'd@example.test', platformRole: PlatformRole.ORG_USER },
      opts.expiresIn !== undefined ? { expiresIn: opts.expiresIn } : {},
    );

  const expectRejected = (client: FakeSocket) => {
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.data.user).toBeUndefined();
  };

  it('rejects a socket connection without a token', async () => {
    const client = fakeSocket();
    await gateway.handleConnection(client);
    expectRejected(client);
    expect(client.emit).toHaveBeenCalledWith('error', expect.objectContaining({ message: 'Unauthorized' }));
  });

  it('rejects a token signed with another secret', async () => {
    const client = fakeSocket({ auth: { token: token(7, { secret: 'other' }) } });
    await gateway.handleConnection(client);
    expectRejected(client);
  });

  it('rejects an expired token', async () => {
    const client = fakeSocket({ auth: { token: token(7, { expiresIn: -10 }) } });
    await gateway.handleConnection(client);
    expectRejected(client);
  });

  it('rejects a token for a deactivated user', async () => {
    activeUser = { isActive: false };
    const client = fakeSocket({ auth: { token: token() } });
    await gateway.handleConnection(client);
    expectRejected(client);
  });

  it('accepts a valid token in handshake auth', async () => {
    const client = fakeSocket({ auth: { token: token() } });
    await gateway.handleConnection(client);
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(client.data.user.sub).toBe(7);
  });

  it('accepts a valid token in the Authorization header', async () => {
    const client = fakeSocket({ headers: { authorization: `Bearer ${token()}` } });
    await gateway.handleConnection(client);
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('no longer has the greet handler', () => {
    expect((ListingGateway.prototype as unknown as Record<string, unknown>).handleGreetClient).toBeUndefined();
  });

  it('refuses room subscriptions from an unauthenticated socket', async () => {
    const client = fakeSocket();
    expect(await gateway.handleListingSubscribe({ listingId: 1 }, client)).toEqual(expect.objectContaining({ status: 'error' }));
    expect(await gateway.handleClaimSubscribe({ claimId: 1 }, client)).toEqual(expect.objectContaining({ status: 'error' }));
    expect(client.join).not.toHaveBeenCalled();
  });

  describe('driver:location', () => {
    it('requires an authenticated socket', async () => {
      const res = await gateway.handleDriverLocation({ driverId: 7, claimId: 1, lat: 1, lng: 2 }, fakeSocket());
      expect(res).toEqual(expect.objectContaining({ message: 'Unauthorized' }));
      expect(driverService.updateLocation).not.toHaveBeenCalled();
    });

    it('refuses to act for another driver', async () => {
      const client = fakeSocket({ auth: { token: token(7) } });
      await gateway.handleConnection(client);
      const res = await gateway.handleDriverLocation({ driverId: 8, claimId: 1, lat: 1, lng: 2 }, client);
      expect(res).toEqual(expect.objectContaining({ message: 'Forbidden' }));
      expect(driverService.updateLocation).not.toHaveBeenCalled();
    });

    it('uses the token subject as the driver', async () => {
      const client = fakeSocket({ auth: { token: token(7) } });
      await gateway.handleConnection(client);
      const res = await gateway.handleDriverLocation({ claimId: 1, lat: 1, lng: 2 }, client);
      expect(res).toEqual({ status: 'ok' });
      expect(driverService.updateLocation).toHaveBeenCalledWith(7, 1, 2);
      expect(roomEmit).toHaveBeenCalledWith('driver.location', expect.objectContaining({ driverId: 7 }));
    });
  });

  describe('driver:accept', () => {
    it('requires an authenticated socket', async () => {
      const res = await gateway.handleDriverAccept({ driverId: 7, listingId: 2, claimId: 3 }, fakeSocket());
      expect(res).toEqual(expect.objectContaining({ message: 'Unauthorized' }));
      expect(driverService.acceptPickup).not.toHaveBeenCalled();
    });

    it('refuses to act for another driver', async () => {
      const client = fakeSocket({ auth: { token: token(7) } });
      await gateway.handleConnection(client);
      const res = await gateway.handleDriverAccept({ driverId: 8, listingId: 2, claimId: 3 }, client);
      expect(res).toEqual(expect.objectContaining({ message: 'Forbidden' }));
      expect(driverService.acceptPickup).not.toHaveBeenCalled();
    });

    it('accepts as the token subject', async () => {
      const client = fakeSocket({ auth: { token: token(7) } });
      await gateway.handleConnection(client);
      const res = await gateway.handleDriverAccept({ driverId: 7, listingId: 2, claimId: 3 }, client);
      expect(res).toEqual(expect.objectContaining({ status: 'accepted', pickupId: 5 }));
      expect(driverService.acceptPickup).toHaveBeenCalledWith(7, 3, 2);
    });
  });
});

describe('socket CORS origins (R-SEC-05)', () => {
  it('defaults to the enterprise portal plus FRONTEND_URL', () => {
    expect(allowedSocketOrigins({})).toEqual(['https://enterprise.saveful.app']);
    expect(allowedSocketOrigins({ FRONTEND_URL: 'https://staging.example.test/' })).toEqual([
      'https://enterprise.saveful.app',
      'https://staging.example.test',
    ]);
  });

  it('uses SOCKET_CORS_ORIGINS when set', () => {
    const env = { SOCKET_CORS_ORIGINS: 'http://localhost:3001, https://a.example.test' };
    expect(isAllowedSocketOrigin('http://localhost:3001', env)).toBe(true);
    expect(isAllowedSocketOrigin('https://a.example.test', env)).toBe(true);
    expect(isAllowedSocketOrigin('https://enterprise.saveful.app', env)).toBe(false);
  });

  it('refuses unknown browser origins', () => {
    expect(isAllowedSocketOrigin('https://evil.example.test', {})).toBe(false);
  });

  it('allows clients that send no Origin (native apps); the JWT is their gate', () => {
    expect(isAllowedSocketOrigin(undefined, {})).toBe(true);
  });
});
