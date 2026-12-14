import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PlatformRole } from '@prisma/client';
import { AddressInfo } from 'net';
import { io, Socket as ClientSocket } from 'socket.io-client';
import { HttpCacheService } from '../infra/http-cache/http-cache.service';
import { PrismaService } from '../infra/prisma/prisma.service';
import { DriverLocationService } from '../modules/drivers/service/driver.location.service';
import { ListingGateway } from './listing.gateway';

const SECRET = 'unit-test-jwt-secret';

/** Real socket.io handshakes against the /listings namespace (R-SEC-05). */
describe('ListingGateway over a real socket', () => {
  let app: INestApplication;
  let url: string;
  const clients: ClientSocket[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        ListingGateway,
        { provide: JwtService, useValue: new JwtService({ secret: SECRET }) },
        // The user lookup is slow on purpose: a message sent right after `connect` must wait for the handshake check
        // instead of being refused (it used to race it).
        {
          provide: PrismaService,
          useValue: { user: { findUnique: () => new Promise((resolve) => setTimeout(() => resolve({ isActive: true }), 50)) } },
        },
        { provide: DriverLocationService, useValue: {} },
        { provide: HttpCacheService, useValue: { invalidate: jest.fn() } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}/listings`;
  });

  afterEach(() => {
    while (clients.length) clients.pop()?.close();
  });

  afterAll(() => app.close());

  const connect = (auth?: Record<string, string>) => {
    const client = io(url, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
    clients.push(client);
    return client;
  };

  /** Resolves 'disconnected' if the server drops the socket, 'subscribed' if it answers. */
  const outcome = (client: ClientSocket) =>
    new Promise<string>((resolve) => {
      client.on('disconnect', () => resolve('disconnected'));
      client.on('connect', () => {
        client.timeout(1000).emit('subscribe:listing', { listingId: 1 }, (err: Error | null, res?: { status: string }) => {
          if (!err && res?.status === 'subscribed') resolve('subscribed');
        });
      });
    });

  it('rejects a connection without a token', async () => {
    expect(await outcome(connect())).toBe('disconnected');
  });

  it('rejects a connection with an invalid token', async () => {
    expect(await outcome(connect({ token: 'not-a-jwt' }))).toBe('disconnected');
  });

  it('accepts a connection with a valid token', async () => {
    const token = new JwtService({ secret: SECRET }).sign({
      sub: 7,
      email: 'd@example.test',
      platformRole: PlatformRole.ORG_USER,
    });
    expect(await outcome(connect({ token }))).toBe('subscribed');
  });
});
