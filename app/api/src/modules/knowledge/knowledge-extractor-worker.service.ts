import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { KnowledgeLedger } from './knowledge.ledger.js';

// Solo en el proceso worker (como MailSyncWorkerService): ingiere al ledger
// lo nuevo y lo proyecta al cerebro cada 30 s (DEC-067).
@Injectable()
export class KnowledgeExtractorWorker {
  private readonly logger = new Logger(KnowledgeExtractorWorker.name);
  private running = false;

  constructor(private readonly ledger: KnowledgeLedger) {}

  @Cron(CronExpression.EVERY_30_SECONDS)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.ledger.tick();
      if (result.ingested || result.failed) this.logger.log(`cerebro: ${JSON.stringify(result)}`);
    } catch (err) {
      this.logger.error(`extractor del cerebro: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
