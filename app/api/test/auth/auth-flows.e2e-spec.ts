// Entrar, límite de intentos, cerrar sesión, recuperar la contraseña, invitar,
// roles y permisos. Los enlaces solo salen en la respuesta a quien gestiona
// usuarios: ni en los registros, ni en la auditoría, ni en claro en la base.
import { Logger, type INestApplication } from '@nestjs/common';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { PERMISSION_KEYS, PERMISSION_REGISTRY } from '../../src/core/auth/permission-registry.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { cleanupTenants, createOwnerPrisma, createPg } from '../db/helpers.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './helpers.js';

describe('Sesión, invitaciones y roles (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  const tenants: string[] = [];
  const emails: string[] = [];
  let tenantId: string;
  let dueno: { id: string; email: string; password: string };
  let cookie: string;
  const logged: string[] = [];

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));
    }
    tenantId = (await createTenant(owner, 'Flujos')).id;
    tenants.push(tenantId);
    dueno = await createMember(owner, tenantId, await templateRoleId(owner, 'dueno'), 'clave-del-dueno-1');
    emails.push(dueno.email);
    cookie = await sessionCookie(dueno.id);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await cleanupTenants(tenants, emails);
    await owner?.$disconnect();
    await app?.close();
  });

  const http = () => webClient(app);
  const login = (email: string, password: string, ip = '10.0.0.1') => http().post('/auth/login').send({ email, password, ip });
  const asOwner = (r: request.Test) => r.set('Cookie', cookie).set('X-Tenant-Id', tenantId);
  const member = async (role: 'dueno' | 'compras' | 'ventas' | 'solo-lectura', password?: string) => {
    const m = await createMember(owner, tenantId, await templateRoleId(owner, role), password);
    emails.push(m.email);
    return m;
  };
  const tokenOf = (link: string) => new URL(link).searchParams.get('token')!;
  const expectSecretUnseen = async (secret: string) => {
    expect(logged.join('\n')).not.toContain(secret);
    const events = await owner.auditEvent.findMany({ where: { tenantId } });
    expect(JSON.stringify(events)).not.toContain(secret);
  };

  it('la contraseña correcta da acceso (con sus empresas); si falla, el mensaje no dice si el correo existe', async () => {
    const ok = await login(dueno.email.toUpperCase(), dueno.password).expect(200);
    expect(ok.body.user).toEqual({ id: dueno.id, email: dueno.email, name: expect.any(String), sessionVersion: 1 });
    expect(ok.body.tenants).toEqual([expect.objectContaining({ tenantId, roleKey: 'dueno' })]);
    const off = await member('ventas');
    await owner.user.update({ where: { id: off.id }, data: { status: 'DESACTIVADO' } });
    const wrong = await login(dueno.email, 'incorrecta').expect(401);
    const nobody = await login('nadie@example.com', 'incorrecta').expect(401);
    const disabled = await login(off.email, off.password).expect(401);
    expect(nobody.body).toEqual(wrong.body);
    expect(disabled.body).toEqual(wrong.body);
  });

  it('REQ-096: 5 intentos fallidos bloquean el sexto (429), también si llegan a la vez', async () => {
    for (let i = 0; i < 5; i++) await login(dueno.email, `mal-${i}`, '10.9.9.9').expect(401);
    const sixth = await login(dueno.email, dueno.password, '10.9.9.9');
    expect([sixth.status, sixth.body.error.code]).toEqual([429, 'RATE_LIMITED']);
    await login(dueno.email, dueno.password, '10.9.9.8').expect(200);
    const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => login('nadie2@example.com', `mal-${i}`, '10.9.9.7')));
    expect(burst.filter((r) => r.status === 401)).toHaveLength(5);
    expect(burst.filter((r) => r.status === 429)).toHaveLength(7);
  });

  it('REQ-096: cerrar sesión la invalida, y queda auditado', async () => {
    const m = await member('ventas');
    const session = await sessionCookie(m.id);
    await http().get('/me').set('Cookie', session).expect(200);
    await http().post('/auth/logout').set('Cookie', session).expect(200, { ok: true });
    await http().get('/me').set('Cookie', session).expect(401);
    const again = await login(m.email, m.password, '10.3.3.3').expect(200);
    expect(again.body.user.sessionVersion).toBe(2);
    await http().get('/me').set('Cookie', await sessionCookie(m.id, { sv: 2 })).expect(200);
    expect(await owner.auditEvent.count({ where: { tenantId, action: 'sesion.cerrar', userId: m.id } })).toBe(1);
  });

  it('REQ-096: el enlace de recuperación cambia la contraseña, invalida la sesión, no se reutiliza y caduca', async () => {
    const m = await member('ventas', 'clave-vieja-1');
    const before = await sessionCookie(m.id);
    const created = await asOwner(http().post(`/users/${m.id}/password-reset`)).expect(201);
    expect(created.body).toEqual({ link: expect.stringMatching(/^http:\/\/web\.test\/recuperar\/confirmar\?token=/), expiresAt: expect.any(String) });
    const token = tokenOf(created.body.link);
    const stored = await owner.passwordResetToken.findMany({ where: { userId: m.id } });
    expect(stored).toHaveLength(1);
    expect(stored[0].tokenHash).not.toContain(token);
    expect(Math.abs(stored[0].expiresAt.getTime() - Date.parse(created.body.expiresAt))).toBeLessThan(5000);
    await expectSecretUnseen(token);
    expect(await owner.auditEvent.count({ where: { tenantId, action: 'usuarios.enlace_recuperacion', entityId: m.id, userId: dueno.id } })).toBe(1);

    await http().post('/auth/password-reset/confirm').send({ token, password: 'corta' }).expect(422);
    await http().post('/auth/password-reset/confirm').send({ token, password: 'clave-nueva-1' }).expect(200);
    await http().get('/me').set('Cookie', before).expect(401);
    await login(m.email, 'clave-nueva-1', '10.1.1.1').expect(200);
    await login(m.email, 'clave-vieja-1', '10.1.1.1').expect(401);
    const reuse = await http().post('/auth/password-reset/confirm').send({ token, password: 'otra-clave-1' });
    expect([reuse.status, reuse.body.error.code]).toEqual([422, 'RESET_TOKEN_INVALID']);
    expect(await owner.auditEvent.count({ where: { tenantId, action: 'usuarios.cambiar_contrasena', userId: m.id } })).toBe(1);

    const second = await asOwner(http().post(`/users/${m.id}/password-reset`)).expect(201);
    const pg = await createPg('owner');
    await pg.query(`UPDATE password_reset_token SET expires_at = now() - interval '1 day' WHERE user_id = $1 AND used_at IS NULL`, [m.id]);
    await pg.end();
    await http().post('/auth/password-reset/confirm').send({ token: tokenOf(second.body.link), password: 'otra-clave-2' }).expect(422);
  });

  it('pedir la recuperación responde igual exista o no el correo, no anula un enlace vigente y avisa a quien gestiona', async () => {
    const m = await member('ventas', 'clave-vieja-2');
    const link = (await asOwner(http().post(`/users/${m.id}/password-reset`)).expect(201)).body.link as string;
    const real = await http().post('/auth/password-reset').send({ email: m.email }).expect(202);
    const fake = await http().post('/auth/password-reset').send({ email: 'nadie@example.com' }).expect(202);
    expect(real.body).toEqual({ ok: true });
    expect(fake.body).toEqual(real.body);
    const requests = () => owner.auditEvent.count({ where: { tenantId, action: 'usuarios.pedir_recuperacion', entityId: m.id } });
    await vi.waitFor(async () => expect(await requests()).toBe(1), { timeout: 5000 });
    for (let i = 0; i < 6; i++) await http().post('/auth/password-reset').send({ email: m.email }).expect(202);
    await new Promise((r) => setTimeout(r, 300));
    expect(await requests()).toBeLessThanOrEqual(3);
    await http().post('/auth/password-reset/confirm').send({ token: tokenOf(link), password: 'clave-nueva-2' }).expect(200);
  });

  it('desactivar a una persona corta su sesión y no revive al reactivarla', async () => {
    const m = await member('ventas');
    const session = await sessionCookie(m.id);
    await asOwner(http().patch(`/users/${m.id}`)).send({ status: 'DESACTIVADO' }).expect(200);
    await http().get('/me').set('Cookie', session).expect(401);
    const res = await asOwner(http().post(`/users/${m.id}/password-reset`)).send();
    expect([res.status, res.body.error.code]).toEqual([409, 'MEMBER_NOT_ACTIVE']);
    await asOwner(http().patch(`/users/${m.id}`)).send({ status: 'ACTIVO' }).expect(200);
    await http().get('/me').set('Cookie', session).expect(401);
  });

  it('la vista previa de invitación rechaza tokens que no existen (404)', async () => {
    await http().get('/auth/invitations/corto').expect(404);
    await http().get(`/auth/invitations/${'x'.repeat(300)}`).expect(404);
    await http().get(`/auth/invitations/${'x'.repeat(43)}`).expect(404);
  });

  it('invitar -> aceptar crea la persona con su rol; el enlace es de un uso; quitar el permiso surte efecto al momento', async () => {
    const soloLectura = await templateRoleId(owner, 'solo-lectura');
    const email = `invitado-${Date.now()}@example.com`;
    emails.push(email);
    const inv = await asOwner(http().post('/users/invitations')).send({ email, roleId: soloLectura }).expect(201);
    expect(inv.body).toMatchObject({ email, roleId: soloLectura, link: expect.stringMatching(/^http:\/\/web\.test\/invitacion\?token=/) });
    const token = tokenOf(inv.body.link);
    await expectSecretUnseen(token);
    const list = await asOwner(http().get('/users')).expect(200);
    expect(list.body.invitations).toEqual([expect.objectContaining({ email })]);
    expect(JSON.stringify(list.body)).not.toContain('link');
    expect((await owner.invitation.findUniqueOrThrow({ where: { id: inv.body.id } })).tokenHash).not.toContain(token);

    const preview = await http().get(`/auth/invitations/${token}`).expect(200);
    expect(preview.body).toMatchObject({ email, expired: false, used: false, userExists: false });
    const noPassword = await http().post('/auth/invitations/accept').send({ token, name: 'Invitada' });
    expect([noPassword.status, noPassword.body.error.code]).toEqual([422, 'PASSWORD_REQUIRED']);
    const accepted = await http().post('/auth/invitations/accept').send({ token, name: 'Invitada', password: 'clave-invitada-1' }).expect(200);
    expect(accepted.body).toEqual({ tenantId, userCreated: true });
    const reuse = await http().post('/auth/invitations/accept').send({ token, name: 'X', password: 'clave-invitada-2' });
    expect(reuse.body.error.code).toBe('INVITATION_USED');

    const userId = (await login(email, 'clave-invitada-1', '10.2.2.2').expect(200)).body.user.id as string;
    const session = await sessionCookie(userId);
    const compras = await templateRoleId(owner, 'compras');
    const changed = await asOwner(http().patch(`/users/${userId}`)).send({ roleId: compras }).expect(200);
    expect(changed.body).toMatchObject({ roleId: compras, roleName: 'Compras' });
    const me = await http().get('/me').set('Cookie', session).expect(200);
    expect(me.body.role.key).toBe('compras');
    expect(me.body.permissions).toContain('catalogo.editar');
    expect(me.body.permissions).not.toContain('usuarios.gestionar');
    const own = await asOwner(http().patch(`/users/${dueno.id}`)).send({ status: 'DESACTIVADO' });
    expect(own.body.error.code).toBe('CANNOT_MODIFY_SELF');
  });

  it('una invitación pendiente deja de valer si después se cambia a esa persona', async () => {
    const m = await member('ventas');
    await asOwner(http().patch(`/users/${m.id}`)).send({ status: 'DESACTIVADO' }).expect(200);
    const inv = await asOwner(http().post('/users/invitations')).send({ email: m.email, roleId: await templateRoleId(owner, 'compras') }).expect(201);
    await asOwner(http().patch(`/users/${m.id}`)).send({ status: 'ACTIVO' }).expect(200);
    const res = await http().post('/auth/invitations/accept').send({ token: tokenOf(inv.body.link) });
    expect([res.status, res.body.error.code]).toEqual([422, 'INVITATION_USED']);
  });

  it('REQ-097: los roles plantilla no se editan ni se archivan; un rol propio sí', async () => {
    const compras = await templateRoleId(owner, 'compras');
    const edit = await asOwner(http().patch(`/roles/${compras}`)).send({ name: 'Cambiado' });
    expect([edit.status, edit.body.error.code]).toEqual([422, 'ROLE_TEMPLATE_READONLY']);
    await asOwner(http().delete(`/roles/${compras}`)).expect(422);
    const created = await asOwner(http().post('/roles')).send({ name: 'Almacén', permissions: ['catalogo.ver', 'tasas.ver'] }).expect(201);
    expect(created.body).toMatchObject({ key: 'almacen', isTemplate: false, permissions: ['catalogo.ver', 'tasas.ver'] });
    await asOwner(http().post('/roles')).send({ name: 'Otro', permissions: ['no.existe'] }).expect(422);
    const updated = await asOwner(http().patch(`/roles/${created.body.id}`)).send({ name: 'Almacén central', permissions: ['catalogo.editar'] }).expect(200);
    expect(updated.body).toMatchObject({ name: 'Almacén central', permissions: ['catalogo.editar'] });
    const roles = await asOwner(http().get('/roles')).expect(200);
    expect(roles.body.filter((r: { isTemplate: boolean }) => r.isTemplate).map((r: { key: string }) => r.key).sort()).toEqual(['compras', 'dueno', 'solo-lectura', 'ventas']);
    await asOwner(http().delete(`/roles/${created.body.id}`)).expect(200);
    const after = await asOwner(http().get('/roles')).expect(200);
    expect(after.body.map((r: { id: string }) => r.id)).not.toContain(created.body.id);
  });

  it('GET /permissions coincide con el registro de permisos y con la tabla permission', async () => {
    const res = await asOwner(http().get('/permissions')).expect(200);
    expect(res.body).toEqual(PERMISSION_REGISTRY.map((p) => ({ key: p.key, description: p.description, risk: p.risk })));
    // test.permiso es un fixture que deja test/db/hardening.e2e-spec.ts en la base de test.
    const table = await owner.permission.findMany({ where: { archivedAt: null, key: { not: 'test.permiso' } }, select: { key: true } });
    expect(table.map((p) => p.key).sort()).toEqual([...PERMISSION_KEYS].sort());
  });
});
