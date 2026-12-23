import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { OfferResearchService } from './offer-research.service.js';

// Solo en el proceso worker. No programa investigaciones: solo procesa las
// que la persona (o el asistente, con aceptación) encoló.
@Injectable()
export class OfferResearchWorkerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(OfferResearchWorkerService.name);
  private running = false;

  constructor(private readonly research: OfferResearchService) {}

  async onApplicationBootstrap() {
    try {
      await this.research.failStale();
    } catch (err) {
      this.logger.error(`offer research worker (stale): ${(err as Error).message}`);
    }
  }

  @Cron(CronExpression.EVERY_10_SECONDS)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.research.processPending();
    } catch (err) {
      this.logger.error(`offer research worker: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
