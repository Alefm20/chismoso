import { Injectable } from '@nestjs/common';
import { writeScope, type AuditDraft } from '../context/request-context.js';
import { PrismaService, type TenantTx } from './prisma.service.js';

/**
 * Acceso a datos de negocio: siempre con la empresa fijada y RLS activo. Dentro
 * de una escritura auditada reutiliza la transacción del interceptor.
 */
@Injectable()
export class TenantDb {
  constructor(private readonly prisma: PrismaService) {}

  run<T>(tenantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    const scope = writeScope.getStore();
    if (scope && scope.tenantId === tenantId) return fn(scope.tx);
    return this.prisma.withTenant(tenantId, fn);
  }

  /**
   * Transacción de un trabajador que necesita contar en varias empresas (límites
   * globales): `use` fija cada empresa antes de leerla o escribirla, siempre con RLS.
   */
  runAcross<T>(fn: (tx: TenantTx, use: (tenantId: string) => Promise<void>) => Promise<T>): Promise<T> {
    return this.prisma.withAppRole((tx) => fn(tx, (tenantId) => this.prisma.setTenant(tx, tenantId)));
  }

  /** Empresas activas: los trabajadores las recorren y abren `run` en cada una. */
  async activeTenantIds(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`SELECT id FROM public.app_active_tenant_ids()`;
    return rows.map((r) => r.id);
  }

  /** Antes/después de la escritura en curso para su AuditEvent. */
  describe(draft: AuditDraft): void {
    const scope = writeScope.getStore();
    if (scope) Object.assign(scope.audit, draft);
  }
}
