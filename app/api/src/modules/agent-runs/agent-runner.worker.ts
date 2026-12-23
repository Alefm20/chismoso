import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AgentRunsService } from './agent-runs.service.js';

// Solo en el proceso worker (como EnrichmentWorkerService). DEC-088.
@Injectable()
export class AgentRunnerWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(AgentRunnerWorker.name);
  private running = false;

  constructor(private readonly runs: AgentRunsService) {}

  async onApplicationBootstrap() {
    this.running = true;
    try {
      await this.runs.recover();
    } catch (err) {
      this.logger.error(`agent runner (recover): ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.runs.tick();
    } catch (err) {
      this.logger.error(`agent runner: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
