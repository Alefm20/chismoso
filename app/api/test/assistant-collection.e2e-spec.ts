// S7-D y S10-C: el asistente propone leer un canal o la tienda, y una persona lo confirma.
// Nada sale a la web: solo queda pedida la lectura. API real, conectada como chismoso_api.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { STORE_SETTINGS, type StoreSettings } from '../src/modules/store/store.settings.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { agentSession } from './helpers/agent-session.js';

type Person = { id: string; cookie: string; tenantId: string };

// Una tienda que no existe: la API solo deja pedida la lectura, nunca la llama.
const STORE = { origin: `https://${randomUUID()}.example`, currency: 'USD', hasAccount: false, error: null } as StoreSettings;

describe('El asistente propone lecturas (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let mia: string;
  let otra: string;
  const emails: string[] = [];
  let ana: Person;
  let ventas: Person;
  let dora: Person;

  const person = async (role: 'dueno' | 'ventas', tenantId: string): Promise<Person> => {
    const u = await createMember(owner, tenantId, await templateRoleId(owner, role));
    emails.push(u.email);
    return { id: u.id, cookie: await sessionCookie(u.id), tenantId };
  };
  const agent = async (p: Person) => request.agent(app.getHttpServer()).set((await agentSession(owner, p, p.tenantId, { scope: 'collection' })).headers);
  const propose = async (p: Person, tool: string, params: object = {}) => (await agent(p)).post('/assistant/proposals').send({ tool, params });
  const confirm = async (p: Person, id: string) => (await webClient(app).set('Cookie', p.cookie).post(`/assistant/proposals/${id}/confirm`).expect(200)).body;
  const channel = async (approved = true) => {
    const c = await owner.sourceChannel.create({ data: { tenantId: mia, name: `Tienda ${randomUUID().slice(0, 4)}`, baseUrl: `https://${randomUUID()}.example`, type: 'COMPETIDOR', status: 'ACTIVO' } });
    await owner.strategy.create({
      data: { tenantId: mia, channelId: c.id, version: 1, json: { v: 1 }, createdBy: 'AGENTE', ...(approved ? { status: 'APROBADA', isActive: true, approvedBy: ana.id, approvedAt: new Date() } : { status: 'PROPUESTA' }) } as never,
    });
    return c;
  };

  beforeAll(async () => {
    app = await bootApi((b) => b.overrideProvider(STORE_SETTINGS).useValue(STORE));
    owner = await createOwnerPrisma();
    [mia, otra] = [(await createTenant(owner, 'RecogidaMia')).id, (await createTenant(owner, 'RecogidaAjena')).id];
    [ana, ventas, dora] = [await person('dueno', mia), await person('ventas', mia), await person('dueno', otra)];
  });
  afterAll(async () => {
    if (owner) {
      await cleanupTenants([mia, otra].filter(Boolean), emails);
      await owner.$disconnect();
    }
    await app?.close();
  });

  it('leer un canal: nada se pide hasta confirmar, y nunca dos a la vez', async () => {
    const c = await channel();
    const runs = () => owner.scrapeRun.count({ where: { channelId: c.id } });
    const [a, b] = [await propose(ana, 'start_collection', { channelId: c.id }), await propose(ana, 'start_collection', { channelId: c.id })];
    expect(a.status).toBe(201);
    expect(a.body.summary).toBe(`Leer ahora el canal «${c.name}» · Web: ${c.baseUrl} · Receta aprobada: versión 1 · Empieza en un minuto, más o menos`);
    expect(await runs()).toBe(0);
    expect(await confirm(ana, a.body.id)).toMatchObject({ status: 'CONFIRMED', error: null });
    expect(await runs()).toBe(1);
    expect(await confirm(ana, b.body.id)).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/en marcha/) });
    expect(await runs()).toBe(1);
    expect((await propose(ana, 'start_collection', { channelId: c.id })).status).toBe(409);
    expect(await owner.auditEvent.count({ where: { proposalId: a.body.id, action: 'ejecuciones.lanzar' } })).toBe(1);
  });

  it('sin receta aprobada, sin permiso o de otra empresa no se propone', async () => {
    const [c, draft] = [await channel(), await channel(false)];
    expect((await propose(ana, 'start_collection', { channelId: draft.id })).status).toBe(409);
    expect((await propose(ventas, 'start_collection', { channelId: c.id })).status).toBe(403);
    expect((await propose(dora, 'start_collection', { channelId: c.id })).status).toBe(404);
  });

  it('leer la tienda: la propone quien la ve, la confirma quien la configura, y solo una a la vez', async () => {
    expect((await propose(dora, 'start_store_sync')).status).toBe(422);
    const connection = await owner.storeConnection.create({ data: { tenantId: mia, baseUrl: STORE.origin! } });
    const runs = () => owner.storeSyncRun.count({ where: { connectionId: connection.id } });
    const res = await propose(ventas, 'start_store_sync');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ waitsFor: 'approver', summary: expect.stringContaining('no cambia nada en la tienda') });
    expect(await runs()).toBe(0);
    await webClient(app).set('Cookie', ventas.cookie).post(`/assistant/proposals/${res.body.id}/confirm`).expect(403);
    expect(await confirm(ana, res.body.id)).toMatchObject({ status: 'CONFIRMED', error: null });
    expect(await runs()).toBe(1);
    expect((await propose(ana, 'start_store_sync')).status).toBe(409);
    // Ni con los permisos de la Dueña puede pedirla el asistente por su cuenta.
    await (await agent(ana)).post('/store/sync').expect(403);
  });
});
