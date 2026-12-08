import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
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
  AuditActorType,
  GatewayEnvironment,
  MerchantRole,
  MerchantStatus,
  PaymentProviderType,
  Prisma,
  ProviderConnectionStatus,
} from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { PrismaService } from '../../common/prisma/prisma.module';
import { EncryptionService } from '../../common/security/encryption.service';
import { AuditService } from '../audit/audit.module';
import {
  CurrentMerchant,
  type MerchantPrincipal,
  MerchantRolesGuard,
  MerchantSessionGuard,
  RequireMerchantRoles,
} from '../auth/auth.guards';
import { AuthModule } from '../auth/auth.module';
import { AbaStaticCheckoutService } from './aba-static-checkout.service';
import { AbaOfficialApiProvider, type AbaOfficialApiConfig } from './aba-official-api.provider';
import {
  type AbaStaticLinkConfig,
  AbaStaticLinkProvider,
} from './aba-static-link.provider';
import {
  MockPaymentProvider,
  type MockProviderConfig,
} from './mock-payment.provider';
import type { PaymentProvider } from './payment-provider.interface';

export class UpsertAbaStaticLinkDto {
  @ApiProperty({ enum: GatewayEnvironment, example: GatewayEnvironment.LIVE })
  @IsEnum(GatewayEnvironment)
  environment!: GatewayEnvironment;

