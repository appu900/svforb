import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { PlatformRole } from '@prisma/client';
import * as request from 'supertest';
import { JwtStrategy } from '../../../common/strategies/jwt.strategy';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { AuthController } from '../auth.controller';
import { AuthService } from '../service/auth.service';
import { PLATFORM_ADMIN_BOOTSTRAP_HEADER, bootstrapSecretMatches } from './platform-admin-or-bootstrap.guard';

const SECRET = 'unit-test-jwt-secret';
const BOOTSTRAP = 'bootstrap-secret-for-tests';
const body = { firstName: 'Ada', lastName: 'Admin', email: 'ada@example.test', password: 'Passw0rd!123' };

describe('POST /auth/register/platform-admin (R-SEC-05)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const registerPlatformAdmin = jest.fn().mockResolvedValue({ message: 'ok', userId: 99 });
  let existingAdmins = 0;
  const original = process.env.PLATFORM_ADMIN_BOOTSTRAP_SECRET;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({ secret: SECRET })],
      controllers: [AuthController],
      providers: [
        JwtStrategy,
        { provide: ConfigService, useValue: { get: () => SECRET } },
        { provide: AuthService, useValue: { registerPlatformAdmin } },
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: async () => ({ id: 1, isActive: true }),
              count: async () => existingAdmins,
            },
          },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    jwt = moduleRef.get(JwtService);
  });

  afterAll(() => app.close());

  beforeEach(() => {
    registerPlatformAdmin.mockClear();
    existingAdmins = 0;
    delete process.env.PLATFORM_ADMIN_BOOTSTRAP_SECRET;
  });

  afterAll(() => {
    if (original === undefined) delete process.env.PLATFORM_ADMIN_BOOTSTRAP_SECRET;
    else process.env.PLATFORM_ADMIN_BOOTSTRAP_SECRET = original;
  });

  const post = () => request(app.getHttpServer()).post('/auth/register/platform-admin').send(body);
  const token = (platformRole: PlatformRole) => jwt.sign({ sub: 1, email: 'x@example.test', platformRole });

  it('rejects an unauthenticated request with 401', async () => {
    await post().expect(401);
    expect(registerPlatformAdmin).not.toHaveBeenCalled();
  });

  it('rejects an invalid token with 401', async () => {
    await post().set('Authorization', 'Bearer not-a-jwt').expect(401);
    expect(registerPlatformAdmin).not.toHaveBeenCalled();
  });

  it('rejects a logged-in non-admin with 403', async () => {
    await post().set('Authorization', `Bearer ${token(PlatformRole.ORG_ADMIN)}`).expect(403);
    expect(registerPlatformAdmin).not.toHaveBeenCalled();
  });

  it('works for a platform admin JWT (Saveful-enterPrise admin UI)', async () => {
    await post().set('Authorization', `Bearer ${token(PlatformRole.PLATFORM_ADMIN)}`).expect(201);
    expect(registerPlatformAdmin).toHaveBeenCalledTimes(1);
  });

  it('ignores the bootstrap header while PLATFORM_ADMIN_BOOTSTRAP_SECRET is unset', async () => {
    await post().set(PLATFORM_ADMIN_BOOTSTRAP_HEADER, BOOTSTRAP).expect(401);
    process.env.PLATFORM_ADMIN_BOOTSTRAP_SECRET = '';
    await post().set(PLATFORM_ADMIN_BOOTSTRAP_HEADER, '').expect(401);
    expect(registerPlatformAdmin).not.toHaveBeenCalled();
  });

  it('refuses the bootstrap header once a platform admin exists (one-time)', async () => {
    process.env.PLATFORM_ADMIN_BOOTSTRAP_SECRET = BOOTSTRAP;
    existingAdmins = 1;
    await post().set(PLATFORM_ADMIN_BOOTSTRAP_HEADER, BOOTSTRAP).expect(401);
    expect(registerPlatformAdmin).not.toHaveBeenCalled();
    // A platform admin JWT still works.
    await post().set(PLATFORM_ADMIN_BOOTSTRAP_HEADER, BOOTSTRAP).set('Authorization', `Bearer ${token(PlatformRole.PLATFORM_ADMIN)}`).expect(201);
  });

  it('accepts the bootstrap header only when it matches the configured secret', async () => {
    process.env.PLATFORM_ADMIN_BOOTSTRAP_SECRET = BOOTSTRAP;
    await post().set(PLATFORM_ADMIN_BOOTSTRAP_HEADER, 'wrong').expect(401);
    await post().set(PLATFORM_ADMIN_BOOTSTRAP_HEADER, BOOTSTRAP).expect(201);
    expect(registerPlatformAdmin).toHaveBeenCalledTimes(1);
  });
});

describe('bootstrapSecretMatches', () => {
  it('needs both values and an exact match', () => {
    expect(bootstrapSecretMatches('a', 'a')).toBe(true);
    expect(bootstrapSecretMatches('a', 'b')).toBe(false);
    expect(bootstrapSecretMatches('abc', 'abcd')).toBe(false);
    expect(bootstrapSecretMatches(undefined, 'a')).toBe(false);
    expect(bootstrapSecretMatches('a', undefined)).toBe(false);
    expect(bootstrapSecretMatches('', '')).toBe(false);
  });
});
