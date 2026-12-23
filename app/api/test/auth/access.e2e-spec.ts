// 401 sin sesión y 403 sin permiso en TODOS los endpoints de OpenAPI; clave de
// cliente siempre; aislamiento entre empresas A y B; límites del plugin; tokens
// manipulados o firmados con otro secreto.
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { Public } from '../../src/core/auth/public.decorator.js';
import { buildOpenApi } from '../../src/openapi.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { cleanupTenants, createOwnerPrisma } from '../db/helpers.js';
import { ownerSession } from '../helpers/owner-session.js';
import { realRoutes } from '../helpers/real-routes.js';
import { bootApi, createEmptyRole, createMember, createTenant, pluginKey, sessionCookie, templateRoleId, webClient, webKey } from './helpers.js';

// Únicas rutas sin sesión. Una ruta nueva sin @RequirePermission/@SessionOnly
// sale aquí y hace fallar el test.
const PUBLIC_OPERATIONS = [
  'GET /health',
  'POST /auth/login',
  'POST /auth/password-reset',
  'POST /auth/password-reset/confirm',
  'GET /auth/invitations/{token}',
  'POST /auth/invitations/accept',
].sort();

type Op = { method: string; path: string; permission?: string; secured: boolean };
const RANDOM_ID = '00000000-0000-4000-8000-000000000000';

