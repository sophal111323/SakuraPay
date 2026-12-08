import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.module';

export type IdempotencyAcquisitionResult<T> =
  | { readonly mode: 'ACQUIRED'; readonly recordId: string }
  | { readonly mode: 'REPLAY'; readonly status: number; readonly body: T };

const LOCK_TTL_MS = 90_000; // 90s in-flight lock comfortably above worst-case provider timeout
const RETENTION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export function computeCanonicalRequestHash(payload: unknown): string {
  const canonicalJson = JSON.stringify(payload, (_key, value: unknown) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(value as Record<string, unknown>).sort()) {
        sorted[k] = (value as Record<string, unknown>)[k];
      }
      return sorted;
    }
    return value;
  });
  return createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
}

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async acquireOrReplay<T>(params: {
    merchantId: string;
    endpoint: string;
    idempotencyKey: string;
    canonicalPayload: unknown;
  }): Promise<IdempotencyAcquisitionResult<T>> {
    const normalizedKey = params.idempotencyKey.trim();
    const requestHash = computeCanonicalRequestHash(params.canonicalPayload);
    const now = new Date();
    const lockedUntil = new Date(now.getTime() + LOCK_TTL_MS);
    const expiresAt = new Date(now.getTime() + RETENTION_TTL_MS);

    const existing = await this.prisma.idempotencyKey.findUnique({
      where: {
        merchantId_endpoint_idempotencyKey: {
          merchantId: params.merchantId,
          endpoint: params.endpoint,
          idempotencyKey: normalizedKey,
        },
      },
    });

    if (existing && existing.expiresAt.getTime() > now.getTime()) {
      if (existing.requestHash !== requestHash) {
        throw new ConflictException({
          success: false,
          error: {
            code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
            message:
              'Idempotency-Key has already been used with different request parameters',
          },
        });
      }

      if (existing.responseBody !== null && existing.responseStatus !== null) {
        return {
          mode: 'REPLAY',
          status: existing.responseStatus,
          body: existing.responseBody as T,
        };
      }

      if (existing.lockedUntil.getTime() > now.getTime()) {
        throw new ConflictException({
          success: false,
          error: {
            code: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
            message:
              'An identical request with this Idempotency-Key is currently being processed',
          },
        });
      }

      // Expired stale lock without response: reclaim lock without mutating primary key id
      const reclaimed = await this.prisma.idempotencyKey.updateMany({
        where: {
          id: existing.id,
          lockedUntil: existing.lockedUntil,
          responseStatus: null,
        },
        data: { lockedUntil, expiresAt },
      });
      if (reclaimed.count !== 1) throw new ConflictException('An identical payment request is already being processed');
      return { mode: 'ACQUIRED', recordId: existing.id };
    }

    if (existing) {
      await this.prisma.idempotencyKey.deleteMany({ where: { id: existing.id, expiresAt: { lte: now } } });
    }

    try {
      const created = await this.prisma.idempotencyKey.create({
        data: {
          merchantId: params.merchantId,
          endpoint: params.endpoint,
          idempotencyKey: normalizedKey,
          requestHash,
          lockedUntil,
          expiresAt,
        },
      });
      return { mode: 'ACQUIRED', recordId: created.id };
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException({
          success: false,
          error: {
            code: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
            message:
              'Concurrent request detected for the same Idempotency-Key',
          },
        });
      }
      throw err;
    }
  }

  async complete(
    recordId: string,
    status: number,
    responseBody: Prisma.InputJsonValue,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.idempotencyKey.update({
      where: { id: recordId },
      data: {
        responseStatus: status,
        responseBody,
        lockedUntil: new Date(0),
      },
    });
  }

  async releaseLock(recordId: string): Promise<void> {
    await this.prisma.idempotencyKey
      .delete({ where: { id: recordId } })
      .catch(() => undefined);
  }
}
