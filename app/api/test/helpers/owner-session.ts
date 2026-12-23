import type { ExecutionContext, INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthGuard } from '../../src/core/auth/auth.guard.js';
import type { CtxRequest } from '../../src/core/context/request-context.js';
import type { App } from 'supertest/types.js';
import { createMember, seedTestDb, sessionCookie, templateRoleId } from '../auth/helpers.js';
import { cleanupUsers, createOwnerPrisma } from '../db/helpers.js';

/**
 * Persona con el rol Dueño en la empresa principal, para los e2e de las rutas
 * anteriores a S2-B: llevan el permiso provisional de dueño hasta S2-D.
 */
export async function ownerSession() {
  seedTestDb();
  const owner = await createOwnerPrisma();
  try {
    const tenant = await owner.tenant.findFirstOrThrow({ where: { isPrincipal: true, archivedAt: null }, orderBy: { createdAt: 'asc' } });
    const user = await createMember(owner, tenant.id, await templateRoleId(owner, 'dueno'));
    const cookie = await sessionCookie(user.id);
    return {
      user,
      tenantId: tenant.id,
      cookie,
      /** Como `request(app.getHttpServer())`, con la sesión del dueño puesta. */
      http: (app: INestApplication<App>) => request.agent(app.getHttpServer()).set('Cookie', cookie),
      cleanup: () => cleanupUsers([user.id]),
    };
  } finally {
    await owner.$disconnect();
  }
}

/**
 * Hoy el plugin no entra en las rutas provisionales. Los e2e que prueban lo que hacen
 * con él sus servicios simulan aquí el acceso que tendrá con S2-D y S5.
 */
export function letPluginIntoProvisionalRoutes(): void {
  const original = Reflect.get(AuthGuard.prototype, 'canActivate') as (this: AuthGuard, context: ExecutionContext) => Promise<boolean>;
  vi.spyOn(AuthGuard.prototype, 'canActivate').mockImplementation(async function (this: AuthGuard, context) {
    const allowed = await original.call(this, context);
    const req = context.switchToHttp().getRequest<CtxRequest>();
    if (req.client === 'plugin' && req.ctx) req.ctx.ownerOfPrincipal = true;
    return allowed;
  });
}