describe('Acceso a la API (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let ops: Op[];
  const tenants: string[] = [];
  const emails: string[] = [];
  let tenantA: string;
  let tenantB: string;
  let ownerA: { id: string; email: string };
  let ownerB: { id: string; email: string };
  let noPerms: { id: string; email: string };

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    const doc = buildOpenApi(app);
    ops = Object.entries(doc.paths).flatMap(([path, item]) =>
      Object.entries(item as Record<string, { security?: unknown[]; 'x-permission'?: string }>)
        .filter(([m]) => ['get', 'post', 'put', 'patch', 'delete'].includes(m))
        .map(([m, op]) => ({ method: m.toUpperCase(), path, permission: op['x-permission'], secured: (op.security ?? []).length > 0 })),
    );
    const a = await createTenant(owner, 'A');
    const b = await createTenant(owner, 'B');
    tenantA = a.id;
    tenantB = b.id;
    tenants.push(a.id, b.id);
    const dueno = await templateRoleId(owner, 'dueno');
    ownerA = await createMember(owner, tenantA, dueno);
    ownerB = await createMember(owner, tenantB, dueno);
    noPerms = await createMember(owner, tenantA, (await createEmptyRole(owner, tenantA)).id);
    emails.push(ownerA.email, ownerB.email, noPerms.email);
  });

  afterAll(async () => {
    await cleanupTenants(tenants, emails);
    await owner?.$disconnect();
    await app?.close();
  });

  const url = (path: string) => path.replace(/\{[^}]+\}/g, RANDOM_ID);
  const call = (op: Op) => {
    const agent = webClient(app);
    const m = op.method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
    return agent[m](url(op.path));
  };

  it('el conjunto de rutas públicas es exactamente el esperado; el resto exige sesión', () => {
    expect(ops.length).toBeGreaterThan(12);
    expect(ops.filter((o) => !o.secured).map((o) => `${o.method} ${o.path}`).sort()).toEqual(PUBLIC_OPERATIONS);
  });

  it('REQ-005: cada endpoint protegido responde 401 sin sesión, con el formato de error uniforme', async () => {
    const secured = ops.filter((o) => o.secured);
    for (const op of secured) {
      const res = await call(op).set('X-Tenant-Id', tenantA).send({});
      expect({ op: `${op.method} ${op.path}`, status: res.status }).toEqual({ op: `${op.method} ${op.path}`, status: 401 });
      expect(res.body).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
    }
  });

  it('REQ-006: cada endpoint con permiso responde 403 a un miembro sin ese permiso', async () => {
    const cookie = await sessionCookie(noPerms.id);
    const withPermission = ops.filter((o) => o.permission);
    expect(withPermission.length).toBeGreaterThan(10);
    for (const op of withPermission) {
      const res = await call(op).set('Cookie', cookie).set('X-Tenant-Id', tenantA).send({});
      expect({ op: `${op.method} ${op.path}`, status: res.status }).toEqual({ op: `${op.method} ${op.path}`, status: 403 });
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('REQ-039 criterio 3: con la sesión de A y X-Tenant-Id de B, 403 en todo endpoint de tenant, sin datos de B', async () => {
    const cookie = await sessionCookie(ownerA.id);
    for (const op of ops.filter((o) => o.permission)) {
      const res = await call(op).set('Cookie', cookie).set('X-Tenant-Id', tenantB).send({});
      expect({ op: `${op.method} ${op.path}`, status: res.status }).toEqual({ op: `${op.method} ${op.path}`, status: 403 });
      expect(JSON.stringify(res.body)).not.toContain(tenantB);
      expect(JSON.stringify(res.body)).not.toContain(ownerB.email);
    }
    const me = await webClient(app).get('/me').set('Cookie', cookie).set('X-Tenant-Id', tenantB);
    expect(me.status).toBe(403);
  });

  it('con su propia empresa, A solo ve sus usuarios y su empresa', async () => {
    const cookie = await sessionCookie(ownerA.id);
    const users = await webClient(app).get('/users').set('Cookie', cookie).set('X-Tenant-Id', tenantA).expect(200);
    const emailsSeen = users.body.members.map((m: { email: string }) => m.email);
    expect(emailsSeen).toEqual(expect.arrayContaining([ownerA.email, noPerms.email]));
    expect(emailsSeen).not.toContain(ownerB.email);
    const tenant = await webClient(app).get('/tenant').set('Cookie', cookie).set('X-Tenant-Id', tenantA).expect(200);
    expect(tenant.body.id).toBe(tenantA);
    const me = await webClient(app).get('/me').set('Cookie', cookie).expect(200);
    expect(me.body.tenants.map((t: { tenantId: string }) => t.tenantId)).toEqual([tenantA]);
    // Con una sola empresa no hace falta decir cuál.
    expect(me.body.activeTenantId).toBe(tenantA);
  });

  it('sin X-Tenant-Id se usa su única empresa; con varias hay que decir cuál (403 TENANT_REQUIRED)', async () => {
    await webClient(app).get('/users').set('Cookie', await sessionCookie(ownerA.id)).expect(200);
    const both = await createMember(owner, tenantA, await templateRoleId(owner, 'dueno'));
    emails.push(both.email);
    await owner.membership.create({ data: { tenantId: tenantB, userId: both.id, roleId: await templateRoleId(owner, 'ventas'), status: 'ACTIVO' } });
    const cookie = await sessionCookie(both.id);
    const res = await webClient(app).get('/users').set('Cookie', cookie);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('TENANT_REQUIRED');
    await webClient(app).get('/users').set('Cookie', cookie).set('X-Tenant-Id', tenantA).expect(200);
    const me = await webClient(app).get('/me').set('Cookie', cookie).expect(200);
    expect(me.body).toMatchObject({ activeTenantId: null, permissions: [] });
  });

  it('una empresa archivada o suspendida deja de dar acceso a sus personas', async () => {
    const cookie = await sessionCookie(ownerB.id);
    await owner.tenant.update({ where: { id: tenantB }, data: { archivedAt: new Date() } });
    await webClient(app).get('/users').set('Cookie', cookie).set('X-Tenant-Id', tenantB).expect(403);
    await webClient(app).get('/users').set('Cookie', cookie).expect(403);
    await owner.tenant.update({ where: { id: tenantB }, data: { archivedAt: null } });
    await webClient(app).get('/users').set('Cookie', cookie).set('X-Tenant-Id', tenantB).expect(200);
  });

  it('sin clave de cliente (o con una falsa) ninguna ruta responde, tampoco las públicas ni con sesión', async () => {
    const cookie = await sessionCookie(ownerA.id);
    for (const op of ops) {
      const m = op.method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
      const none = await request(app.getHttpServer())[m](url(op.path)).set('Cookie', cookie).send({});
      const fake = await request(app.getHttpServer())[m](url(op.path)).set('Cookie', cookie).set('x-client-key', 'falsa').send({});
      expect({ op: `${op.method} ${op.path}`, status: [none.status, fake.status] }).toEqual({ op: `${op.method} ${op.path}`, status: [401, 401] });
    }
  });

  it('el plugin sin sesión de persona recibe 401 en todo salvo /health, y 403 en las rutas de acceso', async () => {
    for (const op of ops) {
      const res = await call(op).set('x-client-key', pluginKey()).send({});
      const expected = op.path === '/health' ? 200 : op.secured ? 401 : 403;
      expect({ op: `${op.method} ${op.path}`, status: res.status }).toEqual({ op: `${op.method} ${op.path}`, status: expected });
    }
  });

  it('el plugin, aunque lleve la sesión de un Dueño, no gestiona personas, roles ni empresa, ni cierra sesiones', async () => {
    const cookie = await sessionCookie(ownerA.id);
    const forbiddenKeys = [
      'usuarios.gestionar', 'roles.gestionar', 'empresa.editar', 'ia.aprobar', 'ia.configurar',
      'estrategias.aprobar', 'catalogo.maestro', 'tienda.configurar', 'contactos.ver',
    ];
    const denied = ops.filter((o) => forbiddenKeys.includes(o.permission ?? '') || o.path === '/auth/logout');
    expect(denied.length).toBeGreaterThanOrEqual(8);
    for (const op of denied) {
      const res = await call(op).set('Cookie', cookie).set('x-client-key', pluginKey()).send({});
      expect({ op: `${op.method} ${op.path}`, status: res.status }).toEqual({ op: `${op.method} ${op.path}`, status: 403 });
    }
    const me = await webClient(app).get('/me').set('Cookie', cookie).set('x-client-key', pluginKey()).expect(200);
    for (const key of forbiddenKeys) expect(me.body.permissions).not.toContain(key);
    await webClient(app).get('/users').set('Cookie', cookie).set('x-client-key', pluginKey()).expect(200);
  });

  it('el plugin no entra en las rutas provisionales ni con la sesión del Dueño de la empresa principal', async () => {
    const principal = await ownerSession();
    try {
      await principal.http(app).get('/tasks').set('x-client-key', webKey()).expect(200);
      for (const op of ops.filter((o) => o.permission === 'provisional.dueno')) {
        const res = await call(op).set('Cookie', principal.cookie).set('x-client-key', pluginKey()).send({});
        expect({ op: `${op.method} ${op.path}`, status: res.status }).toEqual({ op: `${op.method} ${op.path}`, status: 403 });
      }
    } finally {
      await principal.cleanup();
    }
  });

  it('OpenAPI, de donde salen estas pruebas, tiene exactamente las rutas que atiende el servidor', () => {
    expect(realRoutes(app)).toEqual(ops.map((o) => `${o.method} ${o.path}`).sort());
  });

  it('una ruta pública excluida de OpenAPI se detecta en el enrutador', async () => {
    @Controller('oculta')
    class HiddenController {
      @Get(':id')
      @Public()
      @ApiExcludeEndpoint()
      get() {
        return 'abierta';
      }
    }
    const hidden = (await Test.createTestingModule({ controllers: [HiddenController] }).compile()).createNestApplication({ logger: false });
    await hidden.init();
    expect(Object.keys(buildOpenApi(hidden).paths)).toEqual([]);
    expect(realRoutes(hidden)).toEqual(['GET /oculta/{id}']);
    await hidden.close();
  });

  it('las rutas anteriores a S2-B solo las usa el Dueño de la empresa principal', async () => {
    const provisional = ops.filter((o) => o.permission === 'provisional.dueno');
    expect(provisional.length).toBeGreaterThan(30);
    // Esas rutas aún no filtran por empresa: el Dueño de otra tampoco entra.
    const cookie = await sessionCookie(ownerA.id);
    for (const op of provisional) {
      const res = await call(op).set('Cookie', cookie).send({});
      expect({ op: `${op.method} ${op.path}`, status: res.status }).toEqual({ op: `${op.method} ${op.path}`, status: 403 });
    }
  });

  it('REQ-005 criterio 7: token manipulado, firmado con otro secreto, caducado o de un usuario desactivado -> 401', async () => {
    const good = await sessionCookie(ownerA.id);
    const tampered = good.slice(0, -3) + (good.endsWith('abc') ? 'xyz' : 'abc');
    const bad = [
      tampered,
      await sessionCookie(ownerA.id, { secret: 'otro-secreto-que-no-es-el-de-la-api-0123456' }),
      await sessionCookie(ownerA.id, { maxAge: -60 }),
      await sessionCookie(RANDOM_ID),
      await sessionCookie(ownerA.id, { sv: 7 }),
      'authjs.session-token=basura',
    ];
    for (const cookie of bad) {
      await webClient(app).get('/me').set('Cookie', cookie).expect(401);
    }
    await webClient(app).get('/me').set('Cookie', good).expect(200);
    await owner.user.update({ where: { id: noPerms.id }, data: { status: 'DESACTIVADO' } });
    await webClient(app).get('/me').set('Cookie', await sessionCookie(noPerms.id)).expect(401);
    await owner.user.update({ where: { id: noPerms.id }, data: { status: 'ACTIVO' } });
  });
});
