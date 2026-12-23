import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../../generated/prisma/client.js';

/** Rol sin BYPASSRLS creado en la migración *_roles_y_permisos_bd. */
export const APP_DB_ROLE = 'chismoso_app';

/** Cliente de la transacción que reciben `withTenant` y `TenantDb.run`. */
export type TenantTx = Prisma.TransactionClient;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(config: ConfigService) {
    super({
      adapter: new PrismaPg({
        connectionString: config.getOrThrow<string>('DATABASE_URL'),
      }),
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  /**
   * Ejecuta `fn` con Row Level Security de la empresa: abre una transacción,
   * cambia al rol de la app (sin BYPASSRLS, aunque la conexión sea del dueño) y
   * fija `app.tenant_id` solo para esa transacción.
   */
  async withTenant<T>(tenantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    if (!UUID_RE.test(tenantId)) throw new Error('withTenant: tenantId no es un uuid válido');
    return this.withAppRole(async (tx) => {
      await this.setTenant(tx, tenantId);
      return fn(tx);
    });
  }

  /**
   * Transacción con el rol de la app y sin empresa, para lo que una persona hace con
   * su cuenta. Antes de tocar datos de una empresa hay que fijarla (`setTenant`).
   */
  async withAppRole<T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    return this.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_DB_ROLE}`);
      return fn(tx);
    });
  }

  async setTenant(tx: TenantTx, tenantId: string): Promise<void> {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
