import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Currency,
  GatewayEnvironment,
  PaymentProviderType,
  PaymentStatus,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsDefined,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const ORDER_REFERENCE_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export class CreatePaymentDto {
  @ApiProperty({
    example: 5.0,
    description:
      'Payment amount (USD supports up to 2 decimal places; KHR must be an integer amount)',
    oneOf: [{ type: 'number', example: 5.0 }, { type: 'string', example: '5.00' }],
  })
  @IsDefined()
  amount!: number | string;

  @ApiProperty({ enum: Currency, example: Currency.USD })
  @IsEnum(Currency)
  currency!: Currency;

  @ApiPropertyOptional({
    example: 'ORDER-1001',
    description: 'Unique merchant order reference. ABA Static Link payments created with a local TEST API key return KHQR by default.',
  })
  @ValidateIf((dto: CreatePaymentDto) => dto.reference_id !== undefined || dto.reference === undefined)
  @IsString()
  @Matches(ORDER_REFERENCE_PATTERN)
  reference_id?: string;

  @ApiPropertyOptional({
    example: 'ORDER_1001',
    description: 'Unique order reference for ABA Static Link checkout requiring an ABA-issued KHQR.',
  })
  @ValidateIf((dto: CreatePaymentDto) => dto.reference !== undefined)
  @IsString()
  @Matches(ORDER_REFERENCE_PATTERN)
  reference?: string;

  @ApiPropertyOptional({
    enum: ['HOSTED_REDIRECT'],
    description: 'Choose a hosted ABA redirect instead of requesting a KHQR payload. Use with reference_id.',
  })
  @IsOptional()
  @IsIn(['HOSTED_REDIRECT'])
  checkout_mode?: 'HOSTED_REDIRECT';

  @ApiPropertyOptional({ example: 'Game Top Up' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    example: 'https://merchant.example/payment/result',
    description: 'HTTPS URL where the customer can return after checkout',
  })
  @IsOptional()
  @IsUrl({
    protocols: ['https', 'http'],
    require_protocol: true,
    require_tld: false,
  })
  @MaxLength(1024)
  return_url?: string;

  @ApiPropertyOptional({
    enum: PaymentProviderType,
    description: 'Optional explicit provider override if multiple are enabled',
  })
  @IsOptional()
  @IsEnum(PaymentProviderType)
  provider?: PaymentProviderType;

  @ApiPropertyOptional({
    enum: GatewayEnvironment,
    description:
      'Target environment when creating a payment from an interactive dashboard session (ignored for API keys, which bind their own environment)',
  })
  @IsOptional()
  @IsEnum(GatewayEnvironment)
  environment?: GatewayEnvironment;
}

export class ListPaymentsQueryDto {
  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @ApiPropertyOptional({ enum: Currency })
  @IsOptional()
  @IsEnum(Currency)
  currency?: Currency;

  @ApiPropertyOptional({ enum: GatewayEnvironment })
  @IsOptional()
  @IsEnum(GatewayEnvironment)
  environment?: GatewayEnvironment;

  @ApiPropertyOptional({ description: 'Search by payment_id or reference_id' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  search?: string;

  @ApiPropertyOptional({ description: 'ISO start timestamp filter' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  from?: string;

  @ApiPropertyOptional({ description: 'ISO end timestamp filter' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  to?: string;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
