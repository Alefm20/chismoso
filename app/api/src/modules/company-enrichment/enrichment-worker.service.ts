import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CompanyEnrichmentService } from './company-enrichment.service.js';

// Solo en el proceso worker (como DiscoveryWorkerService). No programa
// enriquecimientos (CON-009): solo procesa los que la persona encoló.
@Injectable()
export class EnrichmentWorkerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EnrichmentWorkerService.name);
  private running = false;

  constructor(private readonly enrichment: CompanyEnrichmentService) {}

  // Al arrancar, los RUNNING que dejó una caída se cierran como FAILED (en
  // cada tick, processPending cierra los que superan el umbral).
  async onApplicationBootstrap() {
    try {
      await this.enrichment.failOrphaned();
    } catch (err) {
      this.logger.error(`enrichment worker (stale): ${(err as Error).message}`);
    }
  }

  @Cron(CronExpression.EVERY_10_SECONDS)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.enrichment.processPending();
    } catch (err) {
      this.logger.error(`enrichment worker: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
