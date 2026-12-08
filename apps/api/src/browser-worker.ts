import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';

/**
 * Dedicated Playwright Browser Monitoring Worker Entrypoint.
 * Operates independently from the main NestJS HTTP API process (`node dist/browser-worker.js`).
 */
async function bootstrapBrowserWorker(): Promise<void> {
  process.env.SAKURAPAY_BROWSER_WORKER = 'true';

  const appContext = await NestFactory.createApplicationContext(AppModule, {
    bufferLogs: true,
  });

  const logger = appContext.get(Logger);
  appContext.useLogger(logger);
  appContext.enableShutdownHooks();

  logger.log('SakuraPay independent Playwright browser monitoring worker initialized');
}

void bootstrapBrowserWorker();
