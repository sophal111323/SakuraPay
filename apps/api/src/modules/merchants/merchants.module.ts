import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import {
  AdminRole,
  AuditActorType,
  Currency,
  GatewayEnvironment,
  MerchantRole,
  MerchantStatus,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { Request } from 'express';
import { PrismaService } from '../../common/prisma/prisma.module';
import { PasswordService } from '../../common/security/password.service';
import { isPrivateOrReservedIp } from '../../common/security/ssrf-guard';
import { AuditService } from '../audit/audit.module';
import {
  type AdminPrincipal,
  AdminRolesGuard,
  AdminSessionGuard,
  CurrentAdmin,
  CurrentMerchant,
  MerchantApiKeyOrSessionGuard,
  RequireMerchantAccess,
  type MerchantPrincipal,
  MerchantRolesGuard,
  MerchantSessionGuard,
  RequireAdminRoles,
  RequireMerchantRoles,
} from '../auth/auth.guards';
import { AuthModule } from '../auth/auth.module';

export class UpdateMerchantProfileDto {
  @ApiPropertyOptional({ example: 'Mekong Digital Co., Ltd.' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  businessName?: string;

  @ApiPropertyOptional({ example: '+85512999888' })
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9\s-]{8,20}$/)
  contactPhone?: string;

  @ApiPropertyOptional({ example: 'https://cdn.mekongstore.kh/logo.png' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(512)
  logoUrl?: string;

  @ApiPropertyOptional({ example: 'https://mekongstore.kh' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(512)
  websiteUrl?: string;

  @ApiPropertyOptional({ enum: Currency })
  @IsOptional()
  @IsEnum(Currency)
  defaultCurrency?: Currency;
}

export class CreateMerchantMemberDto {
  @ApiProperty({ example: 'dev@mekongstore.kh' })
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @ApiProperty({ example: 'Dara Vann' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  fullName!: string;

  @ApiProperty({ example: 'Member#Secure2026!' })
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  password!: string;

  @ApiProperty({
    enum: [
      MerchantRole.ADMIN,
      MerchantRole.DEVELOPER,
      MerchantRole.FINANCE,
      MerchantRole.VIEWER,
    ],
  })
  @IsEnum(MerchantRole)
  role!: MerchantRole;
}

export class AdminUpdateMerchantStatusDto {
  @ApiProperty({ enum: MerchantStatus })
  @IsEnum(MerchantStatus)
  status!: MerchantStatus;

  @ApiPropertyOptional({ example: 'KYC documents verified' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

@Injectable()
export class MerchantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordService: PasswordService,
    private readonly auditService: AuditService,
  ) {}

  async getProfile(merchantId: string) {
    const merchant = await this.prisma.merchant.findFirst({
      where: { id: merchantId, deletedAt: null },
      select: {
        id: true,
        businessName: true,
        slug: true,
        contactEmail: true,
        contactPhone: true,
        logoUrl: true,
        websiteUrl: true,
        defaultCurrency: true,
        status: true,
        approvedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!merchant) {
      throw new NotFoundException('Merchant profile not found');
    }
    return merchant;
  }

  async updateProfile(
    principal: MerchantPrincipal,
    dto: UpdateMerchantProfileDto,
    ipAddress?: string,
  ) {
    for (const [fieldName, rawUrl] of [
      ['logoUrl', dto.logoUrl],
      ['websiteUrl', dto.websiteUrl],
    ] as const) {
      if (rawUrl === undefined) continue;
      let parsed: URL;
      try {
        parsed = new URL(rawUrl.trim());
      } catch {
        throw new BadRequestException(`${fieldName} must be a valid HTTPS URL`);
      }
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        throw new BadRequestException(
          `${fieldName} must use https:// without embedded credentials`,
        );
      }
      const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      if (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        isPrivateOrReservedIp(host) === true
      ) {
        throw new BadRequestException(`${fieldName} cannot point to internal or private hosts`);
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const merchant = await tx.merchant.update({
        where: { id: principal.merchantId },
        data: {
          ...(dto.businessName !== undefined
            ? { businessName: dto.businessName.trim() }
            : {}),
          ...(dto.contactPhone !== undefined
            ? { contactPhone: dto.contactPhone.trim() }
            : {}),
          ...(dto.logoUrl !== undefined ? { logoUrl: dto.logoUrl } : {}),
          ...(dto.websiteUrl !== undefined
            ? { websiteUrl: dto.websiteUrl }
            : {}),
          ...(dto.defaultCurrency !== undefined
            ? { defaultCurrency: dto.defaultCurrency }
            : {}),
        },
        select: {
          id: true,
          businessName: true,
          slug: true,
          contactEmail: true,
          contactPhone: true,
          logoUrl: true,
          websiteUrl: true,
          defaultCurrency: true,
          status: true,
          approvedAt: true,
          updatedAt: true,
        },
      });

      await this.auditService.record(
        {
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType: AuditActorType.MERCHANT_USER,
          action: 'merchant.profile.updated',
          entityType: 'Merchant',
          entityId: principal.merchantId,
          ipAddress,
        },
        tx,
      );

      return merchant;
    });

    return updated;
  }

  async getSettings(merchantId: string) {
    const [merchant, paymentSettings] = await Promise.all([
      this.getProfile(merchantId),
      this.prisma.merchantPaymentSetting.findMany({
        where: { merchantId },
        // Strict projection: NEVER select encryptedConfig or webhookIngressToken
        select: {
          id: true,
          environment: true,
          provider: true,
          maskedDisplayUrl: true,
          linkFormat: true,
          verificationCapability: true,
          connectionStatus: true,
          isEnabled: true,
          lastTestedAt: true,
          updatedAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    return {
      merchantId: merchant.id,
      status: merchant.status,
      defaultCurrency: merchant.defaultCurrency,
      providers: paymentSettings,
    };
  }

  async getMerchantAnalytics(
    merchantId: string,
    environment: GatewayEnvironment = GatewayEnvironment.TEST,
  ) {
    const sevenDaysAgo = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000);
    sevenDaysAgo.setUTCHours(0, 0, 0, 0);

    const [
      allPayments,
      activeApiKeysCount,
      activeWebhooksCount,
      recentDeliveriesCount,
    ] = await Promise.all([
      this.prisma.payment.findMany({
        where: { merchantId, environment },
        select: {
          id: true,
          publicId: true,
          referenceId: true,
          amount: true,
          currency: true,
          provider: true,
          status: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 2000,
      }),
      this.prisma.apiKey.count({
        where: { merchantId, environment, revokedAt: null },
      }),
      this.prisma.webhookEndpoint.count({
        where: { merchantId, environment, isActive: true, deletedAt: null },
      }),
      this.prisma.webhookDelivery.count({
        where: { merchantId, status: 'RETRYING' },
      }),
    ]);

    let totalPayments = 0;
    let paidPayments = 0;
    let pendingPayments = 0;
    let failedPayments = 0;
    let reviewRequiredPayments = 0;
    let usdVolume = new Prisma.Decimal(0);
    let khrVolume = new Prisma.Decimal(0);

    const dayBuckets = new Map<
      string,
      { label: string; usdAmount: number; paid: number; other: number }
    >();

    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const isoDay = d.toISOString().slice(0, 10);
      const weekday = d.toLocaleDateString('en-US', {
        weekday: 'short',
        timeZone: 'UTC',
      });
      dayBuckets.set(isoDay, {
        label: weekday,
        usdAmount: 0,
        paid: 0,
        other: 0,
      });
    }

    for (const p of allPayments) {
      totalPayments += 1;
      if (p.status === PaymentStatus.PAID) {
        paidPayments += 1;
        if (p.currency === Currency.USD) {
          usdVolume = usdVolume.add(p.amount);
        } else {
          khrVolume = khrVolume.add(p.amount);
        }
      } else if (
        p.status === PaymentStatus.PENDING ||
        p.status === PaymentStatus.CREATING
      ) {
        pendingPayments += 1;
      } else if (p.status === PaymentStatus.FAILED) {
        failedPayments += 1;
      } else if (p.status === PaymentStatus.REVIEW_REQUIRED) {
        reviewRequiredPayments += 1;
      }

      const dayKey = p.createdAt.toISOString().slice(0, 10);
      const bucket = dayBuckets.get(dayKey);
      if (bucket) {
        if (p.status === PaymentStatus.PAID) {
          bucket.paid += 1;
          const usdEquiv =
            p.currency === Currency.USD
              ? Number(p.amount.toFixed(2))
              : Number(p.amount.div(4000).toFixed(2));
          bucket.usdAmount =
            Math.round((bucket.usdAmount + usdEquiv) * 100) / 100;
        } else {
          bucket.other += 1;
        }
      }
    }

    const successRate =
      totalPayments > 0
        ? Math.round((paidPayments / totalPayments) * 1000) / 10
        : 0;

    return {
      environment,
      kpis: {
        totalPayments,
        successfulPayments: paidPayments,
        pendingPayments,
        failedPayments,
        reviewRequiredPayments,
        usdPaidVolume: usdVolume.toFixed(2),
        khrPaidVolume: khrVolume.toFixed(0),
        successRatePercent: successRate,
        activeApiKeysCount,
        activeWebhooksCount,
        retryingWebhooksCount: recentDeliveriesCount,
      },
      volumeSeries: Array.from(dayBuckets.values()).map((b) => ({
        label: b.label,
        amount: b.usdAmount,
      })),
      trendSeries: Array.from(dayBuckets.values()).map((b) => ({
        label: b.label,
        paid: b.paid,
        pendingOrFailed: b.other,
      })),
      recentTransactions: allPayments.slice(0, 6).map((p) => ({
        payment_id: p.publicId,
        reference_id: p.referenceId,
        amount_decimal:
          p.currency === Currency.KHR
            ? p.amount.toFixed(0)
            : p.amount.toFixed(2),
        currency: p.currency,
        provider: p.provider,
        status: p.status,
        created_at: p.createdAt.toISOString(),
      })),
    };
  }

  async listMembers(merchantId: string) {
    return this.prisma.merchantMember.findMany({
      where: { merchantId, user: { deletedAt: null } },
      select: {
        id: true,
        role: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            lastLoginAt: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async addMember(
    principal: MerchantPrincipal,
    dto: CreateMerchantMemberDto,
    ipAddress?: string,
  ) {
    if (dto.role === MerchantRole.OWNER) {
      throw new BadRequestException('Cannot assign additional OWNER via member invite');
    }

    const email = dto.email.trim().toLowerCase();
    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existingUser) {
      throw new ConflictException('A user with this email already exists');
    }

    const passwordHash = await this.passwordService.hashPassword(dto.password);

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          fullName: dto.fullName.trim(),
          passwordHash,
        },
      });

      const member = await tx.merchantMember.create({
        data: {
          merchantId: principal.merchantId,
          userId: user.id,
          role: dto.role,
        },
        select: {
          id: true,
          role: true,
          createdAt: true,
          user: { select: { id: true, email: true, fullName: true } },
        },
      });

      await this.auditService.record(
        {
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType: AuditActorType.MERCHANT_USER,
          action: 'merchant.member.added',
          entityType: 'MerchantMember',
          entityId: member.id,
          ipAddress,
          metadata: { role: dto.role, memberEmail: email },
        },
        tx,
      );

      return member;
    });
  }

  async adminListMerchants(statusFilter?: MerchantStatus) {
    return this.prisma.merchant.findMany({
      where: {
        deletedAt: null,
        ...(statusFilter ? { status: statusFilter } : {}),
      },
      select: {
        id: true,
        businessName: true,
        slug: true,
        contactEmail: true,
        contactPhone: true,
        defaultCurrency: true,
        status: true,
        approvedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async adminGetMerchant(merchantId: string) {
    return this.getProfile(merchantId);
  }

  async adminUpdateMerchantStatus(
    admin: AdminPrincipal,
    merchantId: string,
    dto: AdminUpdateMerchantStatusDto,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.merchant.findFirst({
      where: { id: merchantId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException('Merchant not found');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.merchant.update({
        where: { id: merchantId },
        data: {
          status: dto.status,
          ...(dto.status === MerchantStatus.ACTIVE && !existing.approvedAt
            ? { approvedAt: new Date() }
            : {}),
        },
        select: {
          id: true,
          businessName: true,
          status: true,
          approvedAt: true,
          updatedAt: true,
        },
      });

      await this.auditService.record(
        {
          merchantId,
          actorAdminId: admin.adminUserId,
          actorType: AuditActorType.ADMIN_USER,
          action: 'admin.merchant.status_changed',
          entityType: 'Merchant',
          entityId: merchantId,
          ipAddress,
          metadata: {
            fromStatus: existing.status,
            toStatus: dto.status,
            reason: dto.reason ?? null,
          },
        },
        tx,
      );

      return updated;
    });
  }
}

@ApiTags('Merchant')
@Controller('merchant')
export class MerchantController {
  constructor(private readonly merchantsService: MerchantsService) {}

  @Get('profile')
  @UseGuards(MerchantApiKeyOrSessionGuard)
  @RequireMerchantAccess('merchant:read')
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({ summary: 'Retrieve authenticated merchant profile' })
  async getProfile(@CurrentMerchant() principal: MerchantPrincipal) {
    return this.merchantsService.getProfile(principal.merchantId);
  }

  @Patch('profile')
  @UseGuards(MerchantSessionGuard, MerchantRolesGuard)
  @RequireMerchantRoles(MerchantRole.OWNER, MerchantRole.ADMIN)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Update merchant business profile (OWNER / ADMIN)' })
  async updateProfile(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Body() dto: UpdateMerchantProfileDto,
    @Req() req: Request,
  ) {
    return this.merchantsService.updateProfile(principal, dto, req.ip);
  }

  @Get('settings')
  @UseGuards(MerchantApiKeyOrSessionGuard)
  @RequireMerchantAccess('merchant:read')
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({
    summary: 'Retrieve redacted merchant payment settings and capability status',
  })
  async getSettings(@CurrentMerchant() principal: MerchantPrincipal) {
    return this.merchantsService.getSettings(principal.merchantId);
  }

  @Get('analytics')
  @UseGuards(MerchantApiKeyOrSessionGuard)
  @RequireMerchantAccess('merchant:read')
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({
    summary:
      'Retrieve aggregated merchant KPI metrics, 7-day charts, and recent transactions',
  })
  async getAnalytics(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Query('environment', new ParseEnumPipe(GatewayEnvironment, { optional: true }))
    environment?: GatewayEnvironment,
  ) {
    const env =
      principal.authType === 'API_KEY'
        ? principal.environment!
        : (environment ?? GatewayEnvironment.TEST);
    return this.merchantsService.getMerchantAnalytics(principal.merchantId, env);
  }

  @Get('members')
  @UseGuards(MerchantSessionGuard)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'List team members belonging to this merchant' })
  async listMembers(@CurrentMerchant() principal: MerchantPrincipal) {
    return this.merchantsService.listMembers(principal.merchantId);
  }

  @Post('members')
  @UseGuards(MerchantSessionGuard, MerchantRolesGuard)
  @RequireMerchantRoles(MerchantRole.OWNER, MerchantRole.ADMIN)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Add a role-scoped team member to this merchant' })
  async addMember(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Body() dto: CreateMerchantMemberDto,
    @Req() req: Request,
  ) {
    return this.merchantsService.addMember(principal, dto, req.ip);
  }
}

@ApiTags('Admin Merchants')
@Controller('admin/merchants')
@UseGuards(AdminSessionGuard, AdminRolesGuard)
@ApiBearerAuth('bearer')
export class AdminMerchantsController {
  constructor(private readonly merchantsService: MerchantsService) {}

  @Get()
  @ApiOperation({ summary: 'List registered merchants across platform' })
  async list(
    @Query('status', new ParseEnumPipe(MerchantStatus, { optional: true }))
    status?: MerchantStatus,
  ) {
    return this.merchantsService.adminListMerchants(status);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Inspect single merchant profile' })
  async getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.merchantsService.adminGetMerchant(id);
  }

  @Patch(':id/status')
  @RequireAdminRoles(AdminRole.SUPER_ADMIN, AdminRole.COMPLIANCE)
  @ApiOperation({
    summary:
      'Approve, suspend, or reject a merchant account (audited, SUPER_ADMIN / COMPLIANCE)',
  })
  async updateStatus(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminUpdateMerchantStatusDto,
    @Req() req: Request,
  ) {
    return this.merchantsService.adminUpdateMerchantStatus(
      admin,
      id,
      dto,
      req.ip,
    );
  }
}

@Module({
  imports: [AuthModule],
  controllers: [MerchantController, AdminMerchantsController],
  providers: [MerchantsService],
  exports: [MerchantsService],
})
export class MerchantsModule {}
