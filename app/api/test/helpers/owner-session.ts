import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createMember, seedTestDb, sessionCookie, templateRoleId } from '../auth/helpers.js';
import { cleanupUsers, createOwnerPrisma } from '../db/helpers.js';

/**
 * Persona con el rol Dueño en la empresa principal, para los e2e del chat, los planes,
 * el cerebro y el resumen. Los datos personales de prueba llevan `user.id`.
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
