// Una lectura en marcha y su dueño. La fila de scrape_run dice qué se lee; su tarea
// (background_task, `collection:<id>`), si ya empezó, quién la pidió, cuántas veces se
// intentó y, con `updatedAt`, el último latido del trabajador que la lleva.
import type { Who } from '../../core/context/identity.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';

export const TASK_TYPE = 'collection';
export const taskKey = (runId: string) => `${TASK_TYPE}:${runId}`;
export const runIdOf = (key: string) => key.slice(TASK_TYPE.length + 1);

export interface ActiveRun extends Who {
  id: string;
  channelId: string;
  channelName: string;
  competitorId: string | null;
  /** Moneda del canal, para los precios que no la dicen. */
  currency: string | null;
  strategyId: string | null;
  /** Sitio que ocupa mientras lee. */
  site: string;
  baseUrl: string;
  startedAt: Date;
  /** Día de Cuba en que empezó este intento: el de los precios que vea. */
  day: string;
  /** Número de intento. Si otro trabajador la retoma cambia, y este ya no puede escribir. */
  attempt: number;
}

/** Otro la cerró o la retomó: ya no se puede escribir nada. */
export class RunLostError extends Error {
  readonly code = 'RUN_LOST';
}

/** Bloquea la lectura hasta el final de la transacción, si sigue siendo de este intento. */
export async function lockRun(tx: TenantTx, run: Pick<ActiveRun, 'id' | 'attempt'>): Promise<void> {
  const rows = await tx.$queryRaw<unknown[]>`SELECT 1 FROM scrape_run WHERE id = ${run.id}::uuid AND status = 'EN_CURSO' FOR UPDATE`;
  const mine = rows.length > 0 && (await tx.backgroundTask.count({ where: { idempotencyKey: taskKey(run.id), status: 'RUNNING', attempts: run.attempt } }));
  if (!mine) throw new RunLostError();
}
