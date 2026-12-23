// La cuenta propia y sus bordes: cambiar la contraseña con sesión, retirar
// invitaciones, límites por IP, cookie con https y AUTH_SECRET ausente.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import * as passwords from '../../src/core/auth/password.js';
import { SECURE_SESSION_COOKIE } from '../../src/core/auth/session-token.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { agentSession } from '../helpers/agent-session.js';
import { cleanupTenants, createOwnerPrisma } from '../db/helpers.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './helpers.js';

vi.mock('../../src/core/auth/password.js', async (original) => {
  const real = await original<typeof passwords>();
  return { ...real, hashPassword: vi.fn(real.hashPassword) };
});

describe('Cuenta propia y límites (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  const tenants: string[] = [];
  const emails: string[] = [];
  let tenantId: string;
  let ventas: string;
  let duenoRole: string;
  let dueno: { id: string; email: string; password: string };
  let cookie: string;

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    tenantId = (await createTenant(owner, 'Cuenta')).id;
    tenants.push(tenantId);
    ventas = await templateRoleId(owner, 'ventas');
    duenoRole = await templateRoleId(owner, 'dueno');
    dueno = await person(duenoRole);
    cookie = await sessionCookie(dueno.id);
  });
  afterAll(async () => {
    await cleanupTenants(tenants, emails);
    await owner?.$disconnect();
    await app?.close();
  });

  async function person(roleId: string) {
    const m = await createMember(owner, tenantId, roleId, 'clave-actual-1');
    emails.push(m.email);
    return m;
  }
  const http = () => webClient(app);
  const asOwner = (r: request.Test) => r.set('Cookie', cookie).set('X-Tenant-Id', tenantId);
  const login = (email: string, password: string, ip?: string) => http().post('/auth/login').send({ email, password, ip });
  const change = (session: string, currentPassword: string, newPassword: string, ip = '203.0.113.5') =>
    http().post('/me/password').set('Cookie', session).send({ currentPassword, newPassword, ip });
  const invite = async (roleId = ventas) => {
    const email = `cta-${Date.now()}-${emails.length}@example.com`;
    emails.push(email);
    const res = await asOwner(http().post('/users/invitations')).send({ email, roleId }).expect(201);
    return { ...(res.body as { id: string; email: string }), token: new URL((res.body as { link: string }).link).searchParams.get('token')! };
  };

  it('POST /me/password cambia la contraseña, cierra las demás sesiones y da la versión para renovar la actual', async () => {
    const m = await person(ventas);
    const session = await sessionCookie(m.id);
    const wrong = await change(session, 'no-es-esta', 'clave-nueva-1');
    expect([wrong.status, wrong.body.error.code]).toEqual([422, 'CURRENT_PASSWORD_INVALID']);
    await change(session, m.password, 'corta').expect(422);
    await http().get('/me').set('Cookie', session).expect(200);
    const ok = await change(session, m.password, 'clave-nueva-1').expect(200);
    expect(ok.body).toEqual({ ok: true, sessionVersion: 2 });
    await http().get('/me').set('Cookie', session).expect(401);
    await http().get('/me').set('Cookie', await sessionCookie(m.id, { sv: 2 })).expect(200);
    await login(m.email, 'clave-nueva-1', '203.0.113.6').expect(200);
    const events = await owner.auditEvent.findMany({ where: { tenantId, userId: m.id, action: 'usuarios.cambiar_contrasena' } });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain('clave-');
  });

  it('POST /me/password: sin sesión 401, con la clave del plugin 403, y comparte el límite con el acceso', async () => {
    await http().post('/me/password').send({ currentPassword: 'a', newPassword: 'clave-nueva-1' }).expect(401);
    const m = await person(ventas);
    const session = await sessionCookie(m.id);
    const { headers } = await agentSession(owner, m, tenantId);
    await http().post('/me/password').set(headers).send({ currentPassword: m.password, newPassword: 'clave-nueva-1' }).expect(403);
    for (let i = 0; i < 3; i++) await change(session, `mal-${i}`, 'clave-nueva-1', '203.0.113.7').expect(422);
    for (let i = 0; i < 2; i++) await login(m.email, `mal-${i}`, '203.0.113.7').expect(401);
    const blocked = await change(session, m.password, 'clave-nueva-1', '203.0.113.7');
    expect([blocked.status, blocked.body.error.code]).toEqual([429, 'RATE_LIMITED']);
  });

  it('dos cambios de contraseña a la vez: solo vale uno', async () => {
    const m = await person(ventas);
    const session = await sessionCookie(m.id);
    const both = await Promise.all([change(session, m.password, 'clave-nueva-a'), change(session, m.password, 'clave-nueva-b')]);
    expect(both.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await owner.user.findUniqueOrThrow({ where: { id: m.id } })).sessionVersion).toBe(2);
  });

  it('M1: el enlace de recuperación no se pide para uno mismo', async () => {
    const res = await asOwner(http().post(`/users/${dueno.id}/password-reset`)).send();
    expect([res.status, res.body.error.code]).toEqual([422, 'CANNOT_MODIFY_SELF']);
  });

  it('DELETE /users/invitations/:id retira una pendiente, y nunca la de un rol superior', async () => {
    const inv = await invite();
    await asOwner(http().delete(`/users/invitations/${inv.id}`)).expect(200, { ok: true });
    const used = await http().post('/auth/invitations/accept').send({ token: inv.token, password: 'clave-nueva-1' });
    expect(used.body.error.code).toBe('INVITATION_USED');
    await asOwner(http().delete(`/users/invitations/${inv.id}`)).expect(404);
    await asOwner(http().delete('/users/invitations/no-es-uuid')).expect(404);
    expect(await owner.auditEvent.count({ where: { tenantId, action: 'usuarios.retirar_invitacion', entityId: inv.id, userId: dueno.id } })).toBe(1);

    const perms = await owner.permission.findMany({ where: { key: { in: ['usuarios.gestionar', 'usuarios.ver'] } } });
    const role = await owner.role.create({ data: { tenantId, key: 'gestor', name: 'Gestor', permissions: { create: perms.map((p) => ({ permissionId: p.id })) } } });
    const gestor = await person(role.id);
    const session = await sessionCookie(gestor.id);
    const top = await invite(duenoRole);
    const res = await http().delete(`/users/invitations/${top.id}`).set('Cookie', session);
    expect([res.status, res.body.error.code]).toEqual([403, 'ROLE_ABOVE_ACTOR']);
    // Reinvitar con un rol menor también la anularía.
    const again = await http().post('/users/invitations').set('Cookie', session).send({ email: top.email, roleId: role.id });
    expect([again.status, again.body.error.code]).toEqual([403, 'ROLE_ABOVE_ACTOR']);
    expect((await owner.invitation.findUniqueOrThrow({ where: { id: top.id } })).revokedAt).toBeNull();
  });

  it('M2 y M3: no hay dos roles con el mismo nombre, y una invitación caducada no impide archivar', async () => {
    const make = async (name: string) => (await asOwner(http().post('/roles')).send({ name, permissions: ['catalogo.ver'] }).expect(201)).body.id as string;
    const [a, b] = [await make('Almacén'), await make('Tienda')];
    const dup = await asOwner(http().patch(`/roles/${b}`)).send({ name: 'ALMACÉN' });
    expect([dup.status, dup.body.error.code]).toEqual([409, 'ROLE_EXISTS']);
    await asOwner(http().patch(`/roles/${b}`)).send({ name: 'TIENDA' }).expect(200);

    const inv = await invite(a);
    const inUse = await asOwner(http().delete(`/roles/${a}`));
    expect([inUse.status, inUse.body.error.code]).toEqual([409, 'ROLE_IN_USE']);
    await owner.invitation.update({ where: { id: inv.id }, data: { expiresAt: new Date(Date.now() - 86_400_000) } });
    expect((await http().get(`/auth/invitations/${inv.token}`).expect(200)).body).toMatchObject({ expired: true, used: false });
    const late = await http().post('/auth/invitations/accept').send({ token: inv.token, password: 'clave-nueva-1' });
    expect([late.status, late.body.error.code]).toEqual([422, 'INVITATION_EXPIRED']);
    await asOwner(http().delete(`/roles/${a}`)).expect(200);
  });

  it('M5: un token que no vale se rechaza sin calcular la contraseña', async () => {
    const used = await invite();
    await http().post('/auth/invitations/accept').send({ token: used.token, password: 'clave-nueva-1' }).expect(200);
    vi.mocked(passwords.hashPassword).mockClear();
    const token = 'x'.repeat(43);
    await http().post('/auth/password-reset/confirm').send({ token, password: 'clave-nueva-1' }).expect(422);
    await http().post('/auth/invitations/accept').send({ token, password: 'clave-nueva-1' }).expect(404);
    await http().post('/auth/invitations/accept').send({ token: used.token, password: 'clave-nueva-1' }).expect(422);
    expect(passwords.hashPassword).not.toHaveBeenCalled();
  });

  it('M5: muchos correos desde una IP pública acaban en 429; sin IP fiable ese contador no se aplica', async () => {
    const spray = async (ip: string | undefined, label: string) => {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) {
        const part = await Promise.all(Array.from({ length: 10 }, (_, j) => login(`${label}-${i}-${j}@example.com`, 'mal', ip)));
        statuses.push(...part.map((r) => r.status));
      }
      return statuses.filter((s) => s === 429).length;
    };
    expect(await spray('203.0.113.99', 'pub')).toBe(10);
    await login(dueno.email, dueno.password, '203.0.113.98').expect(200);
    for (const [ip, label] of [[undefined, 'sin'], ['127.0.0.1', 'loc'], ['172.18.0.3', 'red']] as const) expect(await spray(ip, label)).toBe(0);
  }, 120_000);

  it('con la web en https solo vale la cookie __Secure-', async () => {
    const before = process.env.WEB_ORIGIN;
    process.env.WEB_ORIGIN = 'https://web.test';
    try {
      const secure = await sessionCookie(dueno.id, { name: SECURE_SESSION_COOKIE });
      await http().get('/me').set('Cookie', secure).expect(200);
      await http().get('/me').set('Cookie', cookie).expect(401);
      await http().get('/me').set('Cookie', cookie.replace('authjs', '__Secure-authjs')).expect(401);
    } finally {
      process.env.WEB_ORIGIN = before;
    }
    await http().get('/me').set('Cookie', await sessionCookie(dueno.id, { name: SECURE_SESSION_COOKIE })).expect(401);
  });

  it('sin AUTH_SECRET, o con uno corto, ninguna sesión entra y la respuesta no lo cuenta', async () => {
    const before = process.env.AUTH_SECRET as string;
    try {
      for (const secret of [undefined, '', 'corto']) {
        if (secret === undefined) delete process.env.AUTH_SECRET;
        else process.env.AUTH_SECRET = secret;
        const forged = await sessionCookie(dueno.id, { secret: secret || 'x' });
        for (const c of [cookie, forged]) {
          const res = await http().get('/me').set('Cookie', c);
          expect(res.status).toBe(500);
          expect(JSON.stringify(res.body)).not.toMatch(/AUTH_SECRET/);
        }
      }
    } finally {
      process.env.AUTH_SECRET = before;
    }
    await http().get('/me').set('Cookie', cookie).expect(200);
  });
});
