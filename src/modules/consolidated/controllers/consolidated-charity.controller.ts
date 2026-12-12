import {
  Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query, Req, UploadedFiles, UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth } from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { ConsolidatedEnabledGuard } from '../consolidated-enabled.guard';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { ReportProblemDto, SubmitItemCheckDto } from '../dto/item-check.dto';
import { MAX_PROBLEM_PHOTOS } from '../consolidated.constants';
import { ConsolidatedCompletionService } from '../services/consolidated-completion.service';
import { InvitationListQueryDto, SaveChilledFoodDto } from '../dto/preferred.dto';
import { ConsolidatedCharityInvitationService } from '../services/consolidated-charity-invitation.service';
import { ConsolidatedChilledFoodService } from '../services/consolidated-chilled-food.service';

type Req = Request & { user: Jwtpayload };

/**
 * The charity's side of a collection.
 *
 * Nothing here exposes which outlets contributed, or the word "consolidated" —
 * the app shows an item check because the listing said `requiresItemCheck`,
 * not because it was told why (SPEC §2.4).
 */
@Controller('consolidated/charity')
@UseGuards(ConsolidatedEnabledGuard, JwtAuthGuard)
@ApiBearerAuth('bearer')
export class ConsolidatedCharityController {
  constructor(
    private readonly completion: ConsolidatedCompletionService,
    private readonly invitations: ConsolidatedCharityInvitationService,
    private readonly chilledFood: ConsolidatedChilledFoodService,
  ) {}

  // ─── Preferred charities: invitations (SPEC §9.5) ─────────────────────────

  /** `open` (default) or `all`, newest pickup first, with `pendingCount`. */
  @Get('invitations')
  listInvitations(@Req() req: Req, @Query() query: InvitationListQueryDto) {
    return this.invitations.list(req.user, query.status ?? 'open');
  }

  @Get('invitations/:id')
  invitation(@Req() req: Req, @Param('id', ParseIntPipe) id: number) {
    return this.invitations.detail(req.user, id);
  }

  /** BR5: first to accept wins. 409 PC_INVITATION_CLOSED with `reason` otherwise. */
  @Post('invitations/:id/accept')
  @HttpCode(200)
  accept(@Req() req: Req, @Param('id', ParseIntPipe) id: number) {
    return this.invitations.accept(req.user, id, req);
  }

  @Post('invitations/:id/decline')
  @HttpCode(200)
  decline(@Req() req: Req, @Param('id', ParseIntPipe) id: number) {
    return this.invitations.decline(req.user, id, req);
  }

  /** BR9: the accepted charity can no longer collect. */
  @Post('invitations/:id/withdraw')
  @HttpCode(200)
  withdraw(@Req() req: Req, @Param('id', ParseIntPipe) id: number) {
    return this.invitations.withdraw(req.user, id, req);
  }

  // ─── Preferred charities: chilled food (X9, SPEC §9.6) ─────────────────────

  @Get('chilled-food')
  chilledFoodPending(@Req() req: Req) {
    return this.chilledFood.pending(req.user);
  }

  /** First answer wins; 403 PC_NOT_YOUR_SITE (nothing saved) for a site the caller can't answer. */
  @Put('chilled-food')
  saveChilledFood(@Req() req: Req, @Body() dto: SaveChilledFoodDto) {
    return this.chilledFood.save(req.user, dto, req);
  }

  /** The items to confirm, the declaration, and any change awaiting review. */
  @Get('claims/:claimId/item-check')
  itemCheck(@Req() req: Req, @Param('claimId', ParseIntPipe) claimId: number) {
    return this.completion.itemCheck(req.user, claimId);
  }

  /** Records what was accepted, rejected and unavailable, item by item. */
  @Post('claims/:claimId/item-check')
  submit(
    @Req() req: Req,
    @Param('claimId', ParseIntPipe) claimId: number,
    @Body() dto: SubmitItemCheckDto,
  ) {
    return this.completion.submitItemCheck(req.user, claimId, dto, req);
  }

  /** Something was wrong with the pickup: saved and emailed to Saveful support. Photos as `photos`. */
  @Post('claims/:claimId/problem')
  @UseInterceptors(FilesInterceptor('photos', MAX_PROBLEM_PHOTOS, { limits: { fileSize: 10 * 1024 * 1024 } }))
  reportProblem(
    @Req() req: Req,
    @Param('claimId', ParseIntPipe) claimId: number,
    @Body() dto: ReportProblemDto,
    @UploadedFiles() photos?: Express.Multer.File[],
  ) {
    return this.completion.reportProblem(req.user, claimId, dto, photos ?? [], req);
  }

  /** Confirms the charity has seen a change made after they claimed. */
  @Post('changes/:changeId/acknowledge')
  acknowledge(@Req() req: Req, @Param('changeId', ParseIntPipe) changeId: number) {
    return this.completion.acknowledgeChange(req.user, changeId, req);
  }
}
