import {
  Controller,
  Get,
  Query,
  ParseFloatPipe,
  DefaultValuePipe,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { Region } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RedisGeoSearchService } from './redis.geosearch.service';
import { ApiBearerAuth } from '@nestjs/swagger';


@Controller('geo')
export class RedisGeoSearchController {
  constructor(private readonly geoSearch: RedisGeoSearchService) {}

  // GET /geo/nearby-charities?lat=12.97&lng=77.59&radiusKm=10&region=IN
  // Logged-in users only (R-SEC-05); called by Saveful-Business CreateConnectionScreen.
  @Get('nearby-charities')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('bearer')
  async getNearbyCharities(
    @Query('lat', ParseFloatPipe) lat: number,
    @Query('lng', ParseFloatPipe) lng: number,
    @Query('radiusKm', new DefaultValuePipe(10), ParseIntPipe) radiusKm: number,
    @Query('region', new DefaultValuePipe(Region.IN)) region: Region,
  ) {
    return this.geoSearch.searchNearbyCharities(lat, lng, radiusKm, region);
  }
}
