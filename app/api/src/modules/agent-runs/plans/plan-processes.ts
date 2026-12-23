import { Injectable } from '@nestjs/common';

// Procesos `claude -p` en curso de este proceso, por plan y paso, para poder abortarlos.
@Injectable()
export class PlanProcesses {
  private readonly byStep = new Map<string, { tenantId: string; planId: string; controller: AbortController }>();

  private readonly coordinators = new Map<string, { tenantId: string; controller: AbortController }>();

  register(tenantId: string, planId: string, stepId: string, controller: AbortController) {
    this.byStep.set(stepId, { tenantId, planId, controller });
  }

  release(stepId: string) {
    this.byStep.delete(stepId);
  }

  abortStep(stepId: string) {
    this.byStep.get(stepId)?.controller.abort();
  }

  abortPlan(planId: string) {
    for (const p of this.byStep.values()) if (p.planId === planId) p.controller.abort();
    this.coordinators.get(planId)?.controller.abort();
  }

  /** Parada de emergencia de una empresa: aborta sus pasos y coordinadores; el motivo permite reanudar. */
  abortTenant(tenantId: string, reason = 'kill_switch') {
    for (const p of [...this.byStep.values(), ...this.coordinators.values()]) if (p.tenantId === tenantId) p.controller.abort(reason);
  }

  registerCoordinator(tenantId: string, planId: string, controller: AbortController) {
    this.coordinators.set(planId, { tenantId, controller });
  }

  releaseCoordinator(planId: string) {
    this.coordinators.delete(planId);
  }

  stepIds() {
    return [...this.byStep.keys()];
  }
}
