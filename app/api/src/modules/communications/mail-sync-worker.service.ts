import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { MailSyncService } from './mail-sync.service.js';

// Solo en el proceso worker (como EnrichmentWorkerService): sincroniza la
// bandeja de Gmail cada 5 minutos (DEC-048).
@Injectable()
export class MailSyncWorkerService {
  private readonly logger = new Logger(MailSyncWorkerService.name);
  private running = false;

  constructor(private readonly mailSync: MailSyncService) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.mailSync.sync();
      if (result.status !== 'COMPLETED') this.logger.log(`mail sync: ${JSON.stringify(result)}`);
    } catch (err) {
      this.logger.error(`mail sync worker: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
