import { randomUUID } from 'node:crypto';
import { Injectable, Optional, type OnModuleInit } from '@nestjs/common';
import { Subject } from 'rxjs';
import { PlanSignals } from './plan-signals.service.js';

// Eventos del plan para el streaming (S6). Se emiten en memoria y, con PlanSignals,
// se reenvían por NOTIFY al otro proceso: lo que hace el worker llega a la API al
// momento, sin esperar al sondeo de la BD (que sigue de respaldo).
export interface PlanEvent {
  /** De quién es el plan: decide a quién se le enseña y no sale al navegador. */
  tenantId: string;
  userId: string | null;
  planId: string;
  stepOrder?: number;
  type: 'plan.status' | 'step.status' | 'step.action' | 'wave.coordinated';
  status: string;
  /** Con step.action: la tool en curso, o null si ya no hay. */
  action?: string | null;
}

@Injectable()
export class PlanEventsService implements OnModuleInit {
  private readonly subject = new Subject<PlanEvent>();
  readonly events$ = this.subject.asObservable();
  private readonly origin = randomUUID();

  constructor(@Optional() private readonly signals?: PlanSignals) {}

  onModuleInit() {
    this.signals?.listen('plan_event', (raw) => {
      let msg: { origin?: string; event?: PlanEvent };
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (msg.origin === this.origin || !msg.event?.planId || !msg.event.tenantId) return;
      this.subject.next(msg.event);
    });
  }

  emit(event: PlanEvent) {
    this.subject.next(event);
    if (this.signals) void this.signals.notify('plan_event', JSON.stringify({ origin: this.origin, event }));
  }
}
