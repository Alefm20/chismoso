// REQ-098: cada escritura con éxito deja un
// AuditEvent con persona, origen y antes/después; una que falla no deja nada.
// GET /audit filtra y pagina, y no muestra eventos de otra empresa.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { cleanupTenants, createOwnerPrisma } from '../db/helpers.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './helpers.js';

describe('Auditoría automática (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  const tenants: string[] = [];
  const emails: string[] = [];
  let tenantId: string;
  let otherTenant: string;
  let dueno: { id: string; email: string };
  let cookie: string;

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    tenantId = (await createTenant(owner, 'Audit')).id;
    otherTenant = (await createTenant(owner, 'AuditOtra')).id;
    tenants.push(tenantId, otherTenant);
    const role = await templateRoleId(owner, 'dueno');
    dueno = await createMember(owner, tenantId, role);
    const other = await createMember(owner, otherTenant, role);
    emails.push(dueno.email, other.email);
    cookie = await sessionCookie(dueno.id);
    await webClient(app).patch('/tenant').set('Cookie', await sessionCookie(other.id)).set('X-Tenant-Id', otherTenant).send({ name: 'Otra cambiada' }).expect(200);
  });

  afterAll(async () => {
    await cleanupTenants(tenants, emails);
    await owner?.$disconnect();
    await app?.close();
  });

  const events = () => owner.auditEvent.findMany({ where: { tenantId }, orderBy: { occurredAt: 'asc' } });
  const set = (r: request.Test) => r.set('Cookie', cookie).set('X-Tenant-Id', tenantId);

  it('REQ-098: PATCH /tenant con éxito deja un AuditEvent con actor, tenant, acción y antes/después', async () => {
    await set(webClient(app).patch('/tenant')).send({ name: 'Empresa renombrada', baseCurrency: 'EUR' }).expect(200);
    const [e] = await events();
    expect(e).toMatchObject({ tenantId, actorType: 'PERSON', actorId: dueno.id, userId: dueno.id, origin: 'WEB', action: 'empresa.editar', entityType: 'tenant', entityId: tenantId });
    expect(e.before).toMatchObject({ name: 'Empresa Audit', baseCurrency: 'USD' });
    expect(e.after).toMatchObject({ name: 'Empresa renombrada', baseCurrency: 'EUR' });
  });

  it('una escritura que falla (validación, regla de negocio o error de la base) no deja AuditEvent', async () => {
    const before = (await events()).length;
    await set(webClient(app).patch('/tenant')).send({ baseCurrency: 'euros' }).expect(422);
    const compras = await templateRoleId(owner, 'compras');
    await set(webClient(app).patch(`/roles/${compras}`)).send({ name: 'x y z' }).expect(422);
    // Falla dentro de la transacción withTenant (rol inexistente): se deshace y no audita.
    await set(webClient(app).post('/users/invitations')).send({ email: 'otra@example.com', roleId: '00000000-0000-4000-8000-000000000000' }).expect(422);
    expect((await events()).length).toBe(before);
  });

  it('las escrituras de roles y usuarios también quedan auditadas', async () => {
    const res = await set(webClient(app).post('/roles')).send({ name: 'Auditable', permissions: ['catalogo.ver'] }).expect(201);
    const e = (await events()).at(-1)!;
    expect(e).toMatchObject({ action: 'roles.crear', entityType: 'role', entityId: res.body.id, before: null });
    expect(e.after).toMatchObject({ name: 'Auditable', permissions: ['catalogo.ver'] });
  });

  it('GET /audit filtra por acción y entidad, pagina y nunca muestra eventos de otra empresa', async () => {
    const all = await set(webClient(app).get('/audit')).expect(200);
    expect(all.body.total).toBeGreaterThanOrEqual(2);
    expect(all.body.items.every((i: { after: unknown }) => !JSON.stringify(i.after).includes('Otra cambiada'))).toBe(true);
    const filtered = await set(webClient(app).get('/audit')).query({ entityType: 'tenant', action: 'empresa', pageSize: 1 }).expect(200);
    expect(filtered.body).toMatchObject({ total: 1, page: 1, pageSize: 1 });
    expect(filtered.body.items[0].entityType).toBe('tenant');
    const byUser = await set(webClient(app).get('/audit')).query({ userId: dueno.id, from: '2000-01-01', to: '2999-01-01' }).expect(200);
    expect(byUser.body.total).toBe(all.body.total);
  });

  it('la auditoría no guarda contraseñas, tokens ni enlaces, tampoco si un servicio los declara', async () => {
    const { AuditService } = await import('../../src/core/audit/audit.service.js');
    const audit = app.get(AuditService);
    const e = await audit.record({
      tenantId, actorType: 'SYSTEM', action: 'prueba.secretos', entityType: 'prueba', entityId: 'x',
      after: { email: 'a@example.com', password: 'p1', nested: [{ tokenHash: 'h1', link: 'http://web.test/?token=t1', dailyTokens: 5, 'API-Key': 'k', access_token: 'a', refreshToken: 'r', newPassword: 'n', clientSecret: 's', credentials: { user: 'u' } }] },
    });
    const stored = await owner.auditEvent.findUniqueOrThrow({ where: { id: e.id } });
    expect(stored.after).toEqual({ email: 'a@example.com', password: '[oculto]', nested: [{ tokenHash: '[oculto]', link: '[oculto]', dailyTokens: 5, 'API-Key': '[oculto]', access_token: '[oculto]', refreshToken: '[oculto]', newPassword: '[oculto]', clientSecret: '[oculto]', credentials: '[oculto]' }] });
    expect(stored).toMatchObject({ origin: 'SISTEMA', userId: null });
  });
});
