import { BadRequestException } from '@nestjs/common';
import { Currency, Prisma } from '@prisma/client';

export interface CurrencyLimitRange {
  readonly min: string;
  readonly max: string;
}

export type PlatformLimitsMap = Record<Currency, CurrencyLimitRange>;

export const DEFAULT_PLATFORM_LIMITS: PlatformLimitsMap = {
  USD: { min: '0.01', max: '10000.00' },
  KHR: { min: '100', max: '40000000' },
};

const DECIMAL_INPUT_REGEX = /^\d+(\.\d+)?$/;

export interface ValidatedMonetaryAmount {
  readonly decimal: Prisma.Decimal;
  readonly canonicalString: string; // "5.00" for USD, "20000" for KHR
  readonly numericOutput: number;
}

export function parseAndValidateAmount(
  rawAmount: number | string,
  currency: Currency,
  limits: PlatformLimitsMap = DEFAULT_PLATFORM_LIMITS,
): ValidatedMonetaryAmount {
  let rawStr: string;
  if (typeof rawAmount === 'number') {
    if (!Number.isFinite(rawAmount)) {
      throw new BadRequestException('Amount must be a finite positive value');
    }
    rawStr = rawAmount.toString();
  } else if (typeof rawAmount === 'string') {
    rawStr = rawAmount.trim();
  } else {
    throw new BadRequestException('Amount must be a valid decimal number or string');
  }

  if (!DECIMAL_INPUT_REGEX.test(rawStr)) {
    throw new BadRequestException(
      'Amount must be a positive non-scientific decimal value',
    );
  }

  const parts = rawStr.split('.');
  const fractional = parts[1] ?? '';
  const allowedScale = currency === Currency.KHR ? 0 : 2;

  if (currency === Currency.KHR && fractional.length > 0) {
    // Allow "20000.00" only if all fractional digits are zero? No: NBC KHQR strictly forbids decimals on KHR
    if (!/^0+$/.test(fractional)) {
      throw new BadRequestException(
        'KHR amounts must not contain fractional decimal places',
      );
    }
  } else if (fractional.length > allowedScale) {
    throw new BadRequestException(
      `${currency} amounts support at most ${allowedScale} decimal places`,
    );
  }

  const decimal = new Prisma.Decimal(rawStr);
  if (decimal.lte(0)) {
    throw new BadRequestException('Amount must be greater than zero');
  }

  const range = limits[currency] ?? DEFAULT_PLATFORM_LIMITS[currency];
  const minDec = new Prisma.Decimal(range.min);
  const maxDec = new Prisma.Decimal(range.max);

  if (decimal.lt(minDec) || decimal.gt(maxDec)) {
    throw new BadRequestException(
      `Amount for ${currency} must be between ${range.min} and ${range.max}`,
    );
  }

  const canonicalString = decimal.toFixed(allowedScale);
  return {
    decimal,
    canonicalString,
    numericOutput: Number(canonicalString),
  };
}

export function formatStoredDecimal(
  amount: Prisma.Decimal,
  currency: Currency,
): { canonicalString: string; numericOutput: number } {
  const scale = currency === Currency.KHR ? 0 : 2;
  const canonicalString = amount.toFixed(scale);
  return {
    canonicalString,
    numericOutput: Number(canonicalString),
  };
}

export function decimalsExactlyEqual(
  expected: Prisma.Decimal,
  observedRaw: string,
): boolean {
  const trimmed = observedRaw.trim();
  if (!DECIMAL_INPUT_REGEX.test(trimmed)) return false;
  try {
    const obs = new Prisma.Decimal(trimmed);
    return expected.equals(obs);
  } catch {
    return false;
  }
}
