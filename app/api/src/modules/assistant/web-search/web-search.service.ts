import { Injectable } from '@nestjs/common';
import { TenantDb } from '../../../core/prisma/tenant-db.js';
import { SystemSettingsService } from '../../../core/system-settings/system-settings.service.js';
import { WEB_SEARCH_COUNT } from '../../../core/tasks/tasks.service.js';
import { DEFAULT_TZ, todayIn } from '../../fx/exchange-rate.service.js';

export interface WebSearchAnswer {
  allowed: boolean;
  /** Las de hoy, con esta si se ha permitido. */
  used: number;
  limit: number;
}

/** Búsquedas en Internet de cada empresa al día (hora de Cuba), del chat y de segundo plano juntas. */
@Injectable()
export class WebSearchService {
  constructor(
    private readonly db: TenantDb,
    private readonly settings: SystemSettingsService,
  ) {}

  /**
   * Cuenta una búsqueda antes de hacerla. Mirar y sumar es una sola sentencia: dos a la
   * vez esperan por la misma fila y no pasan del límite. La fila (`attempts` = usadas)
   * nace terminada: no es una tarea y ningún trabajador la recoge.
   */
  async take(tenantId: string, now = new Date()): Promise<WebSearchAnswer> {
    const limit = (await this.settings.get(tenantId)).budgets.searchesPerDay;
    const key = `${WEB_SEARCH_COUNT}:${todayIn(DEFAULT_TZ, now)}`;
    return this.db.run(tenantId, async (tx) => {
      const [row] = await tx.$queryRaw<{ attempts: number }[]>`
        INSERT INTO background_task AS t
          (id, tenant_id, type, "idempotencyKey", status, attempts, "maxAttempts", executor, "createdAt", "updatedAt", "finishedAt")
        SELECT gen_random_uuid()::text, ${tenantId}::uuid, ${WEB_SEARCH_COUNT}, ${key}, 'COMPLETED', 1, ${limit}::int, 'CLAUDE_CODE',
               now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC'
        WHERE ${limit}::int > 0
        ON CONFLICT (tenant_id, "idempotencyKey") DO UPDATE
          SET attempts = t.attempts + 1, "maxAttempts" = EXCLUDED."maxAttempts", "updatedAt" = EXCLUDED."updatedAt"
          WHERE t.attempts < EXCLUDED."maxAttempts"
        RETURNING t.attempts`;
      if (row) return { allowed: true, used: row.attempts, limit };
      const today = await tx.backgroundTask.findFirst({ where: { idempotencyKey: key }, select: { attempts: true } });
      return { allowed: false, used: today?.attempts ?? 0, limit };
    });
  }
}
