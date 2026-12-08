import { Module } from '@nestjs/common';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { AbaResponseParserService } from './aba-response-parser.service';
import { BrowserMonitorWorkerService } from './browser-monitor-worker.service';
import { MonitoringQueueService } from './monitoring-queue.service';
import { PaymentVerificationService } from './payment-verification.service';

@Module({
  imports: [WebhooksModule],
  providers: [
    AbaResponseParserService,
    MonitoringQueueService,
    PaymentVerificationService,
    BrowserMonitorWorkerService,
  ],
  exports: [
    AbaResponseParserService,
    MonitoringQueueService,
    PaymentVerificationService,
    BrowserMonitorWorkerService,
  ],
})
export class MonitoringModule {}
