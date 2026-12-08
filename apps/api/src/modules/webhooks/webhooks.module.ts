import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Module,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  GatewayEnvironment,
  MerchantRole,
  WebhookDeliveryStatus,
} from '@prisma/client';
import type { Request } from 'express';
import {
  AdminSessionGuard,
  CurrentMerchant,
  MerchantApiKeyOrSessionGuard,
  type MerchantPrincipal,
  MerchantRolesGuard,
  MerchantSessionGuard,
  RequireMerchantRoles,
  RequireMerchantAccess,
} from '../auth/auth.guards';
import { AuthModule } from '../auth/auth.module';
import { WebhookWorkerService } from './webhook.worker';
import {
  CreateWebhookEndpointDto,
  ListWebhookDeliveriesQueryDto,
} from './webhooks.dto';
import { WebhooksService } from './webhooks.service';

@ApiTags('Webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @Post()
  @UseGuards(MerchantApiKeyOrSessionGuard)
  @RequireMerchantAccess('webhooks:manage', MerchantRole.OWNER, MerchantRole.ADMIN, MerchantRole.DEVELOPER)
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({
    summary:
      'Register an SSRF-validated webhook endpoint (returns signingSecret once)',
  })
  async create(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Body() dto: CreateWebhookEndpointDto,
    @Req() req: Request,
  ) {
    return this.webhooksService.createEndpoint(principal, dto, req.ip);
  }

  @Get()
  @UseGuards(MerchantApiKeyOrSessionGuard)
  @RequireMerchantAccess('webhooks:manage')
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({ summary: 'List merchant webhook endpoints (secret redacted)' })
  async list(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Query('environment', new ParseEnumPipe(GatewayEnvironment, { optional: true }))
    environment?: GatewayEnvironment,
  ) {
    return this.webhooksService.listEndpoints(principal, environment);
  }

  @Get('deliveries')
  @UseGuards(MerchantApiKeyOrSessionGuard)
  @RequireMerchantAccess('webhooks:manage')
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({
    summary: 'List webhook delivery attempts and statuses for this merchant',
  })
  async listAllDeliveries(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Query() query: ListWebhookDeliveriesQueryDto,
  ) {
    return this.webhooksService.listMerchantDeliveries(principal, query);
  }

  @Get(':id/deliveries')
  @UseGuards(MerchantApiKeyOrSessionGuard)
  @RequireMerchantAccess('webhooks:manage')
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({ summary: 'List delivery logs for a specific webhook endpoint' })
  async listEndpointDeliveries(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListWebhookDeliveriesQueryDto,
  ) {
    return this.webhooksService.listMerchantDeliveries(principal, query, id);
  }

  @Post(':id/rotate-secret')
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
      'Rotate webhook HMAC-SHA256 signing secret (returns new signingSecret once)',
  })
  async rotateSecret(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.webhooksService.rotateSecret(principal, id, req.ip);
  }

  @Post(':id/test')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(MerchantSessionGuard, MerchantRolesGuard)
  @RequireMerchantRoles(
    MerchantRole.OWNER,
    MerchantRole.ADMIN,
    MerchantRole.DEVELOPER,
  )
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary:
      'Send a signed webhook.test ping to verify merchant endpoint connectivity and HMAC verification',
  })
  async sendTestPing(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.webhooksService.sendTestPing(principal, id, req.ip);
  }

  @Delete(':id')
  @UseGuards(MerchantApiKeyOrSessionGuard)
  @RequireMerchantAccess('webhooks:manage', MerchantRole.OWNER, MerchantRole.ADMIN, MerchantRole.DEVELOPER)
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({ summary: 'Soft-delete and deactivate a webhook endpoint' })
  async remove(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.webhooksService.deleteEndpoint(principal, id, req.ip);
  }
}

@ApiTags('Admin Webhook Monitoring')
@Controller('admin')
@UseGuards(AdminSessionGuard)
@ApiBearerAuth('bearer')
export class AdminWebhooksController {
  constructor(
    private readonly webhooksService: WebhooksService,
    private readonly workerService: WebhookWorkerService,
  ) {}

  @Get('webhooks/deliveries')
  @ApiOperation({ summary: 'Monitor webhook deliveries across all merchants' })
  async listDeliveries(
    @Query('status', new ParseEnumPipe(WebhookDeliveryStatus, { optional: true }))
    status?: WebhookDeliveryStatus,
  ) {
    return this.webhooksService.adminListDeliveries(status);
  }

  @Get('queues/webhooks')
  @ApiOperation({ summary: 'Inspect BullMQ webhook delivery & DLQ telemetry' })
  async getQueueTelemetry() {
    return this.workerService.getWebhookQueueTelemetry();
  }
}

@Module({
  imports: [AuthModule],
  controllers: [WebhooksController, AdminWebhooksController],
  providers: [WebhooksService, WebhookWorkerService],
  exports: [WebhooksService, WebhookWorkerService],
})
export class WebhooksModule {}
