// Límite diario de búsquedas en Internet, con la API real conectada como chismoso_api.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { agentTokenSecret, signSearchToken } from '../src/core/auth/agent-token.js';
import { TasksService } from '../src/core/tasks/tasks.service.js';
import { WebSearchService } from '../src/modules/assistant/web-search/web-search.service.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { bootApi, createEmptyRole, createMember, createTenant, sessionCookie, templateRoleId, webKey } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { agentHeaders, agentSession, otherId } from './helpers/agent-session.js';
import { routeAccess } from './helpers/route-access.js';

const ROUTE = '/assistant/web-searches';

describe('Límite diario de búsquedas (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let searches: WebSearchService;
  const tenants: string[] = [];
  const emails: string[] = [];
  const http = () => request(app.getHttpServer());

  async function company(limit?: number) {
    const { id } = await createTenant(owner, 'Busca');
    tenants.push(id);
    if (limit !== undefined) await setLimit(id, limit);
    const person = await createMember(owner, id, await templateRoleId(owner, 'dueno'));
    emails.push(person.email);
    return { id, person };
  }
  const setLimit = (tenantId: string, searchesPerDay: number) =>
    owner.systemSettings.upsert({ where: { tenantId }, create: { tenantId, autonomyPolicies: {}, budgets: { searchesPerDay } }, update: { budgets: { searchesPerDay } } });
  const ask = (headers: Record<string, string>, body: object = {}) => http().post(ROUTE).set(headers).send(body);
  const rows = (tenantId: string) => owner.backgroundTask.findMany({ where: { tenantId, type: 'web-search' } });

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    searches = app.get(WebSearchService);
  });
  afterAll(async () => {
    await cleanupTenants(tenants, emails);
    await owner?.$disconnect();
    await app?.close();
  });

  it('muchas a la vez no pasan del límite, y queda una sola fila', async () => {
    const { id } = await company(5);
    const answers = await Promise.all(Array.from({ length: 25 }, () => searches.take(id)));
    expect(answers.filter((a) => a.allowed)).toHaveLength(5);
    expect(await rows(id)).toMatchObject([{ attempts: 5, status: 'COMPLETED', userId: null }]);
  });

  it('también a la vez por la ruta, con la auditoría dentro', async () => {
    const { id, person } = await company(3);
    const { headers } = await agentSession(owner, person, id);
    const answers = await Promise.all(Array.from({ length: 8 }, () => ask(headers)));
    expect(answers.filter((r) => r.body.allowed === true)).toHaveLength(3);
    expect((await rows(id))[0].attempts).toBe(3);
  });

  it('sin tocar los ajustes son 20; la 21 se niega', async () => {
    const { id } = await company();
    for (let i = 1; i <= 20; i++) expect(await searches.take(id)).toEqual({ allowed: true, used: i, limit: 20 });
    expect(await searches.take(id)).toEqual({ allowed: false, used: 20, limit: 20 });
  });

  it('cada empresa tiene su cuenta, y sale del token aunque el cuerpo diga otra', async () => {
    const a = await company(1);
    const b = await company(1);
    const { headers } = await agentSession(owner, a.person, a.id);
    expect((await ask(headers, { tenantId: b.id }).expect(200)).body).toEqual({ allowed: true, used: 1, limit: 1 });
    expect((await ask(headers, { tenantId: b.id }).expect(200)).body).toEqual({ allowed: false, used: 1, limit: 1 });
    await ask({ ...headers, 'x-tenant-id': b.id }).expect(401);
    expect(await rows(b.id)).toEqual([]);
    expect((await searches.take(b.id)).allowed).toBe(true);
  });

  it('el día cambia a medianoche de Cuba, no de UTC', async () => {
    const { id } = await company(1);
    const at = (iso: string) => searches.take(id, new Date(iso));
    expect((await at('2026-12-23T04:59:59Z')).allowed).toBe(true); // 22 de diciembre, 23:59 en La Habana
    expect((await at('2026-12-23T04:59:59Z')).allowed).toBe(false);
    expect((await at('2026-12-23T05:00:00Z')).allowed).toBe(true);
    expect((await at('2026-12-24T04:59:59Z')).allowed).toBe(false);
    expect((await rows(id)).map((r) => r.idempotencyKey).sort()).toEqual(['web-search:2026-12-22', 'web-search:2026-12-23']);
  });

  it('0 es ninguna, y cambiar el límite vale desde la siguiente', async () => {
    const { id } = await company(0);
    expect(await searches.take(id)).toEqual({ allowed: false, used: 0, limit: 0 });
    await setLimit(id, 2);
    expect((await searches.take(id)).allowed).toBe(true);
    expect((await searches.take(id)).allowed).toBe(true);
    await setLimit(id, 1);
    expect(await searches.take(id)).toEqual({ allowed: false, used: 2, limit: 1 });
    await setLimit(id, 3);
    expect((await searches.take(id)).allowed).toBe(true);
    await setLimit(id, 0);
    expect((await searches.take(id)).allowed).toBe(false);
    expect((await rows(id))[0].attempts).toBe(3);
  });

  it('la cuenta no sale como tarea', async () => {
    const { id, person } = await company(2);
    await searches.take(id);
    const viewer = { tenantId: id, userId: person.id, permissions: new Set<string>() };
    expect(await app.get(TasksService).list(viewer)).toEqual([]);
    expect(await app.get(TasksService).list(viewer, 'COMPLETED')).toEqual([]);
  });

  it('el token de solo contar cuenta y no abre ninguna otra ruta', async () => {
    const { id, person } = await company(2);
    const { claims, token: full } = await agentSession(owner, person, id);
    const only = agentHeaders(await signSearchToken(claims, agentTokenSecret(process.env), 60_000));
    expect((await ask(only).expect(200)).body.allowed).toBe(true);
    const routes = routeAccess(app).filter((r) => r.access !== 'público' && r.route !== `POST ${ROUTE}`);
    expect(routes.length).toBeGreaterThan(60);
    for (const { route } of routes) {
      const [method, path] = route.split(' ');
      const res = await request.agent(app.getHttpServer())[method.toLowerCase() as 'get'](path.replace(/\{[^}]+\}/g, otherId())).set(only).send({});
      expect([route, res.status, res.body.error?.code]).toEqual([route, 401, 'UNAUTHENTICATED']);
    }
    await http().get('/users').set(agentHeaders(full)).expect(200);
  });

  it('sin token, caducado, de una ejecución terminada, sin permiso o desde la web: se rechaza y no cuenta', async () => {
    const { id, person } = await company(5);
    const running = await agentSession(owner, person, id);
    const secret = agentTokenSecret(process.env);
    await ask({ 'x-client-key': running.headers['x-client-key'] }).expect(401);
    await ask(agentHeaders(await signSearchToken(running.claims, secret, -1000))).expect(401);
    await ask({ 'x-client-key': webKey(), Cookie: await sessionCookie(person.id) }).expect(403);
    await owner.assistantSession.update({ where: { id: running.sessionId }, data: { status: 'IDLE' } });
    await ask(running.headers).expect(401);
    await ask(agentHeaders(await signSearchToken(running.claims, secret, 60_000))).expect(401);
    const nobody = await createMember(owner, id, (await createEmptyRole(owner, id)).id);
    emails.push(nobody.email);
    await ask((await agentSession(owner, nobody, id)).headers).expect(403);
    expect(await rows(id)).toEqual([]);
  });
});
