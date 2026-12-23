// Solo para tests unitarios: TenantDb sobre una base en memoria, sin RLS. El
// aislamiento de verdad se prueba en los e2e, conectados como chismoso_api.
import type { TenantTx } from './prisma.service.js';
import type { TenantDb } from './tenant-db.js';

export const TENANT = '11111111-1111-4111-8111-111111111111';
export const PERSON = '22222222-2222-4222-8222-222222222222';
export const WHO = { tenantId: TENANT, userId: PERSON };
/** La misma persona con los permisos dados, como la deja una ruta. */
export const viewer = (...permissions: string[]) => ({ ...WHO, permissions: new Set(permissions) });

export function fakeTenantDb(client: unknown, tenantIds: string[] = [TENANT]): TenantDb {
  const db: Pick<TenantDb, 'run' | 'runAcross' | 'activeTenantIds' | 'describe'> = {
    run: async (_tenantId, fn) => fn(client as TenantTx),
    runAcross: async (fn) => fn(client as TenantTx, async () => undefined),
    activeTenantIds: async () => tenantIds,
    describe: () => undefined,
  };
  return db as TenantDb;
}
