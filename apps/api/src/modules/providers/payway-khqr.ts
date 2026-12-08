import { Currency, Prisma } from '@prisma/client';
import type { CreateProviderPaymentInput } from './payment-provider.interface';

export function payWayAmount(value: unknown): string | undefined {
  const result = typeof value === 'number' || typeof value === 'string' ? String(value) : '';
  return /^\d{1,15}(?:\.\d{1,4})?$/.test(result) ? result : undefined;
}

function readFields(value: string): Map<string, string> | null {
  const chars = Array.from(value);
  const fields = new Map<string, string>();
  for (let pos = 0; pos < chars.length;) {
    const header = chars.slice(pos, pos + 4).join('');
    if (!/^\d{4}$/.test(header)) return null;
    const tag = header.slice(0, 2);
    const length = Number(header.slice(2));
    pos += 4;
    if (!length || pos + length > chars.length || fields.has(tag)) return null;
    fields.set(tag, chars.slice(pos, pos + length).join(''));
    pos += length;
  }
  return fields;
}

function checksum(value: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(value, 'utf8')) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
  }
  return crc.toString(16).padStart(4, '0').toUpperCase();
}

export function validKhqr(value: string, input: Pick<CreateProviderPaymentInput, 'amountDecimalString' | 'currency'>, expiry: Date): Date | null {
  if (value.length > 2048 || !/6304[0-9A-F]{4}$/i.test(value)) return null;
  const fields = readFields(value);
  const qrAmount = payWayAmount(fields?.get('54'));
  if (
    !fields ||
    fields.get('00') !== '01' ||
    fields.get('01') !== '12' ||
    !fields.get('30') ||
    !fields.get('52') ||
    fields.get('53') !== (input.currency === Currency.USD ? '840' : '116') ||
    fields.get('58') !== 'KH' ||
    !fields.get('59') ||
    !fields.get('60') ||
    !qrAmount ||
    (input.currency === Currency.KHR && qrAmount.includes('.')) ||
    !new Prisma.Decimal(qrAmount).equals(input.amountDecimalString) ||
    fields.get('63')?.toUpperCase() !== checksum(value.slice(0, -4))
  ) return null;

  const timestamps = fields.get('99');
  if (!timestamps) return expiry;
  const expiresAt = readFields(timestamps)?.get('01');
  if (!expiresAt || !/^\d{13}$/.test(expiresAt)) return null;
  return new Date(Math.min(Number(expiresAt), expiry.getTime()));
}
