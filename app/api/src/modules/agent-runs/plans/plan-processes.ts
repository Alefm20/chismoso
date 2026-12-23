import { Injectable } from '@nestjs/common';

// Procesos `claude -p` en curso de este proceso, por plan y paso, para poder abortarlos.
@Injectable()
export class PlanProcesses {
  private readonly byStep = new Map<string, { planId: string; controller: AbortController }>();

  private readonly coordinators = new Map<string, AbortController>();

  register(planId: string, stepId: string, controller: AbortController) {
    this.byStep.set(stepId, { planId, controller });
  }

  release(stepId: string) {
    this.byStep.delete(stepId);
  }

  abortStep(stepId: string) {
    this.byStep.get(stepId)?.controller.abort();
  }

  abortPlan(planId: string) {
    for (const p of this.byStep.values()) if (p.planId === planId) p.controller.abort();
    this.coordinators.get(planId)?.abort();
  }

  /** Parada de emergencia: aborta todo (pasos y coordinadores); el motivo permite reanudar. */
  abortAll(reason = 'kill_switch') {
    for (const p of this.byStep.values()) p.controller.abort(reason);
    for (const c of this.coordinators.values()) c.abort(reason);
  }

  registerCoordinator(planId: string, controller: AbortController) {
    this.coordinators.set(planId, controller);
  }

  releaseCoordinator(planId: string) {
    this.coordinators.delete(planId);
  }

  stepIds() {
    return [...this.byStep.keys()];
  }
}
