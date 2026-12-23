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
