import {
  Global,
  Injectable,
  Logger,
  Module,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { DependencyHealthCheck } from '@sakurapay/shared';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      log: [
        { emit: 'event', level: 'error' },
        { emit: 'event', level: 'warn' },
      ],
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Connected to PostgreSQL via Prisma');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    this.logger.log('Disconnected from PostgreSQL');
  }

  async checkHealth(): Promise<DependencyHealthCheck> {
    const start = performance.now();
    try {
      await this.$queryRaw`SELECT 1`;
      return {
        status: 'up',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
      };
    } catch {
      return {
        status: 'down',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        message: 'Database connectivity check failed',
      };
    }
  }
}

@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
