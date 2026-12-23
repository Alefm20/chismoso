import { Injectable, Logger, Optional, type OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PlanOrchestrator } from './plan-orchestrator.service.js';
import { PlanProcesses } from '../plans/plan-processes.js';
import { PlanSignals } from '../plans/plan-signals.service.js';

// Solo en el proceso worker; mismo patrón y guardas que AgentRunnerWorker.
// tick() lanza los pasos y vuelve: no espera a que acaben los `claude -p`.
@Injectable()
export class PlanOrchestratorWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(PlanOrchestratorWorker.name);
  private running = false;

  constructor(
    private readonly orchestrator: PlanOrchestrator,
    @Optional() private readonly processes?: PlanProcesses,
    @Optional() private readonly signals?: PlanSignals,
  ) {}

  async onApplicationBootstrap() {
    // RISK-024: la API avisa al cancelar y aquí se matan al instante sus claude -p.
    if (this.processes && this.signals) {
      const processes = this.processes;
      this.signals.listen('plan_cancel', (planId) => {
        if (planId) processes.abortPlan(planId);
      });
    }
    this.running = true;
    try {
      await this.orchestrator.recover();
    } catch (err) {
      this.logger.error(`plan orchestrator (recover): ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.orchestrator.tick();
    } catch (err) {
      this.logger.error(`plan orchestrator: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
