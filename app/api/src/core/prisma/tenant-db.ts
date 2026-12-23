import { Injectable } from '@nestjs/common';
import { PrismaService, type TenantTx } from './prisma.service.js';

/** Acceso a datos de negocio: siempre con la empresa fijada y RLS activo. */
@Injectable()
export class TenantDb {
  constructor(private readonly prisma: PrismaService) {}

  run<T>(tenantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    return this.prisma.withTenant(tenantId, fn);
  }
}

/**
 * Empresa de la transacción (`TenantDb.run`); fuera de ella, la principal. Es el
 * mismo valor con el que la base rellena `tenant_id`.
 */
export async function currentTenantId(db: Pick<TenantTx, '$queryRaw'>): Promise<string> {
  const [row] = await db.$queryRaw<{ id: string | null }[]>`SELECT public.app_default_tenant_id() AS id`;
  if (!row?.id) throw new Error('No hay empresa en la transacción ni empresa principal');
  return row.id;
}
