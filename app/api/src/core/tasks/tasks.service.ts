import { Injectable } from '@nestjs/common';
import type { Viewer } from '../context/identity.js';
import { TenantDb } from '../prisma/tenant-db.js';
import type {
  BackgroundTaskExecutor,
  BackgroundTaskStatus,
} from '../../generated/prisma/enums.js';

export interface CreateBackgroundTaskInput {
  /** Persona por la que se hace; sin ella, la hace el sistema para la empresa. */
  userId?: string | null;
  type: string;
  idempotencyKey: string;
  executor: BackgroundTaskExecutor;
  maxAttempts?: number;
}

/** Filas que solo llevan la cuenta diaria de búsquedas en Internet (WebSearchService). */
export const WEB_SEARCH_COUNT = 'web-search';

// ENT-022: seguimiento a nivel de dominio de las tareas encoladas en
// pg-boss (JobsService), para que "Centro del agente" tenga algo que leer.
@Injectable()
export class TasksService {
  constructor(private readonly db: TenantDb) {}

  async create(tenantId: string, input: CreateBackgroundTaskInput) {
    return this.db.run(tenantId, (tx) => tx.backgroundTask.create({ data: input }));
  }

  async markStatus(
    tenantId: string,
    id: string,
    status: BackgroundTaskStatus,
    patch: { progress?: number; error?: string } = {},
  ) {
    return this.db.run(tenantId, (tx) =>
      tx.backgroundTask.update({
        where: { id },
        data: {
          status,
          ...patch,
          startedAt: status === 'RUNNING' ? new Date() : undefined,
          finishedAt:
            status === 'COMPLETED' || status === 'FAILED' || status === 'CANCELLED'
              ? new Date()
              : undefined,
        },
      }),
    );
  }

  async incrementAttempts(tenantId: string, id: string) {
    return this.db.run(tenantId, (tx) =>
      tx.backgroundTask.update({ where: { id }, data: { attempts: { increment: 1 } } }),
    );
  }

  /**
   * Las de toda la empresa. El error de una tarea de otra persona solo lo lee quien puede ver
   * sus ejecuciones (ia.configurar); el estado, todos.
   */
  async list(viewer: Viewer, status?: BackgroundTaskStatus) {
    const rows = await this.db.run(viewer.tenantId, (tx) =>
      tx.backgroundTask.findMany({ where: { type: { not: WEB_SEARCH_COUNT }, ...(status ? { status } : {}) }, orderBy: { createdAt: 'desc' } }),
    );
    const readable = (userId: string | null) => userId === null || userId === viewer.userId || viewer.permissions.has('ia.configurar');
    return rows.map((t) => (readable(t.userId) ? t : { ...t, error: null }));
  }
}
