// REQ-097/REQ-098: el plugin actúa con un token de la persona, de una sola ejecución.
// Con la API real conectada como chismoso_api.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { signAgentToken } from '../src/core/auth/agent-token.js';
import { PLUGIN_DENIED_PERMISSIONS } from '../src/core/auth/permission-registry.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { bootApi, createEmptyRole, createMember, createTenant, pluginKey, sessionCookie, templateRoleId, webKey } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { routeAccess } from './helpers/route-access.js';
import { agentHeaders, agentSession, otherId } from './helpers/agent-session.js';

describe('Identidad del agente (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let tenantId: string;
  let otra: string;
  const emails: string[] = [];
  const http = () => request(app.getHttpServer());
  const person = async (role: 'dueno' | 'ventas' = 'dueno', tenant = tenantId) => {
    const p = await createMember(owner, tenant, await templateRoleId(owner, role));
    emails.push(p.email);
    return p;
  };
  const get = (headers: Record<string, string>, path = '/users') => http().get(path).set(headers);

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    tenantId = (await createTenant(owner, 'Agente')).id;
    otra = (await createTenant(owner, 'Otra')).id;
  });
  afterAll(async () => {
    await cleanupTenants([tenantId, otra].filter(Boolean), emails);
    await owner?.$disconnect();
    await app?.close();
  });

  it('con su token el plugin hace lo que puede la persona; sin permiso, 403 FORBIDDEN', async () => {
    const p = await person();
    const { headers } = await agentSession(owner, p, tenantId);
    await get(headers).expect(200);
    const empty = await createEmptyRole(owner, tenantId);
    const nobody = await createMember(owner, tenantId, empty.id);
    emails.push(nobody.email);
    const res = await get((await agentSession(owner, nobody, tenantId)).headers).expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('caducado, alterado, de otra empresa, firmado con la clave de la cookie o ausente: 401', async () => {
    const p = await person();
    const good = await agentSession(owner, p, tenantId);
    const bad: Record<string, Record<string, string>> = {
      caducado: (await agentSession(owner, p, tenantId, { ttlMs: -1000 })).headers,
      alterado: agentHeaders(`${good.token.slice(0, -4)}${good.token.endsWith('AAAA') ? 'BBBB' : 'AAAA'}`),
      'de otra empresa': (await agentSession(owner, p, tenantId, { over: { tenantId: otra } })).headers,
      'con la clave de la cookie': agentHeaders(await signAgentToken(good.claims, process.env.AUTH_SECRET as string, 60_000)),
      'cookie como token': agentHeaders((await sessionCookie(p.id)).split('=')[1]),
      ausente: { 'x-client-key': pluginKey() },
      'cabecera de otra empresa': { ...good.headers, 'x-tenant-id': otra },
      'empresa que no es un uuid': (await agentSession(owner, p, tenantId, { over: { tenantId: 'x' } })).headers,
    };
    for (const [name, headers] of Object.entries(bad)) {
      const res = await get(headers);
      expect([name, res.status, res.body.error?.code]).toEqual([name, 401, 'UNAUTHENTICATED']);
      expect(res.body.message).not.toMatch(/x-client-key/i);
    }
    await get(good.headers).expect(200);
  });

  it('la cookie no sirve con la clave del plugin, ni el token con la de la web', async () => {
    const p = await person();
    const { token } = await agentSession(owner, p, tenantId);
    await http().get('/users').set({ 'x-client-key': pluginKey(), Cookie: await sessionCookie(p.id) }).expect(401);
    await http().get('/users').set({ 'x-client-key': webKey(), authorization: `Bearer ${token}` }).expect(401);
  });

  it('desactivar a la persona, cambiarle el rol, sacarla de la empresa o cerrar su sesión deja el token sin valor', async () => {
    const ventas = await templateRoleId(owner, 'ventas');
    const cases: Record<string, (id: string) => Promise<unknown>> = {
      desactivar: (id) => owner.user.update({ where: { id }, data: { status: 'DESACTIVADO' } }),
      'cambiar el rol': (userId) => owner.membership.updateMany({ where: { userId, tenantId }, data: { roleId: ventas } }),
      'desactivar en la empresa': (userId) => owner.membership.updateMany({ where: { userId, tenantId }, data: { status: 'DESACTIVADO' } }),
      'cerrar la sesión': async (id) => http().post('/auth/logout').set({ 'x-client-key': webKey(), Cookie: await sessionCookie(id) }).expect(200),
    };
    for (const [name, change] of Object.entries(cases)) {
      const p = await person();
      const { headers } = await agentSession(owner, p, tenantId);
      await get(headers).expect(200);
      await change(p.id);
      expect([name, (await get(headers)).status]).toEqual([name, 401]);
    }
  });

  it('los permisos se leen en cada petición: quitar uno al rol da 403 con el mismo token', async () => {
    const role = await owner.role.create({ data: { tenantId, key: `r-${otherId().slice(0, 6)}`, name: 'Con usuarios', permissions: { create: [{ permission: { connect: { key: 'usuarios.ver' } } }] } } });
    const p = await createMember(owner, tenantId, role.id);
    emails.push(p.email);
    const { headers } = await agentSession(owner, p, tenantId);
    await get(headers).expect(200);
    await owner.rolePermission.deleteMany({ where: { roleId: role.id } });
    await get(headers).expect(403);
  });

  it('sirve para una ejecución: al terminar, o con un mensaje posterior, deja de valer', async () => {
    const p = await person();
    const a = await agentSession(owner, p, tenantId);
    await owner.assistantSession.update({ where: { id: a.sessionId }, data: { status: 'IDLE' } });
    await get(a.headers).expect(401);
    const b = await agentSession(owner, p, tenantId);
    await owner.assistantMessage.create({ data: { tenantId, sessionId: b.sessionId, role: 'USER', content: 'otra' } });
    await get(b.headers).expect(401);
    // Ni con la conversación de otra persona.
    const c = await agentSession(owner, await person(), tenantId);
    await get((await agentSession(owner, p, tenantId, { over: { sessionId: c.sessionId, runId: c.runId } })).headers).expect(401);
  });

  it('ninguna ruta @WebOnly ni con permiso vetado se abre con el token de un Dueño', async () => {
    const { headers } = await agentSession(owner, await person(), tenantId);
    const closed = routeAccess(app).filter((r) => r.webOnly || PLUGIN_DENIED_PERMISSIONS.has(r.access ?? ''));
    // En los datos de la empresa, todas las escrituras: el asistente propone y una persona confirma.
    const areas = ['markets', 'categories', 'master-products', 'products', 'fx', 'competitors', 'offers', 'channels', 'store'];
    const writes = routeAccess(app).filter((r) => r.write && areas.includes(r.route.split('/')[1].split('?')[0]));
    for (const area of areas) expect(writes.some((r) => r.route.includes(` /${area}`)), area).toBe(true);
    // Única excepción, aceptada por la persona: guardar el borrador de una receta. No lee nada hasta que alguien lo aprueba.
    const draft = 'POST /channels/{id}/strategies';
    expect(writes.filter((r) => !closed.some((c) => c.route === r.route)).map((r) => r.route)).toEqual([draft]);
    for (const { route, webOnly } of closed) {
      const [method, path] = route.split(' ');
      const res = await request.agent(app.getHttpServer())[method.toLowerCase() as 'get'](path.replace(/\{[^}]+\}/g, otherId())).set(headers).send({});
      expect([route, res.status, res.body.error?.code]).toEqual([route, 403, webOnly ? 'WEB_ONLY' : 'FORBIDDEN']);
    }
  });

  it('un Dueño no presta al agente los permisos vetados ni las rutas solo de la web', async () => {
    const { headers } = await agentSession(owner, await person(), tenantId);
    const me = await get(headers, '/me').expect(200);
    for (const key of ['ia.aprobar', 'ia.configurar', 'usuarios.gestionar', 'roles.gestionar', 'cerebro.editar']) expect(me.body.permissions).not.toContain(key);
    await http().patch('/tenant').set(headers).send({ name: 'x' }).expect(403);
    const res = await http().post('/auth/logout').set(headers).expect(403);
    expect(res.body.error.code).toBe('WEB_ONLY');
  });
});
