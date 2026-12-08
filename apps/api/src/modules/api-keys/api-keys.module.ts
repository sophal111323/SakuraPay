import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
  Injectable,
  Optional,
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
  AuditActorType,
  GatewayEnvironment,
  LinkFormatType,
  MerchantRole,
  MerchantStatus,
} from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import type { Request } from 'express';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ApiKeyCryptoService } from '../../common/security/api-key-crypto.service';
import { EncryptionService } from '../../common/security/encryption.service';
import { AuditService } from '../audit/audit.module';
import {
  CurrentMerchant,
  MerchantApiKeyOrSessionGuard,
  RequireMerchantAccess,
  type MerchantPrincipal,
  MerchantRolesGuard,
  MerchantSessionGuard,
  RequireMerchantRoles,
} from '../auth/auth.guards';
import { AuthModule } from '../auth/auth.module';
import {
  type AbaStaticLinkConfig,
  AbaStaticLinkProvider,
} from '../providers/aba-static-link.provider';
import { MonitoringModule } from '../monitoring/monitoring.module';
import { MonitoringQueueService } from '../monitoring/monitoring-queue.service';
import { ProvidersModule } from '../providers/providers.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { WebhooksService } from '../webhooks/webhooks.service';

export const ALLOWED_API_KEY_SCOPES = [
  'payments:write',
  'payments:read',
  'webhooks:manage',
  'merchant:read',
] as const;

export class CreateApiKeyDto {
  @ApiProperty({ example: 'Checkout Production Server' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: GatewayEnvironment, example: GatewayEnvironment.TEST })
  @IsEnum(GatewayEnvironment)
  environment!: GatewayEnvironment;

