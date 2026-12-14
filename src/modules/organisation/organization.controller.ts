import { Body, Controller, ForbiddenException, Logger, Param, Patch, Post, Req, UploadedFile, UseGuards, UseInterceptors, ParseIntPipe } from "@nestjs/common";
import { FileInterceptor } from '@nestjs/platform-express';
import { Request } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Jwtpayload } from '../auth/interface/jwt.interface';
import { ApiBearerAuth } from '@nestjs/swagger';
import { OrganisationService } from "./organization.service";
import { UpdateLocationDto, UpdateOrganizationDto } from "./dto/update.location.dto";


//bhAi ki api
@Controller('organization')
export class OrganizationController {
    private readonly logger = new Logger(OrganizationController.name)
    constructor(private readonly organizationService: OrganisationService) { }

    /** Members of the organisation only (R-SEC-05). Callers: Saveful-Business, Saveful-enterPrise business portal. */
    @Patch('ccordinates/:organizationId')
    @UseGuards(JwtAuthGuard)
    @ApiBearerAuth('bearer')
    async updateOrganizationLocation(
        @Req() req: Request & { user: Jwtpayload },
        @Param('organizationId', ParseIntPipe) organizationId: number,
        @Body() dto: UpdateLocationDto,
    ) {
        if (!req.user?.orgId || req.user.orgId !== organizationId) {
            throw new ForbiddenException('You can only update your own organisation');
        }
        return await this.organizationService.updateOrganizationLocation(dto, organizationId);
    }

    @Patch(':orgId')
    @UseGuards(JwtAuthGuard)
    @ApiBearerAuth('bearer')
    @UseInterceptors(FileInterceptor('logo'))
    updateOrganization(
        @Req() req: Request & { user: Jwtpayload },
        @Param('orgId', ParseIntPipe) orgId: number,
        @Body() dto: UpdateOrganizationDto,
        @UploadedFile() logo?: Express.Multer.File,
    ) {
        return this.organizationService.updateOrganization(req.user, orgId, dto, logo);
    }
}
