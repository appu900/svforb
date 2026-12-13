import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { PlatformRole } from '@prisma/client';
import * as request from 'supertest';
import { JwtStrategy } from '../../common/strategies/jwt.strategy';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisGeoSearchController } from '../redis-geo-search/redis.geosearch.controller';
import { RedisGeoSearchService } from '../redis-geo-search/redis.geosearch.service';
import { OrganizationController } from './organization.controller';
import { OrganisationService } from './organization.service';

const SECRET = 'unit-test-jwt-secret';

/** R-SEC-05: routes that used to accept anonymous callers. */
describe('R-SEC-05 formerly unauthenticated routes', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const updateOrganizationLocation = jest.fn().mockResolvedValue({ message: 'ok' });
  const searchNearbyCharities = jest.fn().mockResolvedValue([]);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({ secret: SECRET })],
      controllers: [OrganizationController, RedisGeoSearchController],
      providers: [
        JwtStrategy,
        { provide: ConfigService, useValue: { get: () => SECRET } },
        { provide: PrismaService, useValue: { user: { findUnique: async () => ({ id: 1, isActive: true }) } } },
        { provide: OrganisationService, useValue: { updateOrganizationLocation } },
        { provide: RedisGeoSearchService, useValue: { searchNearbyCharities } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    jwt = moduleRef.get(JwtService);
  });

  afterAll(() => app.close());
  beforeEach(() => {
    updateOrganizationLocation.mockClear();
    searchNearbyCharities.mockClear();
  });

  const bearer = (orgId?: number) =>
    `Bearer ${jwt.sign({ sub: 1, email: 'u@example.test', platformRole: PlatformRole.ORG_USER, orgId })}`;

  describe('PATCH /organization/ccordinates/:id', () => {
    const patch = (id: number | string) =>
      request(app.getHttpServer()).patch(`/organization/ccordinates/${id}`).send({ latitude: -33.86, longitude: 151.2 });

    it('rejects anonymous callers with 401', async () => {
      await patch(5).expect(401);
      expect(updateOrganizationLocation).not.toHaveBeenCalled();
    });

    it("rejects another organisation's member with 403", async () => {
      await patch(5).set('Authorization', bearer(6)).expect(403);
      await patch(5).set('Authorization', bearer(undefined)).expect(403);
      expect(updateOrganizationLocation).not.toHaveBeenCalled();
    });

    it('lets a member update their own organisation', async () => {
      await patch(5).set('Authorization', bearer(5)).expect(200);
      expect(updateOrganizationLocation).toHaveBeenCalledWith(expect.anything(), 5);
    });

    it('rejects a non-numeric id with 400', async () => {
      await patch('abc').set('Authorization', bearer(5)).expect(400);
    });
  });

  describe('GET /geo/nearby-charities', () => {
    const get = () => request(app.getHttpServer()).get('/geo/nearby-charities?lat=-33.86&lng=151.2');

    it('rejects anonymous callers with 401', async () => {
      await get().expect(401);
      expect(searchNearbyCharities).not.toHaveBeenCalled();
    });

    it('works for a logged-in user', async () => {
      await get().set('Authorization', bearer(5)).expect(200);
      expect(searchNearbyCharities).toHaveBeenCalled();
    });
  });
});
