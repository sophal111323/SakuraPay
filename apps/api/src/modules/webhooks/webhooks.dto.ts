import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GatewayEnvironment, WebhookDeliveryStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { SUPPORTED_WEBHOOK_EVENTS } from './webhook-signer.util';

export class CreateWebhookEndpointDto {
  @ApiProperty({
    example: 'https://merchant.example/webhooks/sakurapay',
    description: 'HTTPS endpoint receiving HMAC-SHA256 signed webhook deliveries',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  url!: string;

  @ApiPropertyOptional({
    example: [
      'payment.created',
      'payment.pending',
      'payment.completed',
      'payment.failed',
      'payment.expired',
      'payment.review_required',
    ],
  })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsIn([...SUPPORTED_WEBHOOK_EVENTS, '*'], { each: true })
  subscribed_events?: string[];

  @ApiPropertyOptional({ enum: GatewayEnvironment })
  @IsOptional()
  @IsEnum(GatewayEnvironment)
  environment?: GatewayEnvironment;
}

export class ListWebhookDeliveriesQueryDto {
  @ApiPropertyOptional({ enum: WebhookDeliveryStatus })
  @IsOptional()
  @IsEnum(WebhookDeliveryStatus)
  status?: WebhookDeliveryStatus;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
