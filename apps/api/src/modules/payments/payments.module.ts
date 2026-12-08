import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Module,
  Param,
  Post,
  Query,
  Req,
  Sse,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { GatewayEnvironment, MerchantRole } from '@prisma/client';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  CurrentMerchant,
  MerchantApiKeyOrSessionGuard,
  type MerchantPrincipal,
  RequireMerchantAccess,
} from '../auth/auth.guards';
import { AuthModule } from '../auth/auth.module';
import { MonitoringModule } from '../monitoring/monitoring.module';
import { ProvidersModule } from '../providers/providers.module';
import { IdempotencyService } from './idempotency.service';
import { CreatePaymentDto, ListPaymentsQueryDto } from './payments.dto';
import { PaymentsService } from './payments.service';

@ApiTags('Payments')
@Controller('payments')
@RequireMerchantAccess('payments:read')
@UseGuards(MerchantApiKeyOrSessionGuard)
@ApiBearerAuth('bearer')
@ApiSecurity('api-key')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post()
  @RequireMerchantAccess('payments:write', MerchantRole.OWNER, MerchantRole.ADMIN, MerchantRole.DEVELOPER)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Unique client key (<= 128 chars) preventing duplicate payment creation across network retries',
  })
  @ApiOperation({
    summary: 'Create a new merchant payment session',
    description: 'Local TEST API-key payments using ABA Static Link return qr_string and a PNG data URL in qr_image with reference_id or reference. Use checkout_mode HOSTED_REDIRECT with reference_id for a redirect. Settlement verification is unavailable for Static Link KHQR.',
  })
  @ApiResponse({
    status: 503,
    description: 'Automated ABA Static Link LIVE checkout is unavailable until settlement verification is authorized, or browser capacity is currently full.',
  })
  @ApiResponse({
    status: 201,
    description: 'Payment created (returns QR/checkout URL only when provider creates them)',
    schema: {
      example: {
        success: true,
        data: {
          payment_id: 'PAY-8F4A2C91B012',
          reference_id: 'ORDER-1001',
          amount: 5.0,
          amount_decimal: '5.00',
          currency: 'USD',
          status: 'PENDING',
          checkout_url: 'http://localhost:3000/checkout/PAY-8F4A2C91B012',
          qr_string: null,
          expires_at: '2026-11-28T11:15:00.000Z',
        },
      },
    },
  })
  async create(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Body() dto: CreatePaymentDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: Request,
  ) {
    return this.paymentsService.createPayment(
      principal,
      dto,
      idempotencyKey,
      req.ip,
    );
  }

  @Get()
  @ApiOperation({ summary: 'List merchant payments with filtering and pagination' })
  async list(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Query() query: ListPaymentsQueryDto,
  ) {
    return this.paymentsService.listMerchantPayments(principal, query);
  }

  @Get('reference/:referenceId')
  @ApiOperation({ summary: 'Retrieve merchant payment by order reference_id' })
  async getByReference(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('referenceId') referenceId: string,
    @Query('environment') environment?: GatewayEnvironment,
  ) {
    return this.paymentsService.getMerchantPaymentByReference(
      principal,
      referenceId,
      environment,
    );
  }

  @Sse('events/stream')
  @ApiOperation({ summary: 'Real-time SSE stream of payment updates for the authenticated merchant' })
  streamEvents(@CurrentMerchant() principal: MerchantPrincipal) {
    return this.paymentsService.streamMerchantEvents(principal);
  }

  @Sse(':id/stream')
  @ApiOperation({ summary: 'Real-time SSE stream for a single payment and its monitoring status' })
  streamOne(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id') id: string,
  ) {
    return this.paymentsService.streamMerchantPayment(principal, id);
  }

  @Get(':id/monitoring')
  @ApiOperation({ summary: 'Read ABA browser observations for a payment in the authenticated merchant scope' })
  async getMonitoring(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id') id: string,
  ) {
    return this.paymentsService.getMerchantPaymentMonitoring(principal, id);
  }

  @Get(':id/events')
  @ApiOperation({
    summary: 'Retrieve full immutable attempt and state-transition history for a payment',
  })
  async getEvents(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id') id: string,
  ) {
    return this.paymentsService.getMerchantPaymentHistory(principal, id);
  }

  @Post(':id/cancel')
  @RequireMerchantAccess('payments:write', MerchantRole.OWNER, MerchantRole.ADMIN, MerchantRole.DEVELOPER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel an active PENDING payment' })
  async cancel(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id') id: string,
  ) {
    return this.paymentsService.cancelMerchantPayment(principal, id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Retrieve merchant payment by payment_id (PAY-...) or UUID' })
  async getById(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id') id: string,
  ) {
    return this.paymentsService.getMerchantPaymentByIdentifier(principal, id);
  }
}

@ApiTags('Public Hosted Checkout')
@Controller('public/checkout')
export class PublicCheckoutController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get(':publicId')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Retrieve redacted read-only payment projection for Hosted Checkout UI',
  })
  async getCheckout(@Param('publicId') publicId: string) {
    return this.paymentsService.getPublicCheckoutSession(publicId);
  }

  @Sse(':publicId/stream')
  @ApiOperation({
    summary: 'Real-time SSE stream for Hosted Checkout UI status updates',
  })
  streamCheckout(@Param('publicId') publicId: string) {
    return this.paymentsService.streamPublicCheckout(publicId);
  }
}

@Module({
  imports: [AuthModule, ProvidersModule, MonitoringModule],
  controllers: [PaymentsController, PublicCheckoutController],
  providers: [IdempotencyService, PaymentsService],
  exports: [IdempotencyService, PaymentsService],
})
export class PaymentsModule {}