  @ApiProperty({
    example: 'https://link.payway.com.kh/ABAPAYid418966O',
    description:
      'Authorized HTTPS ABA Merchant Payment Link (stored encrypted at rest; masked in responses)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  merchantLinkUrl!: string;

  @ApiPropertyOptional({ example: 'Main Phnom Penh Store Counter' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  merchantDisplayLabel?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

export class TestAbaStaticLinkDto {
  @ApiProperty({ enum: GatewayEnvironment, example: GatewayEnvironment.TEST })
  @IsEnum(GatewayEnvironment)
  environment!: GatewayEnvironment;

  @ApiPropertyOptional({
    example: 'https://link.payway.com.kh/ABAPAYid418966O',
    description:
      'Optional candidate URL to validate without saving; omit to test stored encrypted configuration.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  candidateMerchantLinkUrl?: string;
}

export class ToggleProviderSettingDto {
  @ApiProperty()
  @IsBoolean()
  isEnabled!: boolean;
}

export class UpsertMockProviderDto {
  @ApiProperty({
    example: 'mock_whsec_sandbox_signing_secret_2026',
    description: 'HMAC-SHA256 signing secret for local/test callbacks (>= 16 chars)',
  })
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  signingSecret!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  simulateCreateFailure?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

export class UpsertPayWayDto {
  @IsEnum(GatewayEnvironment)
  environment!: GatewayEnvironment;

  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  paywayMerchantId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  paywayApiKey!: string;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

const PAYWAY_SETTING_SELECT = {
  id: true,
  provider: true,
  environment: true,
  verificationCapability: true,
  connectionStatus: true,
  isEnabled: true,
  updatedAt: true,
} as const;

@Injectable()
export class ProvidersService {
  private readonly registry: ReadonlyMap<
    PaymentProviderType,
    PaymentProvider<unknown>
  >;

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
    private readonly abaStaticProvider: AbaStaticLinkProvider,
    private readonly mockProvider: MockPaymentProvider,
    private readonly abaOfficialProvider: AbaOfficialApiProvider,
  ) {
    this.registry = new Map<PaymentProviderType, PaymentProvider<unknown>>([
      [
        PaymentProviderType.ABA_STATIC_LINK,
        this.abaStaticProvider as PaymentProvider<unknown>,
      ],
      [PaymentProviderType.MOCK, this.mockProvider as PaymentProvider<unknown>],
      [
        PaymentProviderType.ABA_OFFICIAL_API,
        this.abaOfficialProvider as PaymentProvider<unknown>,
      ],
    ]);
  }

  getProviderAdapter(type: PaymentProviderType): PaymentProvider<unknown> {
    const adapter = this.registry.get(type);
    if (!adapter) {
      throw new BadRequestException(`Unsupported payment provider: ${type}`);
    }
    return adapter;
  }

  async getPayWaySettings(merchantId: string) {
    return this.prisma.merchantPaymentSetting.findMany({
      where: { merchantId, provider: PaymentProviderType.ABA_OFFICIAL_API },
      select: PAYWAY_SETTING_SELECT,
      orderBy: { environment: 'asc' },
    });
  }

  async upsertPayWay(principal: MerchantPrincipal, dto: UpsertPayWayDto, ipAddress?: string) {
    const isEnabled = dto.isEnabled ?? true;
    if (isEnabled && dto.environment === GatewayEnvironment.LIVE &&
        principal.merchantStatus !== MerchantStatus.ACTIVE) {
      throw new ForbiddenException('LIVE PayWay requires an ACTIVE merchant account');
    }
    const config: AbaOfficialApiConfig = {
      paywayMerchantId: dto.paywayMerchantId.trim(),
      paywayApiKey: dto.paywayApiKey.trim(),
    };
    const validation = this.abaOfficialProvider.validateConfiguration(config);
    if (!validation.valid) throw new BadRequestException(validation.errors[0]);

    const scope = {
      merchantId: principal.merchantId,
      environment: dto.environment,
      provider: PaymentProviderType.ABA_OFFICIAL_API,
    };
    const data = {
      encryptedConfig: this.encryption.encryptText(JSON.stringify(config)),
      encryptionKeyVersion: this.encryption.getCurrentKeyVersion(),
      verificationCapability: validation.capabilities.verificationCapability,
      connectionStatus: isEnabled ? validation.connectionStatus : ProviderConnectionStatus.DISABLED,
      isEnabled,
    };

    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.merchantPaymentSetting.findUnique({
          where: { merchantId_environment_provider: scope },
        });
        if (existing) {
          const previous = JSON.parse(this.encryption.decryptText(existing.encryptedConfig)) as Partial<AbaOfficialApiConfig>;
          if (previous.paywayMerchantId && previous.paywayMerchantId !== config.paywayMerchantId) {
            throw new ConflictException('The PayWay merchant ID is fixed for this environment so existing payments remain verifiable.');
          }
        }
        const setting = existing
          ? await tx.merchantPaymentSetting.update({
              where: { id: existing.id, encryptedConfig: existing.encryptedConfig },
              data,
              select: PAYWAY_SETTING_SELECT,
            })
          : await tx.merchantPaymentSetting.create({
              data: { ...scope, ...data },
              select: PAYWAY_SETTING_SELECT,
            });
        await this.audit.record({
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType: AuditActorType.MERCHANT_USER,
          action: 'merchant.payway.configured',
          entityType: 'MerchantPaymentSetting',
          entityId: setting.id,
          ipAddress,
          metadata: { environment: dto.environment, isEnabled },
        }, tx);
        return setting;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025'].includes(error.code)) {
        throw new ConflictException('PayWay settings changed concurrently. Retry the update.');
      }
      throw error;
    }
  }

  async upsertAbaStaticLink(
    principal: MerchantPrincipal,
    dto: UpsertAbaStaticLinkDto,
    ipAddress?: string,
  ) {
    const wantEnabled = dto.isEnabled ?? true;
    if (
      dto.environment === GatewayEnvironment.LIVE &&
      wantEnabled &&
      principal.merchantStatus !== MerchantStatus.ACTIVE
    ) {
      throw new ForbiddenException(
        'LIVE ABA Merchant Links can only be enabled once the merchant account is ACTIVE',
      );
    }

    const configPayload: AbaStaticLinkConfig = {
      merchantLinkUrl: dto.merchantLinkUrl.trim(),
      ...(dto.merchantDisplayLabel
        ? { merchantDisplayLabel: dto.merchantDisplayLabel.trim() }
        : {}),
    };

    const validation = this.abaStaticProvider.validateConfiguration(
      configPayload,
      dto.environment,
    );

    if (!validation.valid) {
      throw new BadRequestException({
        success: false,
        error: {
          code: 'UNSUPPORTED_ABA_LINK_FORMAT',
          message:
            validation.errors[0] ?? 'Unsupported ABA Merchant Link format',
          details: {
            errors: validation.errors,
            supportedFormats: [
              'https://link.payway.com.kh/ABAPAY<merchantToken>',
              'https://pay.ababank.com/<merchant>/<linkId>',
            ],
          },
        },
      });
    }

    const encryptedConfig = this.encryption.encryptText(
      JSON.stringify(configPayload),
    );
    const keyVersion = this.encryption.getCurrentKeyVersion();
    const effectiveStatus = wantEnabled
      ? validation.connectionStatus
      : ProviderConnectionStatus.DISABLED;

    const saved = await this.prisma.$transaction(async (tx) => {
      const record = await tx.merchantPaymentSetting.upsert({
        where: {
          merchantId_environment_provider: {
            merchantId: principal.merchantId,
            environment: dto.environment,
            provider: PaymentProviderType.ABA_STATIC_LINK,
          },
        },
        create: {
          merchantId: principal.merchantId,
          environment: dto.environment,
          provider: PaymentProviderType.ABA_STATIC_LINK,
          encryptedConfig,
          encryptionKeyVersion: keyVersion,
          maskedDisplayUrl: validation.maskedDisplayUrl ?? null,
          linkFormat: validation.linkFormat ?? null,
          verificationCapability:
            validation.capabilities.verificationCapability,
          connectionStatus: effectiveStatus,
          webhookIngressToken: randomBytes(24).toString('hex'),
          isEnabled: wantEnabled,
          lastTestedAt: new Date(),
        },
        update: {
          encryptedConfig,
          encryptionKeyVersion: keyVersion,
          maskedDisplayUrl: validation.maskedDisplayUrl ?? null,
          linkFormat: validation.linkFormat ?? null,
          verificationCapability:
            validation.capabilities.verificationCapability,
          connectionStatus: effectiveStatus,
          isEnabled: wantEnabled,
          lastTestedAt: new Date(),
        },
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
      });

      await this.audit.record(
        {
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType: AuditActorType.MERCHANT_USER,
          action: 'merchant.aba_link.configured',
          entityType: 'MerchantPaymentSetting',
          entityId: record.id,
          ipAddress,
          metadata: {
            environment: record.environment,
            linkFormat: record.linkFormat,
            maskedDisplayUrl: record.maskedDisplayUrl,
            verificationCapability: record.verificationCapability,
            isEnabled: record.isEnabled,
          },
        },
        tx,
      );

      return record;
    });

    return {
      setting: saved,
      capabilities: validation.capabilities,
      warnings: validation.warnings,
    };
  }

  async getAbaSettings(
    merchantId: string,
    environment?: GatewayEnvironment,
  ) {
    const records = await this.prisma.merchantPaymentSetting.findMany({
      where: {
        merchantId,
        provider: PaymentProviderType.ABA_STATIC_LINK,
        ...(environment ? { environment } : {}),
      },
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
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { environment: 'asc' },
    });

    const baselineCapabilities = this.abaStaticProvider.validateConfiguration(
      { merchantLinkUrl: 'https://link.payway.com.kh/ABAPAYplaceholder1' },
      GatewayEnvironment.TEST,
    ).capabilities;

    return {
      settings: records,
      supportedFormats: [
        {
          format: 'PAYWAY_STATIC_LINK',
          pattern: 'https://link.payway.com.kh/ABAPAY<merchantToken>',
          description:
            'Authorized static store link generated via ABA Merchant App or PayWay Portal.',
        },
        {
          format: 'ABA_DYNAMIC_LINK',
          pattern: 'https://pay.ababank.com/<merchant>/<linkId>',
          description:
            'Authorized ABA hosted payment link (verify reusability in your ABA portal).',
        },
      ],
      capabilities: baselineCapabilities,
    };
  }

  async testAbaConfiguration(
    principal: MerchantPrincipal,
    dto: TestAbaStaticLinkDto,
    ipAddress?: string,
  ) {
    if (dto.candidateMerchantLinkUrl !== undefined) {
      const candidateResult = this.abaStaticProvider.validateConfiguration(
        { merchantLinkUrl: dto.candidateMerchantLinkUrl },
        dto.environment,
      );

      const statusProbe = await this.abaStaticProvider.getPaymentStatus(
        {
          publicPaymentId: 'PAY-POC-PROBE',
          environment: dto.environment,
        },
        { merchantLinkUrl: dto.candidateMerchantLinkUrl },
      );

      return {
        mode: 'CANDIDATE_DRY_RUN',
        valid: candidateResult.valid,
        linkFormat: candidateResult.linkFormat ?? null,
        maskedDisplayUrl: candidateResult.maskedDisplayUrl ?? null,
        connectionStatus: candidateResult.connectionStatus,
        capabilities: candidateResult.capabilities,
        statusProbe,
        errors: candidateResult.errors,
        warnings: candidateResult.warnings,
      };
    }

    const stored = await this.prisma.merchantPaymentSetting.findUnique({
      where: {
        merchantId_environment_provider: {
          merchantId: principal.merchantId,
          environment: dto.environment,
          provider: PaymentProviderType.ABA_STATIC_LINK,
        },
      },
    });

    if (!stored) {
      throw new NotFoundException(
        `No saved ABA Static Link configuration found for ${dto.environment} environment`,
      );
    }

    const decryptedJson = this.encryption.decryptText(stored.encryptedConfig);
    const decryptedConfig = JSON.parse(decryptedJson) as AbaStaticLinkConfig;
    const validation = this.abaStaticProvider.validateConfiguration(
      decryptedConfig,
      dto.environment,
    );
    const statusProbe = await this.abaStaticProvider.getPaymentStatus(
      {
        publicPaymentId: 'PAY-POC-PROBE',
        environment: dto.environment,
      },
      decryptedConfig,
    );

    const nextStatus = !stored.isEnabled
      ? ProviderConnectionStatus.DISABLED
      : validation.connectionStatus;

    await this.prisma.$transaction(async (tx) => {
      await tx.merchantPaymentSetting.update({
        where: { id: stored.id },
        data: {
          connectionStatus: nextStatus,
          lastTestedAt: new Date(),
        },
      });

      await this.audit.record(
        {
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType: AuditActorType.MERCHANT_USER,
          action: 'merchant.aba_link.tested',
          entityType: 'MerchantPaymentSetting',
          entityId: stored.id,
          ipAddress,
          metadata: {
            environment: dto.environment,
            valid: validation.valid,
            connectionStatus: nextStatus,
          },
        },
        tx,
      );
    });

    return {
      mode: 'STORED_ENCRYPTED_CONFIG',
      settingId: stored.id,
      valid: validation.valid,
      encryptionVerified: true,
      linkFormat: validation.linkFormat ?? null,
      maskedDisplayUrl: validation.maskedDisplayUrl ?? null,
      connectionStatus: nextStatus,
      capabilities: validation.capabilities,
      statusProbe,
      errors: validation.errors,
      warnings: validation.warnings,
    };
  }

  async toggleSetting(
    principal: MerchantPrincipal,
    settingId: string,
    dto: ToggleProviderSettingDto,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.merchantPaymentSetting.findFirst({
      where: { id: settingId, merchantId: principal.merchantId },
    });
    if (!existing) {
      throw new NotFoundException('Payment provider setting not found');
    }

    if (
      dto.isEnabled &&
      existing.environment === GatewayEnvironment.LIVE &&
      principal.merchantStatus !== MerchantStatus.ACTIVE
    ) {
      throw new ForbiddenException(
        'LIVE payment provider settings require an ACTIVE merchant account',
      );
    }

    const nextConnectionStatus = !dto.isEnabled
      ? ProviderConnectionStatus.DISABLED
      : existing.provider === PaymentProviderType.MOCK
        ? ProviderConnectionStatus.ACTIVE_VERIFIED
        : existing.provider === PaymentProviderType.ABA_OFFICIAL_API
          ? ProviderConnectionStatus.UNTESTED
          : ProviderConnectionStatus.VALID_UNVERIFIABLE;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.merchantPaymentSetting.update({
        where: { id: existing.id },
        data: {
          isEnabled: dto.isEnabled,
          connectionStatus: nextConnectionStatus,
        },
        select: {
          id: true,
          environment: true,
          provider: true,
          maskedDisplayUrl: true,
          connectionStatus: true,
          isEnabled: true,
          updatedAt: true,
        },
      });

      await this.audit.record(
        {
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType: AuditActorType.MERCHANT_USER,
          action: dto.isEnabled
            ? 'merchant.payment_setting.enabled'
            : 'merchant.payment_setting.disabled',
          entityType: 'MerchantPaymentSetting',
          entityId: updated.id,
          ipAddress,
          metadata: {
            provider: updated.provider,
            environment: updated.environment,
          },
        },
        tx,
      );

      return updated;
    });
  }

  async upsertMockProvider(
    principal: MerchantPrincipal,
    dto: UpsertMockProviderDto,
    ipAddress?: string,
  ) {
    const configPayload: MockProviderConfig = {
      signingSecret: dto.signingSecret.trim(),
      simulateCreateFailure: dto.simulateCreateFailure ?? false,
    };

    const validation = this.mockProvider.validateConfiguration(
      configPayload,
      GatewayEnvironment.TEST,
    );
    if (!validation.valid) {
      throw new BadRequestException(validation.errors[0]);
    }

    const encryptedConfig = this.encryption.encryptText(
      JSON.stringify(configPayload),
    );
    const isEnabled = dto.isEnabled ?? true;

    const record = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.merchantPaymentSetting.upsert({
        where: {
          merchantId_environment_provider: {
            merchantId: principal.merchantId,
            environment: GatewayEnvironment.TEST,
            provider: PaymentProviderType.MOCK,
          },
        },
        create: {
          merchantId: principal.merchantId,
          environment: GatewayEnvironment.TEST,
          provider: PaymentProviderType.MOCK,
          encryptedConfig,
          encryptionKeyVersion: this.encryption.getCurrentKeyVersion(),
          maskedDisplayUrl: validation.maskedDisplayUrl ?? null,
          linkFormat: validation.linkFormat ?? null,
          verificationCapability:
            validation.capabilities.verificationCapability,
          connectionStatus: isEnabled
            ? ProviderConnectionStatus.ACTIVE_VERIFIED
            : ProviderConnectionStatus.DISABLED,
          webhookIngressToken: randomBytes(24).toString('hex'),
          isEnabled,
          lastTestedAt: new Date(),
        },
        update: {
          encryptedConfig,
          encryptionKeyVersion: this.encryption.getCurrentKeyVersion(),
          connectionStatus: isEnabled
            ? ProviderConnectionStatus.ACTIVE_VERIFIED
            : ProviderConnectionStatus.DISABLED,
          isEnabled,
          lastTestedAt: new Date(),
        },
        select: {
          id: true,
          environment: true,
          provider: true,
          maskedDisplayUrl: true,
          verificationCapability: true,
          connectionStatus: true,
          isEnabled: true,
          updatedAt: true,
        },
      });

      await this.audit.record(
        {
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType: AuditActorType.MERCHANT_USER,
          action: 'merchant.mock_provider.configured',
          entityType: 'MerchantPaymentSetting',
          entityId: saved.id,
          ipAddress,
        },
        tx,
      );

      return saved;
    });

    return {
      setting: record,
      capabilities: validation.capabilities,
    };
  }

  async resolveMerchantProviderConfig<TConfig>(
    merchantId: string,
    environment: GatewayEnvironment,
    preferredProvider?: PaymentProviderType,
    includeDisabled = false,
    apiKeyId?: string,
  ): Promise<{
    settingId: string;
    providerType: PaymentProviderType;
    adapter: PaymentProvider<TConfig>;
    decryptedConfig: TConfig;
  }> {
    if (
      apiKeyId &&
      (!preferredProvider ||
        preferredProvider === PaymentProviderType.ABA_STATIC_LINK)
    ) {
      const keyConfig = await this.prisma.apiKey.findFirst({
        where: {
          id: apiKeyId,
          merchantId,
          environment,
          revokedAt: null,
        },
        select: {
          id: true,
          abaEncryptedConfig: true,
        },
      });
      if (keyConfig?.abaEncryptedConfig) {
        const decryptedConfig = JSON.parse(
          this.encryption.decryptText(keyConfig.abaEncryptedConfig),
        ) as TConfig;
        return {
          settingId: keyConfig.id,
          providerType: PaymentProviderType.ABA_STATIC_LINK,
          adapter: this.abaStaticProvider as PaymentProvider<TConfig>,
          decryptedConfig,
        };
      }
    }

    const settings = await this.prisma.merchantPaymentSetting.findMany({
      where: {
        merchantId,
        environment,
        ...(includeDisabled ? {} : { isEnabled: true }),
        ...(environment === GatewayEnvironment.LIVE ? { NOT: { provider: PaymentProviderType.MOCK } } : {}),
        ...(preferredProvider ? { provider: preferredProvider } : {}),
      },
      orderBy: { updatedAt: 'desc' },
    });
    const setting = settings.find((entry) => entry.provider === PaymentProviderType.ABA_OFFICIAL_API) ?? settings[0];

    if (!setting) {
      throw new BadRequestException(
        `No enabled payment provider configured for ${environment} environment`,
      );
    }

    const decryptedConfig = JSON.parse(
      this.encryption.decryptText(setting.encryptedConfig),
    ) as TConfig;

    const adapter = this.getProviderAdapter(
      setting.provider,
    ) as PaymentProvider<TConfig>;

    return {
      settingId: setting.id,
      providerType: setting.provider,
      adapter,
      decryptedConfig,
    };
  }
}

@ApiTags('Merchant Payment Providers & ABA Link')
@Controller('merchant')
@UseGuards(MerchantSessionGuard, MerchantRolesGuard)
@ApiBearerAuth('bearer')
export class MerchantProvidersController {
  constructor(private readonly providersService: ProvidersService) {}

  @Get('payway-settings')
  async getPayWaySettings(@CurrentMerchant() principal: MerchantPrincipal) {
    return this.providersService.getPayWaySettings(principal.merchantId);
  }

  @Put('payway-settings')
  @RequireMerchantRoles(MerchantRole.OWNER, MerchantRole.ADMIN)
  async upsertPayWay(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Body() dto: UpsertPayWayDto,
    @Req() req: Request,
  ) {
    return this.providersService.upsertPayWay(principal, dto, req.ip);
  }

  @Get('aba-settings')
  @ApiOperation({
    summary:
      'Get redacted ABA Merchant Link configuration, supported formats, and capability limitations',
  })
  async getAbaSettings(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Query('environment') environment?: GatewayEnvironment,
  ) {
    return this.providersService.getAbaSettings(
      principal.merchantId,
      environment,
    );
  }

  @Put('aba-settings')
  @RequireMerchantRoles(MerchantRole.OWNER, MerchantRole.ADMIN)
  @ApiOperation({
    summary:
      'Validate and store encrypted ABA Merchant Link configuration (never returns raw link)',
  })
  async upsertAbaSettings(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Body() dto: UpsertAbaStaticLinkDto,
    @Req() req: Request,
  ) {
    return this.providersService.upsertAbaStaticLink(principal, dto, req.ip);
  }

  @Post('aba-settings/test')
  @HttpCode(HttpStatus.OK)
  @RequireMerchantRoles(
    MerchantRole.OWNER,
    MerchantRole.ADMIN,
    MerchantRole.DEVELOPER,
  )
  @ApiOperation({
    summary:
      'Test candidate or stored encrypted ABA Link format, decryption integrity, and capability matrix',
  })
  async testAbaSettings(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Body() dto: TestAbaStaticLinkDto,
    @Req() req: Request,
  ) {
    return this.providersService.testAbaConfiguration(principal, dto, req.ip);
  }

  @Patch('aba-settings/:id/toggle')
  @RequireMerchantRoles(MerchantRole.OWNER, MerchantRole.ADMIN)
  @ApiOperation({
    summary: 'Enable or disable a merchant payment provider setting',
  })
  async toggleSetting(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ToggleProviderSettingDto,
    @Req() req: Request,
  ) {
    return this.providersService.toggleSetting(principal, id, dto, req.ip);
  }

  @Put('mock-provider')
  @RequireMerchantRoles(
    MerchantRole.OWNER,
    MerchantRole.ADMIN,
    MerchantRole.DEVELOPER,
  )
  @ApiOperation({
    summary:
      'Configure MockPaymentProvider in TEST mode for local development and automated testing',
  })
  async upsertMockProvider(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Body() dto: UpsertMockProviderDto,
    @Req() req: Request,
  ) {
    return this.providersService.upsertMockProvider(principal, dto, req.ip);
  }
}

@Module({
  imports: [AuthModule],
  controllers: [MerchantProvidersController],
  providers: [
    AbaStaticCheckoutService,
    AbaStaticLinkProvider,
    MockPaymentProvider,
    AbaOfficialApiProvider,
    ProvidersService,
  ],
  exports: [
    AbaStaticLinkProvider,
    MockPaymentProvider,
    AbaOfficialApiProvider,
    ProvidersService,
  ],
})
export class ProvidersModule {}
