import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';

/**
 * Dedicated BullMQ Background Worker Process Entrypoint.
 * Can be run standalone via PM2/Docker in production (`node dist/worker.js`)
 * without exposing an HTTP port.
 */
async function bootstrapWorker(): Promise<void> {
  const appContext = await NestFactory.createApplicationContext(AppModule, {
    bufferLogs: true,
  });

  const logger = appContext.get(Logger);
  appContext.useLogger(logger);
  appContext.enableShutdownHooks();

  logger.log('SakuraPay BullMQ background worker process initialized');
}

void bootstrapWorker();
