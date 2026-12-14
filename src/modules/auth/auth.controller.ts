import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthService } from './service/auth.service';
import {
  ForgotPasswordDto,
  LoginDto,
  RegisterBusinessDto,
  RegisterCharityDto,
  RegisterPlatformAdminDto,
  ResetPasswordDto,
  VerifyEmailOtpDto,
  UpdateProfileDto,
} from './dto/auth.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Jwtpayload } from './interface/jwt.interface';
import { Request } from 'express';
import { ResendVerficationOtpDto } from './dto/resend-verification.dto';
import { RegisterFarmerProducerDto } from './dto/register.farmer.producer.dto';
import { RegisterFarmerConsumerDto } from './dto/register.farmer.consumer.dto';
import { SkipSubscriptionCheck } from '../subscriptions/decorators/skip-subscription-check.decorator';
import { ApiBearerAuth, ApiHeader, ApiResponse } from '@nestjs/swagger';
import {
  PLATFORM_ADMIN_BOOTSTRAP_HEADER,
  PlatformAdminOrBootstrapGuard,
} from './guards/platform-admin-or-bootstrap.guard';
import { InvalidatesCache } from '../../infra/http-cache/http-cache.decorators';

/** Account management stays reachable regardless of billing state. */
@Controller('auth')
@SkipSubscriptionCheck()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register/business')
  @UseInterceptors(FileInterceptor('logo'))
  registerBusiness(
    @Body() dto: RegisterBusinessDto,
    @UploadedFile() logo?: Express.Multer.File,
  ) {
    return this.authService.registerBusiness(dto, logo);
  }

  @Post('register/charity')
  @UseInterceptors(FileInterceptor('logo'))
  registerCharity(
    @Body() dto: RegisterCharityDto,
    @UploadedFile() logo?: Express.Multer.File,
  ) {
    return this.authService.registerCharity(dto, logo);
  }

  @Post('register/farmer-producer')
  @UseInterceptors(FileInterceptor('logo'))
  registerFarmerProducer(
    @Body() dto: RegisterFarmerProducerDto,
    @UploadedFile() logo?: Express.Multer.File,
  ) {
    return this.authService.registerFarmerProducer(dto, logo);
  }

  @Post('register/farmer-consumer')
  @UseInterceptors(FileInterceptor('logo'))
  registerFarmerConsumer(
    @Body() dto: RegisterFarmerConsumerDto,
    @UploadedFile() logo?: Express.Multer.File,
  ) {
    return this.authService.registerFarmerConsumer(dto, logo);
  }

  /** Platform admin JWT, or the one-time bootstrap header while PLATFORM_ADMIN_BOOTSTRAP_SECRET is set (R-SEC-05). */
  @Post('register/platform-admin')
  @UseGuards(PlatformAdminOrBootstrapGuard)
  @ApiBearerAuth('bearer')
  @ApiHeader({
    name: PLATFORM_ADMIN_BOOTSTRAP_HEADER,
    required: false,
    description: 'One-time bootstrap secret; only accepted while PLATFORM_ADMIN_BOOTSTRAP_SECRET is set.',
  })
  @ApiResponse({ status: 401, description: 'No valid token and no valid bootstrap header.' })
  @ApiResponse({ status: 403, description: 'Token is not a platform admin.' })
  registerPlatformAdmin(@Body() dto: RegisterPlatformAdminDto) {
    return this.authService.registerPlatformAdmin(dto);
  }

  @Post('login')
  @InvalidatesCache()
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Post('verify-email')
  verifyEmail(@Body() dto: VerifyEmailOtpDto) {
    return this.authService.verifyEmail(dto);
  }

  @Get('profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('bearer')
  getProfile(@Req() req: Request & { user: Jwtpayload }) {
    return this.authService.getProfile(req.user.sub);
  }

  @Patch('profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('bearer')
  updateProfile(
    @Req() req: Request & { user: Jwtpayload },
    @Body() dto: UpdateProfileDto,
  ) {
    return this.authService.updateProfile(req.user.sub, dto.phoneNumber);
  }

  @Post('forgot-password')
  @InvalidatesCache()
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Post('/resend-verification')
  @InvalidatesCache()
  sendVerificationOtp(@Body() dto: ResendVerficationOtpDto) {
    return this.authService.resendVerificationEmail(dto.email);
  }
}
