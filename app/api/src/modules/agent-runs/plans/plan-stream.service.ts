import { Injectable, Logger } from '@nestjs/common';
import { Observable } from 'rxjs';
import { visiblePlans, type Viewer } from '../../../core/context/identity.js';
import { TenantDb } from '../../../core/prisma/tenant-db.js';
import { PlanEventsService, type PlanEvent } from './plan-events.service.js';

type PlanChange = Omit<PlanEvent, 'tenantId' | 'userId'>;
export interface PlanStreamEvent extends PlanChange {
  at: string;
}

export const PLAN_POLL_MS = 2000;
const LIVE = ['PROPOSED', 'APPROVED', 'RUNNING'];
const isTerminal = (status: string) => !LIVE.includes(status);

interface Snap {
  status: string;
  steps: Map<number, string>;
  actions: Map<number, string | null>;
}
interface Row {
  id: string;
  status: string;
  steps: { order: number; status: string; currentAction?: string | null }[];
}

// El orquestador corre en el worker (otro proceso): el Subject local solo ve lo
// que pasa en este proceso, así que el estado real se sondea en la BD y se
// compara con lo último emitido; el Subject local se funde para ir más rápido.
@Injectable()
export class PlanStreamService {
  private readonly logger = new Logger(PlanStreamService.name);

  constructor(
    private readonly db: TenantDb,
    private readonly events: PlanEventsService,
  ) {}

  /** Solo los planes que `viewer` puede ver: por la memoria llegan los de todas las empresas. */
  stream(viewer: Viewer, planId?: string, pollMs = PLAN_POLL_MS): Observable<PlanStreamEvent> {
    const mine = visiblePlans(viewer);
    return new Observable<PlanStreamEvent>((sub) => {
      const snaps = new Map<string, Snap>();
      const buffered: PlanChange[] = [];
      let ready = false;
      let busy = false;
      let closed = false;

      const emit = (e: PlanChange) => {
        if (!closed) sub.next({ ...e, at: new Date().toISOString() });
      };
      const finish = () => {
        if (closed) return;
        closed = true;
        sub.complete();
      };
      const apply = (e: PlanChange) => {
        const snap = snaps.get(e.planId);
        if (!snap) return;
        if (e.type === 'plan.status') snap.status = e.status;
        else if (e.type === 'step.status' && e.stepOrder !== undefined) snap.steps.set(e.stepOrder, e.status);
        else if (e.type === 'step.action' && e.stepOrder !== undefined) snap.actions.set(e.stepOrder, e.action ?? null);
      };

      const local = this.events.events$.subscribe(({ tenantId, userId, ...e }) => {
        if (tenantId !== viewer.tenantId || ('userId' in mine && userId !== mine.userId)) return;
        if (planId && e.planId !== planId) return;
        emit(e);
        if (ready) apply(e);
        else buffered.push(e);
        if (planId && e.type === 'plan.status' && isTerminal(e.status)) finish();
      });

      // Compara una fila de la BD con lo ya emitido; `silent` fija la base sin emitir.
      const diff = (row: Row, silent: boolean) => {
        const prev = snaps.get(row.id);
        const next: Snap = {
          status: row.status,
          steps: new Map(row.steps.map((s) => [s.order, s.status])),
          actions: new Map(row.steps.map((s) => [s.order, s.status === 'RUNNING' ? (s.currentAction ?? null) : null])),
        };
        snaps.set(row.id, next);
        if (silent) return;
        if (!prev || prev.status !== row.status) emit({ planId: row.id, type: 'plan.status', status: row.status });
        for (const [order, status] of next.steps) {
          if (prev && prev.steps.get(order) !== status) emit({ planId: row.id, stepOrder: order, type: 'step.status', status });
        }
        for (const [order, action] of next.actions) {
          if (prev && (prev.actions?.get(order) ?? null) !== action) emit({ planId: row.id, stepOrder: order, type: 'step.action', status: next.steps.get(order) ?? '', action });
        }
      };

      const fetchRows = async (): Promise<Row[]> => {
        const include = { steps: { select: { order: true, status: true, currentAction: true } } };
        return this.db.run(viewer.tenantId, async (tx) => {
          if (planId) {
            const row = await tx.agentPlan.findFirst({ where: { id: planId, ...mine }, include });
            return row ? [row] : [];
          }
          const tracked = [...snaps.keys()];
          const live = await tx.agentPlan.findMany({ where: { status: { in: LIVE as never }, ...mine }, include });
          const followed = tracked.length ? await tx.agentPlan.findMany({ where: { id: { in: tracked }, ...mine }, include }) : [];
          return [...new Map([...live, ...followed].map((r) => [r.id, r])).values()];
        });
      };

      const tick = async (silent: boolean) => {
        if (busy || closed) return;
        busy = true;
        try {
          const rows = await fetchRows();
          if (closed) return;
          for (const row of rows) {
            diff(row, silent);
            if (!silent && !planId && isTerminal(row.status)) snaps.delete(row.id);
          }
          if (planId && (!rows[0] || isTerminal(rows[0].status))) finish();
        } catch (err) {
          this.logger.warn(`sondeo del stream de planes: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          busy = false;
        }
      };

      void tick(true).then(() => {
        ready = true;
        for (const e of buffered.splice(0)) apply(e);
        // Un plan ya terminal al conectar: se informa su estado y se cierra.
        if (planId && !closed) {
          const snap = snaps.get(planId);
          if (snap && isTerminal(snap.status)) {
            emit({ planId, type: 'plan.status', status: snap.status });
            finish();
          }
        }
      });
      const timer = setInterval(() => void tick(false), pollMs);
      return () => {
        closed = true;
        clearInterval(timer);
        local.unsubscribe();
      };
    });
  }
}
