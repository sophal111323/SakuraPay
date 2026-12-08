import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SUPPORTED_WEBHOOK_EVENTS = [
  'payment.created',
  'payment.pending',
  'payment.completed',
  'payment.paid',
  'payment.failed',
  'payment.expired',
  'payment.review_required',
] as const;

export type SupportedWebhookEventType =
  (typeof SUPPORTED_WEBHOOK_EVENTS)[number];

export function generateWebhookSigningSecret(): string {
  return `whsec_${randomBytes(32).toString('base64url')}`;
}

export function buildWebhookSignatureHeader(
  signingSecret: string,
  timestampUnixSeconds: number,
  rawJsonBody: string,
  previousSigningSecret?: string | null,
): string {
  const digest = createHmac('sha256', signingSecret)
    .update(`${timestampUnixSeconds}.${rawJsonBody}`, 'utf8')
    .digest('hex');
  if (previousSigningSecret) {
    const prevDigest = createHmac('sha256', previousSigningSecret)
      .update(`${timestampUnixSeconds}.${rawJsonBody}`, 'utf8')
      .digest('hex');
    return `t=${timestampUnixSeconds},v1=${digest},v1=${prevDigest}`;
  }
  return `t=${timestampUnixSeconds},v1=${digest}`;
}

export function verifySakuraPayWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string;
  signingSecret: string;
  toleranceSeconds?: number;
  nowUnixSeconds?: number;
}): boolean {
  const tolerance = params.toleranceSeconds ?? 300; // 5 minutes default
  const now = params.nowUnixSeconds ?? Math.floor(Date.now() / 1000);

  const parts = params.signatureHeader.split(',');
  let tsPart: string | undefined;
  const sigParts: string[] = [];

  for (const part of parts) {
    const [k, v] = part.trim().split('=');
    if (k === 't' && v) tsPart = v;
    if (k === 'v1' && v && /^[0-9a-f]{64}$/i.test(v)) sigParts.push(v);
  }

  if (!tsPart || !/^\d+$/.test(tsPart) || sigParts.length === 0) return false;
  const tsNum = Number(tsPart);
  if (!Number.isSafeInteger(tsNum) || Math.abs(now - tsNum) > tolerance) {
    return false;
  }

  const expectedHex = createHmac('sha256', params.signingSecret)
    .update(`${tsNum}.${params.rawBody}`, 'utf8')
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  return sigParts.some((sigPart) => {
    const providedBuf = Buffer.from(sigPart, 'hex');
    return (
      expectedBuf.length === providedBuf.length &&
      expectedBuf.length > 0 &&
      timingSafeEqual(expectedBuf, providedBuf)
    );
  });
}
