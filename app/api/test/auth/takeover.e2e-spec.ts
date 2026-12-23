// Ningún enlace ni invitación sobrevive a un cambio que lo convierta en una forma
// de tomar una cuenta con más permisos, tampoco si las peticiones se cruzan; y lo
// que cambia una cuenta y su auditoría van juntos. Conectado como chismoso_api.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuditService } from '../../src/core/audit/audit.service.js';
import { AuthService } from '../../src/core/auth/auth.service.js';
import { IamService } from '../../src/core/iam/iam.service.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { cleanupTenants, createOwnerPrisma } from '../db/helpers.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './helpers.js';

const ROUNDS = 12;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MANAGER = ['usuarios.ver', 'usuarios.gestionar', 'roles.ver', 'roles.gestionar', 'catalogo.ver'];

describe('Toma de cuentas por enlaces e invitaciones (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  const tenants: string[] = [];
  const emails: string[] = [];
  let tenantId: string;
  let duenoRole: string;
  let gestorRole: string;
  let lectorRole: string;
  let dueno: { id: string; email: string };
  let gestor: { id: string; email: string };
  const cookies = new Map<string, string>();
  let n = 0;

  async function roleWith(keys: string[], name = `rol-${++n}`) {
    const perms = await owner.permission.findMany({ where: { key: { in: keys } } });
    return (await owner.role.create({ data: { tenantId, key: name, name, permissions: { create: perms.map((p) => ({ permissionId: p.id })) } } })).id;
  }
  async function person(roleId: string) {
    const m = await createMember(owner, tenantId, roleId);
    emails.push(m.email);
    cookies.set(m.id, await sessionCookie(m.id));
    return m;
  }
  const newEmail = () => {
    const email = `inv-${Date.now()}-${++n}@example.com`;
    emails.push(email);
    return email;
  };

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    tenantId = (await createTenant(owner, 'Toma')).id;
    tenants.push(tenantId);
    duenoRole = await templateRoleId(owner, 'dueno');
    gestorRole = await roleWith(MANAGER);
    lectorRole = await roleWith(['catalogo.ver']);
    dueno = await person(duenoRole);
    gestor = await person(gestorRole);
  });
  afterEach(() => void vi.restoreAllMocks());
  afterAll(async () => {
    await cleanupTenants(tenants, emails);
    await owner?.$disconnect();
    await app?.close();
  });

  const http = () => webClient(app);
  const as = (u: { id: string }, r: request.Test) => r.set('Cookie', cookies.get(u.id)!).set('X-Tenant-Id', tenantId);
  const askLink = (by: { id: string }, id: string) => as(by, http().post(`/users/${id}/password-reset`)).send();
  const invite = (by: { id: string }, email: string, roleId: string) => as(by, http().post('/users/invitations')).send({ email, roleId });
  const patchUser = (by: { id: string }, id: string, body: object) => as(by, http().patch(`/users/${id}`)).send(body);
  const patchRole = (by: { id: string }, id: string, body: object) => as(by, http().patch(`/roles/${id}`)).send(body);
  const tokenOf = (res: request.Response) => new URL((res.body as { link: string }).link).searchParams.get('token')!;
  const useLink = async (token: string) => (await http().post('/auth/password-reset/confirm').send({ token, password: 'clave-tomada-1' })).status;
  const accept = async (token: string) => (await http().post('/auth/invitations/accept').send({ token, name: 'X', password: 'clave-nueva-1' })).status;
  const live = (where: object) => owner.invitation.count({ where: { tenantId, acceptedAt: null, revokedAt: null, ...where } });

  it('C1a: un enlace pedido a la vez que un ascenso a Dueño nunca sirve después', async () => {
    let taken = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const victim = await person(lectorRole);
      const [link, up] = await Promise.all([askLink(gestor, victim.id), patchUser(dueno, victim.id, { roleId: duenoRole })]);
      expect(up.status).toBe(200);
      if (link.status === 201 && (await useLink(tokenOf(link))) === 200) taken++;
    }
    expect(taken).toBe(0);
  });

  it('C1a: el ascenso que llega con el enlace creado y aún sin confirmar también lo anula', async () => {
    const victim = await person(lectorRole);
    const auth = app.get(AuthService);
    const create = auth.createPasswordResetLink.bind(auth);
    vi.spyOn(auth, 'createPasswordResetLink').mockImplementationOnce(async (...args) => {
      const link = await create(...args);
      await sleep(500);
      return link;
    });
    const asking = askLink(gestor, victim.id).then((r) => r);
    await sleep(200);
    await patchUser(dueno, victim.id, { roleId: duenoRole }).expect(200);
    const link = await asking;
    expect(link.status).toBe(201);
    expect(await useLink(tokenOf(link))).toBe(422);
  });

  it('C1: la aceptación que llega a mitad de un cambio de rol espera, y no lo pisa ni se bloquean', async () => {
    const m = await person(lectorRole);
    await patchUser(dueno, m.id, { status: 'DESACTIVADO' }).expect(200);
    const token = tokenOf(await invite(gestor, m.email, lectorRole).expect(201));
    const iam = app.get(IamService, { strict: false }) as unknown as { revokeInvitations: (...a: unknown[]) => Promise<void> };
    const revoke = iam.revokeInvitations.bind(iam);
    vi.spyOn(iam, 'revokeInvitations').mockImplementationOnce(async (...args) => {
      await sleep(500);
      await revoke(...args);
    });
    const promoting = patchUser(dueno, m.id, { status: 'ACTIVO', roleId: duenoRole }).then((r) => r);
    await sleep(200);
    const accepted = await accept(token);
    expect([(await promoting).status, accepted]).toEqual([200, 422]);
    expect((await owner.membership.findFirstOrThrow({ where: { tenantId, userId: m.id } })).roleId).toBe(duenoRole);
  });

  it('C1a: quien pierde su rol a la vez que invita no deja una invitación viva', async () => {
    let alive = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const g = await person(gestorRole);
      const email = newEmail();
      const [, down] = await Promise.all([invite(g, email, lectorRole), patchUser(dueno, g.id, { roleId: lectorRole })]);
      expect(down.status).toBe(200);
      alive += await live({ email });
    }
    expect(alive).toBe(0);
  });

  it('C1b: ampliar un rol anula los enlaces de sus miembros y las invitaciones a ese rol, también si se cruzan', async () => {
    const role = await roleWith(['catalogo.ver']);
    const victim = await person(role);
    const link = await askLink(gestor, victim.id);
    const inv = await invite(gestor, newEmail(), role);
    await patchRole(dueno, role, { name: 'Solo cambia el nombre' }).expect(200);
    expect(await live({ roleId: role })).toBe(1);
    await patchRole(dueno, role, { permissions: ['catalogo.ver', 'ia.configurar'] }).expect(200);
    expect(await useLink(tokenOf(link))).toBe(422);
    expect(await accept(tokenOf(inv))).toBe(422);

    let taken = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const r = await roleWith(['catalogo.ver']);
      const v = await person(r);
      const [l, k] = await Promise.all([askLink(gestor, v.id), invite(gestor, newEmail(), r), patchRole(dueno, r, { permissions: ['catalogo.ver', 'ia.configurar'] })]);
      if (l.status === 201 && (await useLink(tokenOf(l))) === 200) taken++;
      if (k.status === 201 && (await accept(tokenOf(k))) === 200) taken++;
    }
    expect(taken).toBe(0);
  });

  it('C1: aceptar una invitación a la vez que se cambia a esa persona no pisa el rol nuevo', async () => {
    let overwritten = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const m = await person(lectorRole);
      await patchUser(dueno, m.id, { status: 'DESACTIVADO' }).expect(200);
      const inv = await invite(gestor, m.email, lectorRole).expect(201);
      const [, up] = await Promise.all([accept(tokenOf(inv)), patchUser(dueno, m.id, { status: 'ACTIVO', roleId: duenoRole })]);
      expect(up.status).toBe(200);
      if ((await owner.membership.findFirstOrThrow({ where: { tenantId, userId: m.id } })).roleId !== duenoRole) overwritten++;
    }
    expect(overwritten).toBe(0);
  });

  it('I1: desactivar o cambiar de rol a un gestor anula sus invitaciones y enlaces, y no los de otros', async () => {
    for (const change of [{ status: 'DESACTIVADO' }, { roleId: lectorRole }]) {
      const g = await person(gestorRole);
      const [a, b] = [await person(lectorRole), await person(lectorRole)];
      const [mine, others] = [await askLink(g, a.id).expect(201), await askLink(dueno, b.id).expect(201)];
      const inv = await invite(g, newEmail(), lectorRole).expect(201);
      const kept = await invite(dueno, newEmail(), lectorRole).expect(201);
      await patchUser(dueno, g.id, change).expect(200);
      expect(await useLink(tokenOf(mine))).toBe(422);
      expect(await accept(tokenOf(inv))).toBe(422);
      expect(await useLink(tokenOf(others))).toBe(200);
      expect(await accept(tokenOf(kept))).toBe(200);
    }
  });

  it('I1: quitar permisos a un rol anula lo que dejaron preparado sus miembros', async () => {
    const role = await roleWith(MANAGER);
    const g = await person(role);
    const target = await person(lectorRole);
    const link = await askLink(g, target.id).expect(201);
    const inv = await invite(g, newEmail(), lectorRole).expect(201);
    await patchRole(dueno, role, { permissions: ['catalogo.ver'] }).expect(200);
    expect(await useLink(tokenOf(link))).toBe(422);
    expect(await accept(tokenOf(inv))).toBe(422);
  });

  it('I2: si la auditoría falla, aceptar, cambiar la contraseña y cerrar sesión no cambian nada', async () => {
    const m = await person(lectorRole);
    const link = tokenOf(await askLink(dueno, m.id).expect(201));
    const email = newEmail();
    const inv = tokenOf(await invite(dueno, email, lectorRole).expect(201));
    const before = await owner.user.findUniqueOrThrow({ where: { id: m.id } });
    vi.spyOn(app.get(AuditService), 'record').mockRejectedValue(new Error('auditoría caída'));
    expect(await useLink(link)).toBe(500);
    expect(await accept(inv)).toBe(500);
    expect((await as(m, http().post('/auth/logout')).send()).status).toBe(500);
    expect(await owner.user.findUniqueOrThrow({ where: { id: m.id } })).toEqual(before);
    expect(await owner.user.count({ where: { email } })).toBe(0);
    vi.restoreAllMocks();
    await as(m, http().get('/me')).expect(200);
    expect(await useLink(link)).toBe(200);
    expect(await accept(inv)).toBe(200);
  });

  it('M4: invitar a la vez al mismo correo deja una sola invitación viva', async () => {
    const email = newEmail();
    const all = await Promise.all(Array.from({ length: 6 }, () => invite(dueno, email, lectorRole)));
    expect(all.map((r) => r.status)).toEqual(Array(6).fill(201));
    expect(await live({ email })).toBe(1);
  });

  it('un token usado dos veces a la vez sirve una sola', async () => {
    const m = await person(lectorRole);
    const link = tokenOf(await askLink(dueno, m.id).expect(201));
    const inv = tokenOf(await invite(dueno, newEmail(), lectorRole).expect(201));
    const resets = await Promise.all([1, 2, 3].map(() => useLink(link)));
    const accepts = await Promise.all([1, 2, 3].map(() => accept(inv)));
    for (const statuses of [resets, accepts]) {
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.filter((s) => s === 422)).toHaveLength(2);
    }
  });
});
