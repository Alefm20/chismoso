// S8-B: el asistente propone crear el canal y activar la receta; solo una persona confirma.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { recipeHash } from '../src/modules/collection/authoring/recipe-rules.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { agentSession } from './helpers/agent-session.js';
import { siteRecipe } from './helpers/collection-site.js';

type Json = Record<string, any>;
const HOST = 'tienda-asistente.example';

describe('El asistente propone recetas (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let a: string;
  let b: string;
  let cookie: string;
  let agent: Record<string, string>;
  let foreign: Record<string, string>;
  const emails: string[] = [];
  const propose = (tool: string, params: object, headers = agent) => request(app.getHttpServer()).post('/assistant/proposals').set(headers).send({ tool, params });
  const confirm = (id: string) => webClient(app).post(`/assistant/proposals/${id}/confirm`).set('Cookie', cookie);

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    a = (await createTenant(owner, 'PropA')).id;
    b = (await createTenant(owner, 'PropB')).id;
    const dueno = await templateRoleId(owner, 'dueno');
    const [ana, dora] = [await createMember(owner, a, dueno), await createMember(owner, b, dueno)];
    emails.push(ana.email, dora.email);
    cookie = await sessionCookie(ana.id);
    agent = (await agentSession(owner, ana, a, { scope: 'collection' })).headers;
    foreign = (await agentSession(owner, dora, b, { scope: 'collection' })).headers;
  });
  afterAll(async () => {
    await cleanupTenants([a, b].filter(Boolean), emails);
    await owner?.$disconnect();
    await app?.close();
  });

  it('canal con su hora y activación de la receta probada, cada una con su tarjeta', async () => {
    const card = (await propose('create_web_channel', { url: `https://${HOST}/tienda`, dailyHour: 9 }).expect(201)).body as Json;
    expect(card.summary).toContain(`Sitio: https://${HOST}`);
    expect(card.summary).toContain('a las 9:00');
    expect(await owner.sourceChannel.count({ where: { tenantId: a } })).toBe(0);
    await confirm(card.id).expect(200);
    const channel = await owner.sourceChannel.findFirstOrThrow({ where: { tenantId: a } });
    expect(channel).toMatchObject({ dailyHour: 9, status: 'BORRADOR' });
    await propose('create_web_channel', { url: `https://${HOST}/` }).expect(409);

    const json = siteRecipe(HOST);
    const s = await owner.strategy.create({ data: { tenantId: a, channelId: channel.id, version: 1, json, createdBy: 'AGENTE' } });
    await propose('activate_recipe', { strategyId: s.id }).expect(409);
    const test = () =>
      owner.recipeTest.create({
        data: { tenantId: a, strategyId: s.id, sample: [{ title: 'Panel', price: '120', currency: 'USD', url: `https://${HOST}/p/1` }, { title: 'Cable', price: null, currency: null, url: `https://${HOST}/p/2` }], metrics: { found: 8, withPrice: 7, problems: [], errors: [] }, recipeHash: recipeHash(json), passed: true, createdBy: 'AGENTE' },
      });
    await test();
    await propose('activate_recipe', { strategyId: s.id }, foreign).expect(404);
    const old = (await propose('activate_recipe', { strategyId: s.id }).expect(201)).body as Json;
    expect(old.summary).toContain('8 productos, 7 con precio');
    expect(old.summary).toContain('«Panel» 120 USD');
    expect(old.summary).toContain('fallan 1 de 2');
    expect(old.summary).toContain('ficha del canal');

    // Se volvió a probar: lo que se enseñó ya no es lo que se activaría.
    await test();
    expect((await confirm(old.id)).body.status).toBe('FAILED');
    expect((await owner.strategy.findUniqueOrThrow({ where: { id: s.id } })).isActive).toBe(false);

    const card2 = (await propose('activate_recipe', { strategyId: s.id, dailyHour: 5 }).expect(201)).body as Json;
    await request(app.getHttpServer()).post(`/assistant/proposals/${card2.id}/confirm`).set(agent).expect(403);
    await confirm(card2.id).expect(200);
    expect(await owner.strategy.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ isActive: true, status: 'APROBADA' });
    expect(await owner.sourceChannel.findUniqueOrThrow({ where: { id: channel.id } })).toMatchObject({ status: 'ACTIVO', dailyHour: 5 });
    expect(await owner.auditEvent.count({ where: { tenantId: a, action: 'estrategias.aprobar' } })).toBe(1);
  });
});
