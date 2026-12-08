import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Module,
  Param,
  Post,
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
import { MerchantRole } from '@prisma/client';
import { Throttle } from '@nestjs/throttler';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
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
import { PaymentsModule } from '../payments/payments.module';
import { ProvidersModule } from '../providers/providers.module';
import { VerificationService } from './verification.service';
import { VerificationWorkerService } from './verification.worker';

export class SimulateMockCallbackDto {
  @ApiProperty({ example: 'PAY-10001' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  paymentId!: string;

  @ApiProperty({
    example: 'PAID',
    description: 'PAID | FAILED | EXPIRED | UNKNOWN_STATUS',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  status!: string;

  @ApiPropertyOptional({ example: '5.00' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  amount?: string;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  currency?: string;

  @ApiPropertyOptional({ example: 'evt_custom_001' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  eventId?: string;
}

@ApiTags('Provider Callbacks')
@Controller('callbacks')
export class CallbacksController {
  constructor(private readonly verificationService: VerificationService) {}

  @Post(':provider/:ingressToken')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Receive authorized signed provider notifications (raw-body HMAC verified)',
  })
  async receiveCallback(
    @Param('provider') provider: string,
    @Param('ingressToken') ingressToken: string,
    @Body() parsedBody: Record<string, unknown>,
    @Req() req: Request & { rawBody?: Buffer },
  ) {
    const rawBody =
      req.rawBody ?? Buffer.from(JSON.stringify(parsedBody ?? {}), 'utf8');

    return this.verificationService.handleIncomingCallback({
      providerSlug: provider,
      ingressToken,
      rawBody,
      parsedBody: parsedBody ?? {},
      headers: req.headers,
      ipAddress: req.ip,
    });
  }
}

@ApiTags('Payment Verification')
@Controller()
export class MerchantVerificationController {
  constructor(private readonly verificationService: VerificationService) {}

  @Get('payments/:id/verifications')
  @RequireMerchantAccess('payments:read')
  @UseGuards(MerchantApiKeyOrSessionGuard)
  @ApiBearerAuth('bearer')
  @ApiSecurity('api-key')
  @ApiOperation({
    summary: 'List immutable verification records for a merchant payment',
  })
  async listPaymentVerifications(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Param('id') id: string,
  ) {
    return this.verificationService.listMerchantPaymentVerifications(
      principal,
      id,
    );
  }

  @Post('merchant/mock-provider/simulate-callback')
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
      'Dispatch a signed MockPaymentProvider callback in TEST mode for developer verification testing',
  })
  async simulateSandboxCallback(
    @CurrentMerchant() principal: MerchantPrincipal,
    @Body() dto: SimulateMockCallbackDto,
    @Req() req: Request,
  ) {
    return this.verificationService.simulateMockCallbackForSandbox(
      principal,
      dto,
      req.ip,
    );
  }
}

@ApiTags('Admin Queue Monitoring')
@Controller('admin/queues')
@UseGuards(AdminSessionGuard)
@ApiBearerAuth('bearer')
export class AdminVerificationQueuesController {
  constructor(private readonly workerService: VerificationWorkerService) {}

  @Get('verification')
  @ApiOperation({
    summary:
      'Inspect BullMQ verification, expiry, and dead-letter queue telemetry',
  })
  async getTelemetry() {
    return this.workerService.getQueueTelemetry();
  }
}

@Module({
  imports: [AuthModule, ProvidersModule, PaymentsModule],
  controllers: [
    CallbacksController,
    MerchantVerificationController,
    AdminVerificationQueuesController,
  ],
  providers: [VerificationService, VerificationWorkerService],
  exports: [VerificationService, VerificationWorkerService],
})
export class VerificationModule {}
