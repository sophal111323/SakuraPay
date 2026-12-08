import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import {
  AdminRole,
  AuditActorType,
  Currency,
  GatewayEnvironment,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { IsDefined, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { z } from 'zod';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ApiKeyCryptoService } from '../../common/security/api-key-crypto.service';
import { AuditService } from '../audit/audit.module';
import {
  type AdminPrincipal,
  AdminRolesGuard,
  AdminSessionGuard,
  CurrentAdmin,
  RequireAdminRoles,
} from '../auth/auth.guards';
import { AuthModule } from '../auth/auth.module';
import { HealthModule, HealthService } from '../health/health.module';
import { BrowserMonitorWorkerService } from '../monitoring/browser-monitor-worker.service';
import { MonitoringModule } from '../monitoring/monitoring.module';
import { MonitoringQueueService } from '../monitoring/monitoring-queue.service';
import { formatStoredDecimal } from '../payments/money.util';
import { PaymentsModule } from '../payments/payments.module';
import { PaymentsService } from '../payments/payments.service';
import { ProvidersModule } from '../providers/providers.module';
import { VerificationModule } from '../verification/verification.module';
import { VerificationWorkerService } from '../verification/verification.worker';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { WebhookWorkerService } from '../webhooks/webhook.worker';

export class UpdateSystemSettingDto {
  @ApiProperty({ example: 'platform.payment_default_ttl_seconds' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  key!: string;

  @ApiProperty({ example: 900 })
  @IsDefined()
  value!: Prisma.InputJsonValue;
}

export class AdminRevokeApiKeyDto {
  @ApiPropertyOptional({ example: 'Compromised credential reported by security' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

const ALLOWED_SYSTEM_SETTING_SCHEMAS: Readonly<Record<string, z.ZodTypeAny>> = {
  'platform.supported_currencies': z.array(z.enum(['USD', 'KHR'])).min(1),
  'platform.payment_default_ttl_seconds': z.number().int().min(60).max(86_400),
  'platform.maintenance_mode': z.boolean(),
  'platform.transaction_limits': z
    .object({
      USD: z
        .object({
          min: z.number().positive(),
          max: z.number().positive(),
        })
        .refine((v) => v.max >= v.min, 'USD max must be >= min')
        .optional(),
      KHR: z
        .object({
          min: z.number().positive(),
          max: z.number().positive(),
        })
        .refine((v) => v.max >= v.min, 'KHR max must be >= min')
        .optional(),
    })
    .strict(),
};

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly apiKeyCrypto: ApiKeyCryptoService,
    private readonly auditService: AuditService,
    private readonly paymentsService: PaymentsService,
    private readonly healthService: HealthService,
    private readonly monitoringQueue: MonitoringQueueService,
    private readonly browserMonitorWorker: BrowserMonitorWorkerService,
    private readonly verificationWorkers: VerificationWorkerService,
    private readonly webhookWorkers: WebhookWorkerService,
  ) {}

  async getPlatformOverview() {
    const [
      merchantGroups,
      paymentRows,
      activeKeysCount,
      retryingDeliveries,
      deadLetterDeliveries,
      recentAudits,
    ] = await Promise.all([
      this.prisma.merchant.groupBy({
        by: ['status'],
        where: { deletedAt: null },
        _count: { _all: true },
      }),
      this.prisma.payment.groupBy({
        by: ['status', 'currency'],
        _count: { _all: true },
        _sum: { amount: true },
      }),
      this.prisma.apiKey.count({ where: { revokedAt: null } }),
      this.prisma.webhookDelivery.count({ where: { status: 'RETRYING' } }),
      this.prisma.webhookDelivery.count({ where: { status: 'DEAD_LETTER' } }),
      this.prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          id: true,
          actorType: true,
          action: true,
          entityType: true,
          entityId: true,
          createdAt: true,
        },
      }),
    ]);

    const merchantsByStatus: Record<string, number> = {
      PENDING: 0,
      ACTIVE: 0,
      SUSPENDED: 0,
      REJECTED: 0,
    };
    let totalMerchants = 0;
    for (const g of merchantGroups) {
      merchantsByStatus[g.status] = g._count._all;
      totalMerchants += g._count._all;
    }

    let usdPaidVolume = new Prisma.Decimal(0);
    let khrPaidVolume = new Prisma.Decimal(0);
    let totalPayments = 0;
    let paidCount = 0;
    let pendingCount = 0;
    let reviewCount = 0;
    let failedCount = 0;

    for (const p of paymentRows) {
      const count = p._count._all;
      totalPayments += count;
      if (p.status === PaymentStatus.PAID) {
        paidCount += count;
        if (p._sum.amount) {
          if (p.currency === Currency.USD) usdPaidVolume = usdPaidVolume.add(p._sum.amount);
          else khrPaidVolume = khrPaidVolume.add(p._sum.amount);
        }
      } else if (
        p.status === PaymentStatus.PENDING ||
        p.status === PaymentStatus.CREATING
      ) {
        pendingCount += count;
      } else if (p.status === PaymentStatus.REVIEW_REQUIRED) {
        reviewCount += count;
      } else if (p.status === PaymentStatus.FAILED) {
        failedCount += count;
      }
    }

    return {
      merchants: {
        total: totalMerchants,
        byStatus: merchantsByStatus,
      },
      payments: {
        total: totalPayments,
        paid: paidCount,
        pending: pendingCount,
        reviewRequired: reviewCount,
        failed: failedCount,
        usdPaidVolume: usdPaidVolume.toFixed(2),
        khrPaidVolume: khrPaidVolume.toFixed(0),
      },
      securityAndWebhooks: {
        activeApiKeys: activeKeysCount,
        retryingWebhooks: retryingDeliveries,
        deadLetterWebhooks: deadLetterDeliveries,
      },
      recentAudits,
    };
  }

  async getMerchantDeepDetails(merchantId: string) {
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
        members: {
          select: {
            id: true,
            role: true,
            user: { select: { id: true, email: true, fullName: true } },
          },
        },
        // Strict secret redaction: never select encryptedConfig, keyHash, or encryptedSecret
        paymentSettings: {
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
          },
        },
        apiKeys: {
          select: {
            id: true,
            name: true,
            environment: true,
            keyPrefix: true,
            lastUsedAt: true,
            revokedAt: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        webhookEndpoints: {
          where: { deletedAt: null },
          select: {
            id: true,
            environment: true,
            url: true,
            secretVersion: true,
            isActive: true,
            createdAt: true,
          },
        },
      },
    });

    if (!merchant) {
      throw new NotFoundException('Merchant not found');
    }

    return {
      ...merchant,
      apiKeys: merchant.apiKeys.map((k) => ({
        ...k,
        maskedKey: this.apiKeyCrypto.formatMaskedKey(k.keyPrefix),
      })),
    };
  }

  async listPlatformPayments(query: {
    status?: PaymentStatus;
    environment?: GatewayEnvironment;
    search?: string;
  }) {
    const rows = await this.prisma.payment.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.environment ? { environment: query.environment } : {}),
        ...(query.search
          ? {
              OR: [
                {
                  publicId: {
                    contains: query.search.trim(),
                    mode: 'insensitive',
                  },
                },
                {
                  referenceId: {
                    contains: query.search.trim(),
                    mode: 'insensitive',
                  },
                },
              ],
            }
          : {}),
      },
      include: {
        merchant: {
          select: { id: true, businessName: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });

    return rows.map((r) => {
      const formatted = formatStoredDecimal(r.amount, r.currency);
      return {
        id: r.id,
        payment_id: r.publicId,
        merchant_id: r.merchantId,
        merchant_name: r.merchant.businessName,
        environment: r.environment,
        reference_id: r.referenceId,
        amount_decimal: formatted.canonicalString,
        currency: r.currency,
        provider: r.provider,
        status: r.status,
        paid_at: r.paidAt ? r.paidAt.toISOString() : null,
        created_at: r.createdAt.toISOString(),
      };
    });
  }

  async getPlatformPaymentDetail(identifier: string) {
    const trimmed = identifier.trim();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        trimmed,
      );

    const payment = await this.prisma.payment.findFirst({
      where: isUuid ? { id: trimmed } : { publicId: trimmed },
      include: {
        merchant: { select: { id: true, businessName: true } },
        attempts: { orderBy: { attemptNumber: 'asc' } },
        events: { orderBy: { createdAt: 'asc' } },
        verifications: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!payment) {
      throw new NotFoundException('Payment not found');
    }

    return {
      payment: {
        ...this.paymentsService.serializePayment(payment),
        merchant_name: payment.merchant.businessName,
      },
      attempts: payment.attempts,
      events: payment.events,
      verifications: payment.verifications,
    };
  }

  async listPlatformProviderConfigs() {
    return this.prisma.merchantPaymentSetting.findMany({
      select: {
        id: true,
        merchantId: true,
        environment: true,
        provider: true,
        maskedDisplayUrl: true,
        linkFormat: true,
        verificationCapability: true,
        connectionStatus: true,
        isEnabled: true,
        lastTestedAt: true,
        updatedAt: true,
        merchant: {
          select: { businessName: true, status: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
  }

  async listPlatformApiKeys() {
    const keys = await this.prisma.apiKey.findMany({
      select: {
        id: true,
        merchantId: true,
        name: true,
        environment: true,
        keyPrefix: true,
        lastUsedAt: true,
        revokedAt: true,
        createdAt: true,
        merchant: {
          select: { businessName: true, status: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return keys.map((k) => ({
      ...k,
      maskedKey: this.apiKeyCrypto.formatMaskedKey(k.keyPrefix),
    }));
  }

  async adminRevokeMerchantApiKey(
    admin: AdminPrincipal,
    keyId: string,
    reason?: string,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.apiKey.findUnique({
      where: { id: keyId },
    });
    if (!existing) {
      throw new NotFoundException('API key not found');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.apiKey.update({
        where: { id: existing.id },
        data: { revokedAt: existing.revokedAt ?? new Date() },
        select: {
          id: true,
          merchantId: true,
          keyPrefix: true,
          revokedAt: true,
        },
      });

      await this.auditService.record(
        {
          merchantId: existing.merchantId,
          actorAdminId: admin.adminUserId,
          actorType: AuditActorType.ADMIN_USER,
          action: 'admin.api_key.revoked',
          entityType: 'ApiKey',
          entityId: existing.id,
          ipAddress,
          metadata: {
            keyPrefix: existing.keyPrefix,
            reason: reason ?? 'Emergency administrative revocation',
          },
        },
        tx,
      );

      return updated;
    });
  }

  async listAuditLogs(query: { actorType?: AuditActorType; search?: string }) {
    return this.prisma.auditLog.findMany({
      where: {
        ...(query.actorType ? { actorType: query.actorType } : {}),
        ...(query.search
          ? {
              action: { contains: query.search.trim(), mode: 'insensitive' },
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async listSystemSecurityLogs() {
    return this.prisma.auditLog.findMany({
      where: {
        OR: [
          { action: { startsWith: 'security.' } },
          { action: { startsWith: 'worker.' } },
          { action: { startsWith: 'verification.' } },
          { action: { startsWith: 'admin.' } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async getSystemHealthAndQueues() {
    const [readiness, verificationQueues, webhookQueues, browserMonitorQueue] = await Promise.all([
      this.healthService.getReadiness(),
      this.verificationWorkers.getQueueTelemetry(),
      this.webhookWorkers.getWebhookQueueTelemetry(),
      this.monitoringQueue.getTelemetry(),
    ]);

    return {
      readiness,
      verificationWorkers: verificationQueues,
      webhookWorkers: webhookQueues,
      abaBrowserMonitoring: {
        ...this.browserMonitorWorker.getTelemetry(),
        queues: browserMonitorQueue,
      },
    };
  }

  async listSystemSettings() {
    return this.prisma.systemSetting.findMany({
      where: { isEncrypted: false },
      orderBy: { key: 'asc' },
    });
  }

  async updateSystemSetting(
    admin: AdminPrincipal,
    dto: UpdateSystemSettingDto,
    ipAddress?: string,
  ) {
    const settingSchema = ALLOWED_SYSTEM_SETTING_SCHEMAS[dto.key];
    if (!settingSchema) {
      throw new BadRequestException(
        `Unsupported platform setting key "${dto.key}"`,
      );
    }
    const parsedSetting = settingSchema.safeParse(dto.value);
    if (!parsedSetting.success) {
      throw new BadRequestException(
        `Invalid value for "${dto.key}": ${parsedSetting.error.issues[0]?.message ?? 'schema mismatch'}`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.systemSetting.upsert({
        where: { key: dto.key },
        create: {
          key: dto.key,
          value: dto.value,
          isEncrypted: false,
          updatedByAdminId: admin.adminUserId,
        },
        update: {
          value: dto.value,
          updatedByAdminId: admin.adminUserId,
        },
      });

      await this.auditService.record(
        {
          actorAdminId: admin.adminUserId,
          actorType: AuditActorType.ADMIN_USER,
          action: 'admin.system_setting.updated',
          entityType: 'SystemSetting',
          entityId: updated.id,
          ipAddress,
          metadata: { key: dto.key, value: dto.value },
        },
        tx,
      );

      return updated;
    });
  }
}

@ApiTags('Admin Platform Governance & Monitoring')
@Controller('admin')
@UseGuards(AdminSessionGuard, AdminRolesGuard)
@ApiBearerAuth('bearer')
export class AdminGovernanceController {
  constructor(private readonly adminService: AdminService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Platform-wide merchant, payment, and queue KPIs' })
  async getOverview() {
    return this.adminService.getPlatformOverview();
  }

  @Get('merchants/:id/details')
  @ApiOperation({
    summary:
      'Review merchant profile, members, redacted provider settings, masked API keys, and webhooks',
  })
  async getMerchantDetails(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getMerchantDeepDetails(id);
  }

  @Get('payments')
  @ApiOperation({
    summary:
      'Read-only cross-tenant payment monitor (admins cannot modify amounts or fabricate PAID status)',
  })
  async listPayments(
    @Query('status', new ParseEnumPipe(PaymentStatus, { optional: true }))
    status?: PaymentStatus,
    @Query('environment', new ParseEnumPipe(GatewayEnvironment, { optional: true }))
    environment?: GatewayEnvironment,
    @Query('search') search?: string,
  ) {
    return this.adminService.listPlatformPayments({
      status,
      environment,
      search,
    });
  }

  @Get('payments/:id')
  @ApiOperation({
    summary:
      'Inspect payment events, provider attempts, and verification audit trail (strictly read-only)',
  })
  async getPaymentDetail(@Param('id') id: string) {
    return this.adminService.getPlatformPaymentDetail(id);
  }

  @Get('providers')
  @ApiOperation({
    summary: 'Inspect redacted merchant payment provider configurations across platform',
  })
  async listProviders() {
    return this.adminService.listPlatformProviderConfigs();
  }

  @Get('api-keys')
  @ApiOperation({ summary: 'Monitor masked API keys across all merchants' })
  async listApiKeys() {
    return this.adminService.listPlatformApiKeys();
  }

  @Post('api-keys/:id/revoke')
  @HttpCode(HttpStatus.OK)
  @RequireAdminRoles(AdminRole.SUPER_ADMIN, AdminRole.COMPLIANCE)
  @ApiOperation({
    summary: 'Emergency administrative revocation of a merchant API key (audited)',
  })
  async revokeApiKey(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminRevokeApiKeyDto,
    @Req() req: Request,
  ) {
    return this.adminService.adminRevokeMerchantApiKey(
      admin,
      id,
      dto.reason,
      req.ip,
    );
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'Review immutable platform AuditLog entries' })
  async listAuditLogs(
    @Query('actorType', new ParseEnumPipe(AuditActorType, { optional: true }))
    actorType?: AuditActorType,
    @Query('search') search?: string,
  ) {
    return this.adminService.listAuditLogs({ actorType, search });
  }

  @Get('system-logs')
  @ApiOperation({
    summary: 'Inspect security alerts, callback signature rejections, and DLQ worker events',
  })
  async listSystemLogs() {
    return this.adminService.listSystemSecurityLogs();
  }

  @Get('health')
  @ApiOperation({
    summary: 'Inspect database, queue, and ABA browser monitoring health',
  })
  async getSystemHealth() {
    return this.adminService.getSystemHealthAndQueues();
  }

  @Get('system-settings')
  @ApiOperation({ summary: 'List platform-wide operational and security settings' })
  async listSystemSettings() {
    return this.adminService.listSystemSettings();
  }

  @Put('system-settings')
  @RequireAdminRoles(AdminRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Update a platform-wide setting (audited, SUPER_ADMIN only)',
  })
  async updateSystemSetting(
    @CurrentAdmin() admin: AdminPrincipal,
    @Body() dto: UpdateSystemSettingDto,
    @Req() req: Request,
  ) {
    return this.adminService.updateSystemSetting(admin, dto, req.ip);
  }
}

@Module({
  imports: [
    AuthModule,
    HealthModule,
    MonitoringModule,
    PaymentsModule,
    ProvidersModule,
    VerificationModule,
    WebhooksModule,
  ],
  controllers: [AdminGovernanceController],
  providers: [AdminService],
})
export class AdminModule {}
