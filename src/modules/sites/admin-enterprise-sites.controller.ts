import {
  Body,
  Controller,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../common/guards/platform-admin.guard';
import { SkipSubscriptionCheck } from '../subscriptions/decorators/skip-subscription-check.decorator';
import { Jwtpayload } from '../auth/interface/jwt.interface';
import {
  AssignExistingSiteAdminDto,
  CreateSiteDto,
  SetSiteStatusDto,
  UpdateSiteDto,
} from './dto/sites.dto';
import { SitesService } from './service/sites.service';
import { ApiBearerAuth } from '@nestjs/swagger';

@Controller('admin/enterprise')
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@SkipSubscriptionCheck()
@ApiBearerAuth('bearer')
export class AdminEnterpriseSitesController {
  constructor(private readonly sitesService: SitesService) {}

  @Post(':organisationId/sites')
  createSite(
    @Req() req: Request & { user: Jwtpayload },
    @Param('organisationId', ParseIntPipe) organisationId: number,
    @Body() dto: CreateSiteDto,
  ) {
    return this.sitesService.createSiteForOrganisation(
      req.user,
      organisationId,
      dto,
    );
  }

  @Patch(':organisationId/sites/:siteId')
  updateSite(
    @Req() req: Request & { user: Jwtpayload },
    @Param('organisationId', ParseIntPipe) organisationId: number,
    @Param('siteId', ParseIntPipe) siteId: number,
    @Body() dto: UpdateSiteDto,
  ) {
    return this.sitesService.updateSiteForOrganisation(
      req.user,
      organisationId,
      siteId,
      dto,
    );
  }

  /** Deactivate or reactivate a site. Unlike DELETE /sites/:id, everyone keeps their access. */
  @Patch(':organisationId/sites/:siteId/status')
  setSiteStatus(
    @Req() req: Request & { user: Jwtpayload },
    @Param('organisationId', ParseIntPipe) organisationId: number,
    @Param('siteId', ParseIntPipe) siteId: number,
    @Body() dto: SetSiteStatusDto,
  ) {
    return this.sitesService.setSiteActiveForOrganisation(
      req.user,
      organisationId,
      siteId,
      dto.isActive,
    );
  }

  @Post(':organisationId/sites/:siteId/assign-admin')
  assignExistingSiteAdmin(
    @Req() req: Request & { user: Jwtpayload },
    @Param('organisationId', ParseIntPipe) organisationId: number,
    @Param('siteId', ParseIntPipe) siteId: number,
    @Body() dto: AssignExistingSiteAdminDto,
  ) {
    return this.sitesService.assignExistingSiteAdminForOrganisation(
      req.user,
      organisationId,
      siteId,
      dto,
    );
  }
}