  @ApiPropertyOptional({
    example: ['payments:write', 'payments:read', 'webhooks:manage'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsString({ each: true })
  @IsIn(ALLOWED_API_KEY_SCOPES, { each: true })
  scopes?: string[];

  @ApiPropertyOptional({ example: '2027-12-31T23:59:59.000Z' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional({
    example: 'https://link.payway.com.kh/ABAPAYid418966O',
    description:
      'Authorized HTTPS ABA Merchant Static Link bound 1:1 to this API key (stored encrypted at rest)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  abaStaticLink?: string;

  @ApiPropertyOptional({
    example: 'Main Phnom Penh Store',
    description: 'Store / checkout display name associated with this API key',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  displayName?: string;

  @ApiPropertyOptional({
    example: 'https://merchant.example/webhooks/sakurapay',
    description: 'Optional webhook URL bound to payments initiated by this API key',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  webhookUrl?: string;

  @ApiPropertyOptional({
    description:
      'Optional custom HMAC-SHA256 signing secret (>= 16 chars) when webhookUrl is supplied',
  })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  webhookSecret?: string;
}

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly apiKeyCrypto: ApiKeyCryptoService,
    private readonly encryption: EncryptionService,
    private readonly abaStaticProvider: AbaStaticLinkProvider,
    private readonly webhooksService: WebhooksService,
    private readonly auditService: AuditService,
    @Optional() private readonly monitoringQueue?: MonitoringQueueService,
  ) {}

  async createKey(
    principal: MerchantPrincipal,
    dto: CreateApiKeyDto,
    ipAddress?: string,
  ) {
    this.assertKeyCreationPermitted(principal.merchantStatus, dto.environment);

    let parsedExpiresAt: Date | null = null;
    if (dto.expiresAt) {
      parsedExpiresAt = new Date(dto.expiresAt);
      if (
        Number.isNaN(parsedExpiresAt.getTime()) ||
        parsedExpiresAt.getTime() <= Date.now()
      ) {
        throw new BadRequestException('expiresAt must be a valid future timestamp');
      }
    }

    const rawAbaLink = dto.abaStaticLink?.trim() ?? '';
    const rawDisplayName = dto.displayName?.trim() ?? '';
    const rawWebhookUrl = dto.webhookUrl?.trim() ?? '';
    const rawWebhookSecret = dto.webhookSecret?.trim() ?? '';

    if (rawDisplayName && !rawAbaLink) {
      throw new BadRequestException(
        'ABA static link is required when displayName is provided',
      );
    }
    if (rawAbaLink && !rawDisplayName) {
      throw new BadRequestException(
        'Display name is required when ABA static link is provided',
      );
    }
    if (rawWebhookSecret && !rawWebhookUrl) {
      throw new BadRequestException(
        'Webhook URL is required when providing a webhook secret',
      );
    }

    let abaEncryptedConfig: string | null = null;
    let abaEncryptionKeyVersion: number | null = null;
    let abaMaskedDisplayUrl: string | null = null;
    let abaLinkFormat: ReturnType<
      AbaStaticLinkProvider['validateConfiguration']
    >['linkFormat'] | null = null;

    if (rawAbaLink) {
      const configPayload: AbaStaticLinkConfig = {
        merchantLinkUrl: rawAbaLink,
        merchantDisplayLabel: rawDisplayName,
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
      abaEncryptedConfig = this.encryption.encryptText(
        JSON.stringify(configPayload),
      );
      abaEncryptionKeyVersion = this.encryption.getCurrentKeyVersion();
      abaMaskedDisplayUrl = validation.maskedDisplayUrl ?? null;
      abaLinkFormat = validation.linkFormat ?? null;
    }

    const preparedWebhook = rawWebhookUrl
      ? await this.webhooksService.prepareKeyScopedEndpoint({
          merchantId: principal.merchantId,
          environment: dto.environment,
          url: rawWebhookUrl,
          customSecret: rawWebhookSecret || undefined,
        })
      : null;

    const material = this.apiKeyCrypto.generateKeyMaterial(dto.environment);
    const scopes =
      dto.scopes && dto.scopes.length > 0
        ? dto.scopes
        : [...ALLOWED_API_KEY_SCOPES];

    const { created, createdWebhook } = await this.prisma.$transaction(
      async (tx) => {
        let endpointRecord: {
          id: string;
          url: string;
          isActive: boolean;
        } | null = null;

        if (preparedWebhook) {
          endpointRecord = await tx.webhookEndpoint.create({
            data: {
              merchantId: principal.merchantId,
              environment: dto.environment,
              url: preparedWebhook.validatedUrl,
              encryptedSecret: preparedWebhook.encryptedSecret,
              secretVersion: 1,
              subscribedEvents: preparedWebhook.subscribedEvents,
              isActive: true,
              isKeyScoped: true,
            },
            select: {
              id: true,
              url: true,
              isActive: true,
            },
          });

          await this.auditService.record(
            {
              merchantId: principal.merchantId,
              actorUserId: principal.userId,
              actorType: AuditActorType.MERCHANT_USER,
              action: 'webhook.endpoint.created',
              entityType: 'WebhookEndpoint',
              entityId: endpointRecord.id,
              ipAddress,
              metadata: {
                environment: dto.environment,
                url: endpointRecord.url,
                isKeyScoped: true,
              },
            },
            tx,
          );
        }

        const record = await tx.apiKey.create({
          data: {
            merchantId: principal.merchantId,
            name: dto.name.trim(),
            environment: dto.environment,
            keyPrefix: material.keyPrefix,
            keyHash: material.keyHash,
            scopes,
            expiresAt: parsedExpiresAt,
            abaEncryptedConfig,
            abaEncryptionKeyVersion,
            abaMaskedDisplayUrl,
            abaDisplayName: rawAbaLink ? rawDisplayName : null,
            abaLinkFormat,
            webhookEndpointId: endpointRecord?.id ?? null,
          },
        });

        await this.auditService.record(
          {
            merchantId: principal.merchantId,
            actorUserId: principal.userId,
            actorType: AuditActorType.MERCHANT_USER,
            action: 'api_key.created',
            entityType: 'ApiKey',
            entityId: record.id,
            ipAddress,
            metadata: {
              environment: record.environment,
              keyPrefix: record.keyPrefix,
              hasAbaLink: Boolean(abaEncryptedConfig),
              abaMaskedDisplayUrl,
              abaDisplayName: record.abaDisplayName,
              webhookEndpointId: endpointRecord?.id ?? null,
            },
          },
          tx,
        );

        return { created: record, createdWebhook: endpointRecord };
      },
    );

    if (
      rawAbaLink &&
      abaLinkFormat === LinkFormatType.PAYWAY_STATIC_LINK &&
      this.monitoringQueue
    ) {
      void this.monitoringQueue
        .enqueuePrewarmAbaLink(rawAbaLink)
        .catch(() => undefined);
    }

    // Full plainTextKey and optional webhook signingSecret are returned ONLY ONCE here
    return {
      id: created.id,
      name: created.name,
      environment: created.environment,
      keyPrefix: created.keyPrefix,
      maskedKey: this.apiKeyCrypto.formatMaskedKey(created.keyPrefix),
      plainTextKey: material.plainTextKey,
      scopes: created.scopes,
      expiresAt: created.expiresAt,
      abaDisplayName: created.abaDisplayName,
      abaMaskedDisplayUrl: created.abaMaskedDisplayUrl,
      abaLinkFormat: created.abaLinkFormat,
      webhookEndpoint:
        createdWebhook && preparedWebhook
          ? {
              id: createdWebhook.id,
              url: createdWebhook.url,
              signingSecret: preparedWebhook.rawSecret,
            }
          : null,
      createdAt: created.createdAt,
    };
  }

  async listKeys(merchantId: string) {
    const records = await this.prisma.apiKey.findMany({
      where: { merchantId },
      select: {
        id: true,
        name: true,
        environment: true,
        keyPrefix: true,
        scopes: true,
        abaDisplayName: true,
        abaMaskedDisplayUrl: true,
        abaLinkFormat: true,
        webhookEndpoint: {
          select: {
            id: true,
            url: true,
            isActive: true,
            deletedAt: true,
          },
        },
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return records.map((r) => ({
      id: r.id,
      name: r.name,
      environment: r.environment,
      keyPrefix: r.keyPrefix,
      scopes: r.scopes,
      abaDisplayName: r.abaDisplayName,
      abaMaskedDisplayUrl: r.abaMaskedDisplayUrl,
      abaLinkFormat: r.abaLinkFormat,
      webhookEndpoint:
        r.webhookEndpoint && r.webhookEndpoint.deletedAt === null
          ? {
              id: r.webhookEndpoint.id,
              url: r.webhookEndpoint.url,
              isActive: r.webhookEndpoint.isActive,
            }
          : null,
      lastUsedAt: r.lastUsedAt,
      expiresAt: r.expiresAt,
      revokedAt: r.revokedAt,
      createdAt: r.createdAt,
      maskedKey: this.apiKeyCrypto.formatMaskedKey(r.keyPrefix),
      status:
        r.revokedAt !== null
          ? 'REVOKED'
          : r.expiresAt && r.expiresAt.getTime() <= Date.now()
            ? 'EXPIRED'
            : 'ACTIVE',
    }));
  }

  async revokeKey(
    principal: MerchantPrincipal,
    keyId: string,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.apiKey.findFirst({
      where: { id: keyId, merchantId: principal.merchantId },
    });
    if (!existing) {
      // Return generic 404 to prevent cross-tenant key ID enumeration
      throw new NotFoundException('API key not found');
    }

    if (existing.revokedAt !== null) {
      return {
        id: existing.id,
        revokedAt: existing.revokedAt,
      };
    }

    return this.prisma.$transaction(async (tx) => {
      const revoked = await tx.apiKey.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
        select: { id: true, keyPrefix: true, revokedAt: true },
      });

      await this.auditService.record(
        {
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType: AuditActorType.MERCHANT_USER,
          action: 'api_key.revoked',
          entityType: 'ApiKey',
          entityId: revoked.id,
          ipAddress,
          metadata: { keyPrefix: revoked.keyPrefix },
        },
        tx,
      );

      return revoked;
    });
  }

  async rotateKey(
    principal: MerchantPrincipal,
    keyId: string,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.apiKey.findFirst({
      where: { id: keyId, merchantId: principal.merchantId },
    });
    if (!existing) {
      throw new NotFoundException('API key not found');
    }
    if (existing.revokedAt !== null) {
      throw new ForbiddenException('Cannot rotate an already-revoked API key');
    }
    if (
      existing.expiresAt !== null &&
      existing.expiresAt.getTime() <= Date.now()
    ) {
      throw new ForbiddenException('Cannot rotate an expired API key');
    }

    this.assertKeyCreationPermitted(
      principal.merchantStatus,
      existing.environment,
    );

    const material = this.apiKeyCrypto.generateKeyMaterial(existing.environment);

    const replacement = await this.prisma.$transaction(async (tx) => {
      await tx.apiKey.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      });

      const nextRecord = await tx.apiKey.create({
        data: {
          merchantId: principal.merchantId,
          name: existing.name,
          environment: existing.environment,
          keyPrefix: material.keyPrefix,
          keyHash: material.keyHash,
          scopes: existing.scopes ?? [],
          expiresAt: existing.expiresAt,
          abaEncryptedConfig: existing.abaEncryptedConfig,
          abaEncryptionKeyVersion: existing.abaEncryptionKeyVersion,
          abaMaskedDisplayUrl: existing.abaMaskedDisplayUrl,
          abaDisplayName: existing.abaDisplayName,
          abaLinkFormat: existing.abaLinkFormat,
          webhookEndpointId: existing.webhookEndpointId,
        },
      });

      await this.auditService.record(
        {
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType: AuditActorType.MERCHANT_USER,
          action: 'api_key.rotated',
          entityType: 'ApiKey',
          entityId: nextRecord.id,
          ipAddress,
          metadata: {
            revokedKeyId: existing.id,
            revokedPrefix: existing.keyPrefix,
            newPrefix: nextRecord.keyPrefix,
          },
        },
        tx,
      );

      return nextRecord;
    });

    return {
      revokedKeyId: existing.id,
      id: replacement.id,
      name: replacement.name,
      environment: replacement.environment,
      keyPrefix: replacement.keyPrefix,
      maskedKey: this.apiKeyCrypto.formatMaskedKey(replacement.keyPrefix),
      plainTextKey: material.plainTextKey,
      scopes: replacement.scopes,
      expiresAt: replacement.expiresAt,
      abaDisplayName: replacement.abaDisplayName,
      abaMaskedDisplayUrl: replacement.abaMaskedDisplayUrl,
      abaLinkFormat: replacement.abaLinkFormat,
      createdAt: replacement.createdAt,
    };
  }

  private assertKeyCreationPermitted(
    merchantStatus: MerchantStatus,
    environment: GatewayEnvironment,
  ): void {
    if (
      merchantStatus === MerchantStatus.SUSPENDED ||
      merchantStatus === MerchantStatus.REJECTED
    ) {
      throw new ForbiddenException(
        `Merchant account is ${merchantStatus} and cannot generate API keys`,
      );
    }

    if (
      environment === GatewayEnvironment.LIVE &&
      merchantStatus !== MerchantStatus.ACTIVE
    ) {
      throw new ForbiddenException(
        'LIVE API keys can only be generated once the merchant account is ACTIVE',
      );
    }
  }
}

@ApiTags('API Keys')
@Controller('api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  @Post()
  @UseGuards(MerchantSessionGuard, MerchantRolesGuard)
  @RequireMerchantRoles(
    MerchantRole.OWNER,
    MerchantRole.ADMIN,
    MerchantRole.DEVELOPER,
  )
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary:
      'Generate a LIVE or TEST API key (returns full plaintext key only once)',
  })
  async create(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Body() dto: CreateApiKeyDto,
    @Req() req: Request,
  ) {
    return this.apiKeysService.createKey(principal, dto, req.ip);
  }

  @Get()
  @UseGuards(MerchantApiKeyOrSessionGuard)
  @RequireMerchantAccess('merchant:read')
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({ summary: 'List masked API keys and last-used timestamps' })
  async list(@CurrentMerchant() principal: MerchantPrincipal) {
    return this.apiKeysService.listKeys(principal.merchantId);
  }

  @Post(':id/rotate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(MerchantSessionGuard, MerchantRolesGuard)
  @RequireMerchantRoles(
    MerchantRole.OWNER,
    MerchantRole.ADMIN,
    MerchantRole.DEVELOPER,
  )
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary:
      'Atomically revoke existing API key and issue a new key (returns plaintext once)',
  })
  async rotate(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.apiKeysService.rotateKey(principal, id, req.ip);
  }

  @Delete(':id')
  @UseGuards(MerchantSessionGuard, MerchantRolesGuard)
  @RequireMerchantRoles(
    MerchantRole.OWNER,
    MerchantRole.ADMIN,
    MerchantRole.DEVELOPER,
  )
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Revoke an API key immediately' })
  async revoke(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.apiKeysService.revokeKey(principal, id, req.ip);
  }
}

@Module({
  imports: [AuthModule, ProvidersModule, WebhooksModule, MonitoringModule],
  controllers: [ApiKeysController],
  providers: [ApiKeysService],
  exports: [ApiKeysService],
})
export class ApiKeysModule {}
