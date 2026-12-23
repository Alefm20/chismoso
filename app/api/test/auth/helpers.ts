// Utilidades de acceso: la API real (AppModule) contra la base de pruebas con el
// rol de runtime chismoso_api (sin BYPASSRLS), personas de prueba creadas con el
// rol dueño y cookies de sesión cifradas como las emite Auth.js en la web.
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { setBodyLimits } from '../../src/body-limits.js';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import request from 'supertest';
import { encode } from '@auth/core/jwt';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { hashPassword } from '../../src/core/auth/password.js';
import { SESSION_COOKIE } from '../../src/core/auth/session-token.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { migrateTestDb, testDbMigrateUrl, testDbUrl } from '../db/helpers.js';

export const webKey = () => process.env.WEB_CLIENT_KEY as string;
export const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;

/** Peticiones como las hace la web: con su clave de cliente. */
export const webClient = (app: INestApplication<App>) => request.agent(app.getHttpServer()).set('x-client-key', webKey());

/** `customize` sustituye proveedores (p. ej. el proceso de Claude). */
export async function bootApi(customize: (b: TestingModuleBuilder) => TestingModuleBuilder = (b) => b): Promise<INestApplication<App>> {
  seedTestDb();
  process.env.DATABASE_URL = testDbUrl();
  const moduleRef = await customize(Test.createTestingModule({ imports: [AppModule] })).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
  setBodyLimits(app as unknown as NestExpressApplication);
  // Escuchando de verdad: supertest no abre el servidor en cada petición simultánea.
  await app.listen(0, '127.0.0.1');
  return app;
}

export function seedTestDb(): void {
  migrateTestDb();
  // Permisos y roles plantilla (idempotente).
  execSync('npm run db:seed', {
    stdio: 'ignore',
    env: {
      ...process.env,
      DATABASE_URL: testDbMigrateUrl(),
      SEED_OWNER_EMAIL: 'dueno-test@example.com',
      SEED_OWNER_PASSWORD: 'solo-para-tests',
    },
  });
}

export async function sessionCookie(userId: string, opts: { secret?: string; maxAge?: number; v?: number; sv?: number; name?: string } = {}) {
  const name = opts.name ?? SESSION_COOKIE;
  const token = await encode({
    token: { userId, v: opts.v ?? 1, sv: opts.sv ?? 1 },
    secret: opts.secret ?? (process.env.AUTH_SECRET as string),
    salt: name,
    ...(opts.maxAge !== undefined ? { maxAge: opts.maxAge } : {}),
  });
  return `${name}=${token}`;
}

export async function templateRoleId(owner: PrismaClient, key: 'dueno' | 'compras' | 'ventas' | 'solo-lectura') {
  const role = await owner.role.findFirstOrThrow({ where: { tenantId: null, key } });
  return role.id;
}

export async function createTenant(owner: PrismaClient, label: string) {
  return owner.tenant.create({ data: { name: `Empresa ${label}`, slug: `s2b-${label.toLowerCase()}-${randomUUID().slice(0, 8)}` } });
}

/** Usuario activo con contraseña y membresía ACTIVO en `tenantId` con `roleId`. */
export async function createMember(owner: PrismaClient, tenantId: string, roleId: string, password = 'clave-de-prueba-1') {
  const email = `s2b-${randomUUID().slice(0, 8)}@example.com`;
  const user = await owner.user.create({ data: { email, name: `Usuario ${email}`, passwordHash: await hashPassword(password), status: 'ACTIVO' } });
  await owner.membership.create({ data: { tenantId, userId: user.id, roleId, status: 'ACTIVO' } });
  return { ...user, password };
}

/** Rol propio sin ningún permiso (para los 403). */
export async function createEmptyRole(owner: PrismaClient, tenantId: string) {
  return owner.role.create({ data: { tenantId, key: `vacio-${randomUUID().slice(0, 6)}`, name: 'Sin permisos' } });
}
