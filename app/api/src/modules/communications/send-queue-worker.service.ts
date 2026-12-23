import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SendQueueService } from './send-queue.service.js';

// Solo en el proceso worker (como MailSyncWorkerService): cada minuto toma los
// envíos encolados vencidos, revalida todo y los envía (B1-S3, REQ-095 AC5).
@Injectable()
export class SendQueueWorkerService {
  private readonly logger = new Logger(SendQueueWorkerService.name);
  private running = false;

  constructor(private readonly queue: SendQueueService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.queue.processDue();
      if (r.sent + r.requeued + r.cancelled + r.retried + r.unknown > 0) this.logger.log(`send queue: ${JSON.stringify(r)}`);
      // Intentos de resultado desconocido: buscar su Message-ID en Enviados.
      const c = await this.queue.reconcilePending();
      if (c.reconciled > 0) this.logger.log(`send reconcile: ${JSON.stringify(c)}`);
    } catch (err) {
      this.logger.error(`send queue worker: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
