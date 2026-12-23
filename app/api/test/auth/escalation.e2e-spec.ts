// Sin escalada de privilegios. Un gestor solo asigna roles
// dentro de sus propios permisos, no edita su propio rol, no toca a miembros
// con más permisos que él y nadie deja la empresa sin su último Dueño.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { PERMISSION_KEYS } from '../../src/core/auth/permission-registry.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { cleanupTenants, createOwnerPrisma } from '../db/helpers.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './helpers.js';

describe('Escalada de privilegios (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  const tenants: string[] = [];
  const emails: string[] = [];
  let tenantId: string;
  let duenoRole: string;
  let comprasRole: string;
  let dueno: { id: string; email: string };
  let gestor: { id: string; email: string };
  let gestorRole: string;
  let admin: { id: string; email: string };
  let target: { id: string; email: string };

  async function roleWith(name: string, keys: string[]) {
    const perms = await owner.permission.findMany({ where: { key: { in: keys } } });
    const role = await owner.role.create({
      data: { tenantId, key: `${name}-${Date.now()}`, name: `${name} ${Date.now()}`, permissions: { create: perms.map((p) => ({ permissionId: p.id })) } },
    });
    return role.id;
  }

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    tenantId = (await createTenant(owner, 'Escalada')).id;
    tenants.push(tenantId);
    duenoRole = await templateRoleId(owner, 'dueno');
    comprasRole = await templateRoleId(owner, 'compras');
    dueno = await createMember(owner, tenantId, duenoRole);
    // Gestor: puede gestionar usuarios y roles, pero no tiene todo (p. ej. ia.configurar).
    gestorRole = await roleWith('gestor', ['usuarios.ver', 'usuarios.gestionar', 'roles.ver', 'roles.gestionar', 'catalogo.ver']);
    gestor = await createMember(owner, tenantId, gestorRole);
    // Admin: rol propio con TODOS los permisos (no es la plantilla Dueño).
    admin = await createMember(owner, tenantId, await roleWith('admin', [...PERMISSION_KEYS]));
    target = await createMember(owner, tenantId, await roleWith('lector', ['catalogo.ver']));
    emails.push(dueno.email, gestor.email, admin.email, target.email);
    for (const u of [dueno, gestor, admin, target]) cookies.set(u.id, await sessionCookie(u.id));
  });

  afterAll(async () => {
    await cleanupTenants(tenants, emails);
    await owner?.$disconnect();
    await app?.close();
  });

  const cookies = new Map<string, string>();
  // Síncrono a propósito: un request.Test es thenable y un await lo enviaría sin body.
  const as = (user: { id: string }, r: request.Test) => r.set('Cookie', cookies.get(user.id)!).set('X-Tenant-Id', tenantId);
  const http = () => webClient(app);

  it('un gestor no puede invitar con un rol que tiene permisos que él no tiene (Dueño, Compras)', async () => {
    for (const roleId of [duenoRole, comprasRole]) {
      const res = await (as(gestor, http().post('/users/invitations'))).send({ email: `x-${Date.now()}@example.com`, roleId });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ROLE_ABOVE_ACTOR');
    }
  });

  it('un gestor no puede ascender a otro miembro a Dueño', async () => {
    const res = await (as(gestor, http().patch(`/users/${target.id}`))).send({ roleId: duenoRole });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ROLE_ABOVE_ACTOR');
  });

  it('un gestor no puede editar ni archivar su propio rol', async () => {
    const edit = await (as(gestor, http().patch(`/roles/${gestorRole}`))).send({ permissions: [...PERMISSION_KEYS] });
    expect(edit.status).toBe(403);
    expect(edit.body.error.code).toBe('OWN_ROLE');
    const del = await (as(gestor, http().delete(`/roles/${gestorRole}`))).send();
    expect(del.body.error.code).toBe('OWN_ROLE');
  });

  it('un gestor no puede crear ni editar un rol con permisos que él no tiene', async () => {
    const res = await (as(gestor, http().post('/roles'))).send({ name: 'Superpoderes', permissions: ['ia.configurar'] });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ROLE_ABOVE_ACTOR');
    const ok = await (as(gestor, http().post('/roles'))).send({ name: 'Solo catálogo', permissions: ['catalogo.ver'] }).expect(201);
    const up = await (as(gestor, http().patch(`/roles/${ok.body.id}`))).send({ permissions: ['catalogo.ver', 'ia.configurar'] });
    expect(up.body.error.code).toBe('ROLE_ABOVE_ACTOR');
  });

  it('un gestor no puede desactivar ni cambiar a un miembro con más permisos (el Dueño)', async () => {
    const res = await (as(gestor, http().patch(`/users/${dueno.id}`))).send({ status: 'DESACTIVADO' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('MEMBER_ABOVE_ACTOR');
  });

  it('nadie degrada ni desactiva al último Dueño activo (409 LAST_OWNER)', async () => {
    for (const body of [{ status: 'DESACTIVADO' }, { roleId: comprasRole }]) {
      const res = await (as(admin, http().patch(`/users/${dueno.id}`))).send(body);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('LAST_OWNER');
    }
  });

  it('dentro de sus permisos el gestor sí puede asignar roles', async () => {
    const lector = await owner.role.findFirstOrThrow({ where: { tenantId, key: { startsWith: 'lector' } } });
    await (as(gestor, http().patch(`/users/${target.id}`))).send({ roleId: lector.id }).expect(200);
  });

  it('un gestor no puede vaciar ni archivar un rol que tiene permisos que él no tiene', async () => {
    const admins = await owner.role.findFirstOrThrow({ where: { tenantId, key: { startsWith: 'admin' } } });
    const free = await roleWith('libre', ['ia.configurar']);
    const edit = await as(gestor, http().patch(`/roles/${admins.id}`)).send({ permissions: ['catalogo.ver'] });
    expect([edit.status, edit.body.error.code]).toEqual([403, 'ROLE_ABOVE_ACTOR']);
    const del = await as(gestor, http().delete(`/roles/${free}`)).send();
    expect([del.status, del.body.error.code]).toEqual([403, 'ROLE_ABOVE_ACTOR']);
  });

  it('un gestor no obtiene el enlace de recuperación de quien tiene más permisos', async () => {
    const res = await as(gestor, http().post(`/users/${dueno.id}/password-reset`)).send();
    expect([res.status, res.body.error.code]).toEqual([403, 'MEMBER_ABOVE_ACTOR']);
    expect(await owner.passwordResetToken.count({ where: { userId: dueno.id } })).toBe(0);
  });

  it('nadie obtiene el enlace de quien también pertenece a otra empresa, ni toca a quien es solo de otra', async () => {
    const other = (await createTenant(owner, 'Ajena')).id;
    tenants.push(other);
    const both = await createMember(owner, tenantId, comprasRole);
    await owner.membership.create({ data: { tenantId: other, userId: both.id, roleId: duenoRole, status: 'ACTIVO' } });
    const stranger = await createMember(owner, other, comprasRole);
    const foreignRole = await owner.role.create({ data: { tenantId: other, key: 'ajeno', name: 'Ajeno' } });
    emails.push(both.email, stranger.email);
    const res = await as(dueno, http().post(`/users/${both.id}/password-reset`)).send();
    expect([res.status, res.body.error.code]).toEqual([403, 'MEMBER_OF_OTHER_TENANT']);
    await as(dueno, http().post(`/users/${stranger.id}/password-reset`)).send().expect(404);
    await as(dueno, http().patch(`/users/${stranger.id}`)).send({ status: 'DESACTIVADO' }).expect(404);
    await as(dueno, http().patch(`/roles/${foreignRole.id}`)).send({ name: 'Mío' }).expect(404);
    await as(dueno, http().patch(`/users/${target.id}`)).send({ roleId: foreignRole.id }).expect(422);
  });

  it('dos Dueños que se degradan a la vez no dejan la empresa sin Dueño', async () => {
    const t = (await createTenant(owner, 'Carrera')).id;
    tenants.push(t);
    const [a, b] = [await createMember(owner, t, duenoRole), await createMember(owner, t, duenoRole)];
    emails.push(a.email, b.email);
    const demote = async (actor: { id: string }, victim: { id: string }) =>
      http().patch(`/users/${victim.id}`).set('Cookie', await sessionCookie(actor.id)).set('X-Tenant-Id', t).send({ roleId: comprasRole });
    const statuses = (await Promise.all([demote(a, b), demote(b, a)])).map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(await owner.membership.count({ where: { tenantId: t, roleId: duenoRole, status: 'ACTIVO' } })).toBe(1);
  });

  it('un enlace de recuperación pedido antes de un ascenso no sirve después', async () => {
    const m = await createMember(owner, tenantId, (await owner.role.findFirstOrThrow({ where: { tenantId, key: { startsWith: 'lector' } } })).id);
    emails.push(m.email);
    const { link } = (await as(gestor, http().post(`/users/${m.id}/password-reset`)).send().expect(201)).body as { link: string };
    await as(dueno, http().patch(`/users/${m.id}`)).send({ roleId: duenoRole }).expect(200);
    const token = new URL(link).searchParams.get('token');
    await http().post('/auth/password-reset/confirm').send({ token, password: 'clave-robada-1' }).expect(422);
  });
});
