import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Module,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  EnableAdminMfaDto,
  ForgotPasswordDto,
  GoogleExchangeDto,
  LoginDto,
  RefreshTokenDto,
  RegisterMerchantDto,
  ResetPasswordDto,
} from './auth.dto';
import {
  type AdminPrincipal,
  AdminRolesGuard,
  AdminSessionGuard,
  CurrentAdmin,
  CurrentMerchant,
  MerchantApiKeyOrSessionGuard,
  type MerchantPrincipal,
  MerchantRolesGuard,
  MerchantSessionGuard,
} from './auth.guards';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';

function extractMeta(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent:
      typeof req.headers['user-agent'] === 'string'
        ? req.headers['user-agent']
        : undefined,
  };
}

@ApiTags('Merchant Authentication')
@Controller('auth/merchant')
export class MerchantAuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Register a new merchant account (initial status PENDING)' })
  async register(@Body() dto: RegisterMerchantDto, @Req() req: Request) {
    return this.authService.registerMerchant(dto, extractMeta(req));
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Authenticate merchant user and issue session tokens' })
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.loginMerchant(dto, extractMeta(req));
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Rotate merchant refresh token and issue new access JWT' })
  async refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refreshMerchantSession(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(MerchantSessionGuard)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Revoke current merchant session and access token JTI' })
  async logout(@CurrentMerchant() principal: MerchantPrincipal) {
    return this.authService.logoutMerchant(principal);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @UseGuards(MerchantSessionGuard)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Revoke all active sessions for the current merchant user' })
  async logoutAll(@CurrentMerchant() principal: MerchantPrincipal) {
    return this.authService.logoutAllMerchantSessions(principal);
  }

  @Get('me')
  @UseGuards(MerchantSessionGuard)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Retrieve current merchant user and workspace context' })
  async me(@CurrentMerchant() principal: MerchantPrincipal) {
    return this.authService.getMerchantMe(principal);
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Request password reset instructions (uniform response)' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.requestPasswordReset(dto);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Reset password using single-use token and revoke sessions' })
  async resetPassword(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    return this.authService.resetPassword(dto, extractMeta(req));
  }

  @Get('google/status')
  @ApiOperation({ summary: 'Check whether Google OAuth 2.0 is configured' })
  googleStatus() {
    return this.authService.getGoogleOAuthStatus();
  }

  @Get('google')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Initiate Google OAuth 2.0 PKCE authentication for merchant registration/login' })
  async googleStart(
    @Res() res: Response,
    @Query('businessName') businessName?: string,
  ) {
    const url = await this.authService.startGoogleOAuthRedirect(businessName);
    res.redirect(302, url);
  }

  @Get('google/callback')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Handle Google OAuth 2.0 callback and redirect with one-time exchange code' })
  async googleCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const redirectUrl = await this.authService.handleGoogleOAuthCallback(
      { code, state, error },
      extractMeta(req),
    );
    res.redirect(302, redirectUrl);
  }

  @Post('google/exchange')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Exchange single-use Google OAuth code for merchant session tokens' })
  async googleExchange(@Body() dto: GoogleExchangeDto) {
    return this.authService.exchangeGoogleAuthCode(dto.code);
  }
}

@ApiTags('Admin Authentication')
@Controller('admin/auth')
export class AdminAuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @ApiOperation({ summary: 'Authenticate isolated platform administrator' })
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.loginAdmin(dto, extractMeta(req));
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({ summary: 'Rotate admin refresh token' })
  async refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refreshAdminSession(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AdminSessionGuard)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Revoke current admin session immediately' })
  async logout(@CurrentAdmin() principal: AdminPrincipal) {
    return this.authService.logoutAdmin(principal);
  }

  @Get('me')
  @UseGuards(AdminSessionGuard)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Retrieve authenticated admin profile' })
  async me(@CurrentAdmin() principal: AdminPrincipal) {
    return this.authService.getAdminMe(principal);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AdminSessionGuard)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Revoke all active sessions for current admin' })
  async logoutAll(@CurrentAdmin() principal: AdminPrincipal) {
    return this.authService.logoutAllAdminSessions(principal);
  }

  @Post('mfa/enroll')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AdminSessionGuard)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Generate a new TOTP secret for admin MFA enrollment' })
  async enrollMfa(@CurrentAdmin() principal: AdminPrincipal) {
    return this.authService.enrollAdminMfa(principal);
  }

  @Post('mfa/enable')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AdminSessionGuard)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Verify TOTP code and enable mandatory MFA for admin' })
  async enableMfa(
    @CurrentAdmin() principal: AdminPrincipal,
    @Body() dto: EnableAdminMfaDto,
    @Req() req: Request,
  ) {
    return this.authService.enableAdminMfa(
      principal,
      dto.totpCode,
      extractMeta(req),
    );
  }
}

@Module({
  controllers: [MerchantAuthController, AdminAuthController],
  providers: [
    SessionService,
    AuthService,
    MerchantSessionGuard,
    MerchantApiKeyOrSessionGuard,
    MerchantRolesGuard,
    AdminSessionGuard,
    AdminRolesGuard,
  ],
  exports: [
    SessionService,
    AuthService,
    MerchantSessionGuard,
    MerchantApiKeyOrSessionGuard,
    MerchantRolesGuard,
    AdminSessionGuard,
    AdminRolesGuard,
  ],
})
export class AuthModule {}
