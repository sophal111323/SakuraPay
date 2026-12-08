import { Global, Injectable, Module } from '@nestjs/common';
import { AuditActorType, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';

export interface CreateAuditLogInput {
  readonly merchantId?: string | null;
  readonly actorUserId?: string | null;
  readonly actorAdminId?: string | null;
  readonly actorType: AuditActorType;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  readonly metadata?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    input: CreateAuditLogInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditLog.create({
      data: {
        merchantId: input.merchantId ?? null,
        actorUserId: input.actorUserId ?? null,
        actorAdminId: input.actorAdminId ?? null,
        actorType: input.actorType,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        ipAddress: input.ipAddress ? input.ipAddress.slice(0, 64) : null,
        userAgent: input.userAgent ? input.userAgent.slice(0, 512) : null,
        metadata: input.metadata ?? {},
      },
    });
  }
}

@Global()
@Module({
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
