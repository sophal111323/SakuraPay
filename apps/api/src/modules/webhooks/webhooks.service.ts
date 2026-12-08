import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuditActorType,
  GatewayEnvironment,
  WebhookDeliveryStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { PrismaService } from '../../common/prisma/prisma.module';
import { EncryptionService } from '../../common/security/encryption.service';
import { assertSafeWebhookUrl, resolveSafeWebhookTarget } from '../../common/security/ssrf-guard';
import type { AppEnv } from '../../config/env.schema';
import { AuditService } from '../audit/audit.module';
import type { MerchantPrincipal } from '../auth/auth.guards';
import {
  buildWebhookSignatureHeader,
  generateWebhookSigningSecret,
  SUPPORTED_WEBHOOK_EVENTS,
} from './webhook-signer.util';
import type {
  CreateWebhookEndpointDto,
  ListWebhookDeliveriesQueryDto,
} from './webhooks.dto';

const HTTP_TIMEOUT_MS = 10_000;
const MAX_EXCERPT_CHARS = 1000;
const MAX_ACTIVE_ENDPOINTS_PER_ENV = 10;
const SECRET_ROTATION_GRACE_MS = 24 * 60 * 60 * 1000;

export interface HttpDispatchResult {
  readonly ok: boolean;
  readonly httpStatus: number | null;
  readonly responseExcerpt: string;
  readonly durationMs: number;
}

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);
  private readonly nodeEnv: AppEnv['NODE_ENV'];

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly config: ConfigService<AppEnv, true>,
    private readonly auditService: AuditService,
  ) {
    this.nodeEnv = this.config.get('NODE_ENV', { infer: true });
  }

  async validateEndpointUrl(rawUrl: string): Promise<string> {
    // Validate SSRF & protocol rules (skip live DNS resolution only on synthetic .example domains in non-prod)
    let skipDns = false;
    try {
      const candidateHost = new URL(rawUrl.trim()).hostname.toLowerCase();
      skipDns =
        this.nodeEnv !== 'production' && candidateHost.endsWith('.example');
    } catch {
      skipDns = false;
    }

    const validatedUrl = await assertSafeWebhookUrl(rawUrl, {
      requireHttps: this.nodeEnv === 'production',
      allowEphemeralLoopbackForTest: this.nodeEnv === 'test',
      skipDnsResolution: skipDns,
    });

    return validatedUrl.toString();
  }

  async prepareKeyScopedEndpoint(params: {
    merchantId: string;
    environment: GatewayEnvironment;
    url: string;
    customSecret?: string;
  }): Promise<{
    validatedUrl: string;
    rawSecret: string;
    encryptedSecret: string;
    subscribedEvents: string[];
  }> {
    const trimmedSecret = params.customSecret?.trim() ?? '';
    if (trimmedSecret.length > 0 && trimmedSecret.length < 16) {
      throw new BadRequestException(
        'Webhook secret must be at least 16 characters when provided',
      );
    }

    const validatedUrl = await this.validateEndpointUrl(params.url);
    const activeCount = await this.prisma.webhookEndpoint.count({
      where: {
        merchantId: params.merchantId,
        environment: params.environment,
        isKeyScoped: true,
        deletedAt: null,
      },
    });
    if (activeCount >= 25) {
      throw new BadRequestException(
        `Maximum API-key-scoped webhook endpoints (25) reached for ${params.environment}`,
      );
    }

    const rawSecret = trimmedSecret || generateWebhookSigningSecret();
    return {
      validatedUrl,
      rawSecret,
      encryptedSecret: this.encryption.encryptText(rawSecret),
      subscribedEvents: [...SUPPORTED_WEBHOOK_EVENTS],
    };
  }

  async createEndpoint(
    principal: MerchantPrincipal,
    dto: CreateWebhookEndpointDto,
    ipAddress?: string,
  ) {
    const environment =
      principal.authType === 'API_KEY'
        ? principal.environment!
        : (dto.environment ?? GatewayEnvironment.TEST);

    const validatedUrlStr = await this.validateEndpointUrl(dto.url);
    const existingActive = await this.prisma.webhookEndpoint.findMany({
      where: {
        merchantId: principal.merchantId,
        environment,
        isKeyScoped: false,
        deletedAt: null,
      },
      select: { id: true, url: true },
    });
    if (existingActive.some((ep) => ep.url === validatedUrlStr)) {
      throw new ConflictException(
        'A webhook endpoint with this URL is already registered for this environment',
      );
    }
    if (existingActive.length >= MAX_ACTIVE_ENDPOINTS_PER_ENV) {
      throw new BadRequestException(
        `Maximum active webhook endpoints (${MAX_ACTIVE_ENDPOINTS_PER_ENV}) reached for ${environment}`,
      );
    }

    const rawSecret = generateWebhookSigningSecret();
    const encryptedSecret = this.encryption.encryptText(rawSecret);
    const events = dto.subscribed_events ?? [...SUPPORTED_WEBHOOK_EVENTS];

    const created = await this.prisma.$transaction(async (tx) => {
      const endpoint = await tx.webhookEndpoint.create({
        data: {
          merchantId: principal.merchantId,
          environment,
          url: validatedUrlStr,
          encryptedSecret,
          secretVersion: 1,
          subscribedEvents: events,
          isActive: true,
          isKeyScoped: false,
        },
        select: {
          id: true,
          environment: true,
          url: true,
          secretVersion: true,
          subscribedEvents: true,
          isActive: true,
          isKeyScoped: true,
          createdAt: true,
        },
      });

      await this.auditService.record(
        {
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType:
            principal.authType === 'API_KEY'
              ? AuditActorType.API_KEY
              : AuditActorType.MERCHANT_USER,
          action: 'webhook.endpoint.created',
          entityType: 'WebhookEndpoint',
          entityId: endpoint.id,
          ipAddress,
          metadata: {
            environment,
            url: endpoint.url,
            subscribedEvents: events,
          },
        },
        tx,
      );

      return endpoint;
    });

    // Return plaintext signingSecret ONLY ONCE on creation
    return {
      ...created,
      signingSecret: rawSecret,
    };
  }

  async listEndpoints(
    principal: MerchantPrincipal,
    environmentFilter?: GatewayEnvironment,
  ) {
    const effectiveEnv =
      principal.authType === 'API_KEY'
        ? principal.environment
        : environmentFilter;

    return this.prisma.webhookEndpoint.findMany({
      where: {
        merchantId: principal.merchantId,
        deletedAt: null,
        ...(effectiveEnv ? { environment: effectiveEnv } : {}),
      },
      select: {
        id: true,
        environment: true,
        url: true,
        secretVersion: true,
        subscribedEvents: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async deleteEndpoint(
    principal: MerchantPrincipal,
    endpointId: string,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.webhookEndpoint.findFirst({
      where: {
        id: endpointId,
        merchantId: principal.merchantId,
        deletedAt: null,
      },
    });
    if (!existing) {
      throw new NotFoundException('Webhook endpoint not found');
    }

    return this.prisma.$transaction(async (tx) => {
      const deleted = await tx.webhookEndpoint.update({
        where: { id: existing.id },
        data: {
          isActive: false,
          deletedAt: new Date(),
        },
        select: {
          id: true,
          url: true,
          isActive: true,
          deletedAt: true,
        },
      });

      await this.auditService.record(
        {
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType:
            principal.authType === 'API_KEY'
              ? AuditActorType.API_KEY
              : AuditActorType.MERCHANT_USER,
          action: 'webhook.endpoint.deleted',
          entityType: 'WebhookEndpoint',
          entityId: existing.id,
          ipAddress,
        },
        tx,
      );

      return deleted;
    });
  }

  async rotateSecret(
    principal: MerchantPrincipal,
    endpointId: string,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.webhookEndpoint.findFirst({
      where: {
        id: endpointId,
        merchantId: principal.merchantId,
        deletedAt: null,
      },
    });
    if (!existing) {
      throw new NotFoundException('Webhook endpoint not found');
    }

    const nextRawSecret = generateWebhookSigningSecret();
    const encryptedSecret = this.encryption.encryptText(nextRawSecret);
    const previousSecretExpiresAt = new Date(
      Date.now() + SECRET_ROTATION_GRACE_MS,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const ep = await tx.webhookEndpoint.update({
        where: { id: existing.id },
        data: {
          previousEncryptedSecret: existing.encryptedSecret,
          previousSecretExpiresAt,
          encryptedSecret,
          secretVersion: { increment: 1 },
        },
        select: {
          id: true,
          environment: true,
          url: true,
          secretVersion: true,
          previousSecretExpiresAt: true,
          updatedAt: true,
        },
      });

      await this.auditService.record(
        {
          merchantId: principal.merchantId,
          actorUserId: principal.userId,
          actorType: AuditActorType.MERCHANT_USER,
          action: 'webhook.secret.rotated',
          entityType: 'WebhookEndpoint',
          entityId: ep.id,
          ipAddress,
          metadata: { secretVersion: ep.secretVersion },
        },
        tx,
      );

      return ep;
    });

    return {
      ...updated,
      signingSecret: nextRawSecret,
    };
  }

  async listMerchantDeliveries(
    principal: MerchantPrincipal,
    query: ListWebhookDeliveriesQueryDto,
    endpointId?: string,
  ) {
    const environment = principal.authType === 'API_KEY' ? principal.environment : undefined;
    if (endpointId) {
      const ep = await this.prisma.webhookEndpoint.findFirst({
        where: { id: endpointId, merchantId: principal.merchantId, ...(environment ? { environment } : {}) },
      });
      if (!ep) {
        throw new NotFoundException('Webhook endpoint not found');
      }
    }

    return this.prisma.webhookDelivery.findMany({
      where: {
        merchantId: principal.merchantId,
        ...(endpointId ? { webhookEndpointId: endpointId } : {}),
        ...(environment ? { webhookEndpoint: { environment } } : {}),
        ...(query.status ? { status: query.status } : {}),
      },
      select: {
        id: true,
        deliveryEventId: true,
        eventType: true,
        webhookEndpointId: true,
        attemptCount: true,
        httpStatus: true,
        responseExcerpt: true,
        status: true,
        nextRetryAt: true,
        deliveredAt: true,
        createdAt: true,
        paymentEvent: {
          select: {
            eventType: true,
            toStatus: true,
            payload: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit ?? 25,
    });
  }

  async sendTestPing(
    principal: MerchantPrincipal,
    endpointId: string,
    ipAddress?: string,
  ) {
    const endpoint = await this.prisma.webhookEndpoint.findFirst({
      where: {
        id: endpointId,
        merchantId: principal.merchantId,
        deletedAt: null,
      },
    });
    if (!endpoint) {
      throw new NotFoundException('Webhook endpoint not found');
    }

    const signingSecret = this.encryption.decryptText(endpoint.encryptedSecret);
    const deliveryEventId = `evt_test_${randomUUID().replace(/-/g, '')}`;
    const timestampUnix = Math.floor(Date.now() / 1000);
    const payload = {
      id: deliveryEventId,
      type: 'webhook.test',
      created_at: new Date().toISOString(),
      environment: endpoint.environment,
      data: {
        message: 'SakuraPay developer webhook connectivity & HMAC verification test',
        merchant_id: principal.merchantId,
      },
    };

    const rawBody = JSON.stringify(payload);
    const signatureHeader = buildWebhookSignatureHeader(
      signingSecret,
      timestampUnix,
      rawBody,
    );

    const dispatch = await this.dispatchSignedHttpPost({
      url: endpoint.url,
      eventType: 'webhook.test',
      deliveryEventId,
      timestampUnix,
      signatureHeader,
      rawBody,
    });

    await this.auditService.record({
      merchantId: principal.merchantId,
      actorUserId: principal.userId,
      actorType: AuditActorType.MERCHANT_USER,
      action: 'webhook.test_ping.sent',
      entityType: 'WebhookEndpoint',
      entityId: endpoint.id,
      ipAddress,
      metadata: {
        ok: dispatch.ok,
        httpStatus: dispatch.httpStatus,
        durationMs: dispatch.durationMs,
      },
    });

    return {
      deliveryEventId,
      endpointUrl: endpoint.url,
      ok: dispatch.ok,
      httpStatus: dispatch.httpStatus,
      durationMs: dispatch.durationMs,
      responseExcerpt: dispatch.responseExcerpt,
    };
  }

  async dispatchSignedHttpPost(params: {
    url: string;
    eventType: string;
    deliveryEventId: string;
    timestampUnix: number;
    signatureHeader: string;
    rawBody: string;
  }): Promise<HttpDispatchResult> {
    const start = performance.now();
    const signal = AbortSignal.timeout(HTTP_TIMEOUT_MS);
    try {
      const { url, addresses } = await resolveSafeWebhookTarget(params.url, {
        requireHttps: this.nodeEnv === 'production',
        allowEphemeralLoopbackForTest: this.nodeEnv === 'test',
      });
      const [target] = addresses;
      if (!target) throw new Error('Webhook address unavailable');

      const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
      const response = await new Promise<IncomingMessage>((resolve, reject) => {
        const req = send(url, {
          method: 'POST',
          signal,
          agent: false,
          family: target.family,
          lookup: (_hostname, _options, callback) => callback(null, target.address, target.family),
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(params.rawBody),
            'User-Agent': 'SakuraPay-Webhook/1.0',
            'X-SakuraPay-Event': params.eventType,
            'X-SakuraPay-Delivery-Id': params.deliveryEventId,
            'X-SakuraPay-Timestamp': String(params.timestampUnix),
            'X-SakuraPay-Signature': params.signatureHeader,
          },
        }, resolve);
        req.on('error', reject);
        req.end(params.rawBody);
      });

      const chunks: Buffer[] = [];
      let remaining = MAX_EXCERPT_CHARS;
      for await (const chunk of response as AsyncIterable<Buffer>) {
        chunks.push(chunk.subarray(0, remaining));
        remaining -= chunk.length;
        if (remaining <= 0) {
          response.destroy();
          break;
        }
      }
      const status = response.statusCode ?? 0;
      return {
        ok: status >= 200 && status < 300,
        httpStatus: status || null,
        responseExcerpt: Buffer.concat(chunks).toString('utf8'),
        durationMs: Math.round(performance.now() - start),
      };
    } catch (err) {
      const durationMs = Math.round(performance.now() - start);
      const rawErrMsg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Webhook HTTP dispatch failed for ${params.deliveryEventId}: ${rawErrMsg}`,
      );
      let safeExcerpt = 'WEBHOOK_DELIVERY_NETWORK_ERROR';
      if (err instanceof HttpException) {
        const resBody = err.getResponse();
        const code =
          typeof resBody === 'object' &&
          resBody !== null &&
          'error' in resBody &&
          typeof (resBody as { error?: { code?: unknown } }).error?.code === 'string'
            ? (resBody as { error: { code: string } }).error.code
            : null;
        safeExcerpt = code ?? 'WEBHOOK_TARGET_REJECTED';
      } else if (
        err instanceof Error &&
        (err.name === 'TimeoutError' || err.name === 'AbortError')
      ) {
        safeExcerpt = 'WEBHOOK_DELIVERY_TIMEOUT';
      }
      return {
        ok: false,
        httpStatus: null,
        responseExcerpt: safeExcerpt,
        durationMs,
      };
    }
  }

  async adminListDeliveries(statusFilter?: WebhookDeliveryStatus) {
    return this.prisma.webhookDelivery.findMany({
      where: statusFilter ? { status: statusFilter } : {},
      select: {
        id: true,
        deliveryEventId: true,
        eventType: true,
        merchantId: true,
        webhookEndpointId: true,
        attemptCount: true,
        httpStatus: true,
        status: true,
        nextRetryAt: true,
        deliveredAt: true,
        createdAt: true,
        paymentEvent: {
          select: { eventType: true, toStatus: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }
}
