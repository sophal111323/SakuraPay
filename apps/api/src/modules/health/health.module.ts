import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Injectable,
  Module,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { ReadinessReport } from '@sakurapay/shared';
import { PrismaService } from '../../common/prisma/prisma.module';
import { RedisService } from '../../common/redis/redis.module';

export interface LivenessReport {
  readonly service: string;
  readonly status: 'alive';
  readonly timestamp: string;
  readonly uptimeSeconds: number;
}

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  getLiveness(): LivenessReport {
    return {
      service: 'sakurapay-api',
      status: 'alive',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }

  async getReadiness(): Promise<ReadinessReport> {
    const [database, redis, queues] = await Promise.all([
      this.prisma.checkHealth(),
      this.redis.checkRedisHealth(),
      this.redis.checkQueuesHealth(),
    ]);

    const allHealthy =
      database.status === 'up' &&
      redis.status === 'up' &&
      queues.status === 'up';

    return {
      service: 'sakurapay-api',
      status: allHealthy ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      dependencies: {
        database,
        redis,
        queues,
      },
    };
  }
}

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get('live')
  @ApiOperation({ summary: 'Process liveness probe' })
  @ApiResponse({ status: 200, description: 'API process is responsive' })
  getLive(): LivenessReport {
    return this.healthService.getLiveness();
  }

  @Get('ready')
  @ApiOperation({
    summary: 'Infrastructure readiness probe (PostgreSQL, Redis, BullMQ)',
  })
  @ApiResponse({ status: 200, description: 'All dependencies are healthy' })
  @ApiResponse({
    status: 503,
    description: 'One or more backing dependencies are unavailable',
  })
  async getReady(): Promise<ReadinessReport> {
    const report = await this.healthService.getReadiness();
    if (report.status !== 'healthy') {
      throw new HttpException(
        {
          success: false,
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Infrastructure readiness check failed',
            details: report,
          },
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return report;
  }

  @Get()
  @ApiOperation({ summary: 'Gateway health summary' })
  async getSummary(): Promise<ReadinessReport> {
    return this.getReady();
  }
}

@Module({
  controllers: [HealthController],
  providers: [HealthService],
  exports: [HealthService],
})
export class HealthModule {}
