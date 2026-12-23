// S14-B · Agentes programados: los propone el asistente, los crea quien confirma y
// trabajan con la identidad de esa persona. API y trabajador reales, como chismoso_api;
// solo Claude está simulado.
import { randomUUID } from 'node:crypto';
import { Logger, type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AccessService } from '../src/core/auth/access.service.js';
import { SystemSettingsService } from '../src/core/system-settings/system-settings.service.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { AgentRunsService } from '../src/modules/agent-runs/agent-runs.service.js';
import { ClaudeRunner } from '../src/modules/agent-runs/claude-runner.js';
import { recipeHash } from '../src/modules/collection/authoring/recipe-rules.js';
import { WorkerModule } from '../src/worker.module.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { agentHeaders, agentSession } from './helpers/agent-session.js';
import { createChannel } from './helpers/collection-data.js';
import { siteRecipe } from './helpers/collection-site.js';

type Input = { actor: { userId: string }; tooling: { tools: { id: string }[] }; signal: AbortSignal };

describe('Agentes programados (e2e)', () => {
  let app: INestApplication<App>;
  let worker: TestingModule;
  let runs: AgentRunsService;
  let owner: PrismaClient;
  let a: string;
  let b: string;
  let boss: { id: string; cookie: string };
  let seller: { id: string; cookie: string };
  let stranger: { id: string; cookie: string };
  const emails: string[] = [];
  const reply = async (_: Input): Promise<{ text: string; error?: string; usage: object }> => ({
    text: '```json\n{"summary":"Bajó un panel","suggestions":[{"type":"other","title":"Revisar el precio","reason":"r","refs":{}}]}\n```',
    usage: { inputTokens: 600, outputTokens: 400 },
  });
  const claude = { enabled: true, skillInstalled: () => false, run: vi.fn(reply) };
  const as = (p: { cookie: string }) => webClient(app).set('Cookie', p.cookie);
  // Toda la semana desde medianoche: siempre toca.
  const schedule = { hour: 0, weekdays: [1, 2, 3, 4, 5, 6, 7] };
  const create = async (over: object = {}) =>
    (await as(boss).post('/goals').send({ kind: 'VIGILAR_PRECIOS', title: 'Vigilar paneles', schedule, ...over }).expect(201)).body as { id: string };
  const runsOf = (goalId: string) => owner.agentRun.findMany({ where: { goalId }, include: { steps: true } });
  const goalOf = async (id: string) => (await as(boss).get(`/goals/${id}`).expect(200)).body;

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    app = await bootApi();
    owner = await createOwnerPrisma();
    worker = await Test.createTestingModule({ imports: [WorkerModule] }).overrideProvider(ClaudeRunner).useValue(claude).compile();
    runs = worker.get(AgentRunsService, { strict: false });
    runs.watchMs = 50;
  });
  beforeEach(async () => {
    claude.run.mockReset().mockImplementation(reply);
    a = (await createTenant(owner, 'AgentesA')).id;
    b = (await createTenant(owner, 'AgentesB')).id;
    const dueno = await templateRoleId(owner, 'dueno');
    // Rol propio: se le puede quitar un permiso sin tocar la plantilla.
    const own = await owner.role.create({ data: { tenantId: a, key: `jefa-${randomUUID().slice(0, 6)}`, name: 'Jefa' } });
    const template = await owner.rolePermission.findMany({ where: { roleId: dueno } });
    await owner.rolePermission.createMany({ data: template.map((p) => ({ roleId: own.id, permissionId: p.permissionId })) });
    const people = [await createMember(owner, a, own.id), await createMember(owner, a, await templateRoleId(owner, 'ventas')), await createMember(owner, b, dueno)];
    emails.push(...people.map((p) => p.email));
    [boss, seller, stranger] = await Promise.all(people.map(async (p) => ({ id: p.id, cookie: await sessionCookie(p.id) })));
  });
  afterEach(() => cleanupTenants([a, b], emails.splice(0)));
  afterAll(async () => {
    vi.restoreAllMocks();
    await worker?.close();
    await app?.close();
    await owner?.$disconnect();
  });
  const losePermission = async (key: string) => {
    const { roleId } = await owner.membership.findFirstOrThrow({ where: { userId: boss.id } });
    await owner.rolePermission.deleteMany({ where: { roleId, permission: { key } } });
  };

  it('el asistente propone; al confirmar, el agente es de quien confirma', async () => {
    const { headers, sessionId } = await agentSession(owner, seller, a);
    const http = request(app.getHttpServer());
    const params = { kind: 'INFORME_SEMANAL', title: 'Informe del lunes' };
    const res = (await http.post('/assistant/proposals').set(headers).send({ tool: 'create_scheduled_agent', params, sessionId }).expect(201)).body;
    expect(res).toMatchObject({ waitsFor: 'approver', summary: expect.stringMatching(/lunes a las 08:00.*Actúa con los permisos de quien confirme/) });
    expect(await owner.agentGoal.count({ where: { tenantId: a } })).toBe(0);
    await http.post('/goals').set(headers).send({ ...params }).expect(403);
    await as(seller).post(`/assistant/proposals/${res.id}/confirm`).expect(403);
    await as(boss).post(`/assistant/proposals/${res.id}/confirm`).expect(200);
    const [goal] = (await as(boss).get('/goals').expect(200)).body;
    expect(goal).toMatchObject({ userId: boss.id, kind: 'INFORME_SEMANAL', status: 'ACTIVE', schedule: { hour: 8, weekdays: [1] }, createdBy: { id: boss.id }, lastRun: null, nextRunAt: expect.any(String) });
    await as(stranger).get(`/goals/${goal.id}`).expect(404);
    await as(seller).get(`/goals/${goal.id}`).expect(404);
  });

  it('programado: una vez al día, por su persona, y deja solo sugerencias', async () => {
    const { id } = await create();
    await runs.tick();
    await runs.tick();
    expect(claude.run).toHaveBeenCalledTimes(1);
    expect(claude.run.mock.calls[0][0].actor).toMatchObject({ tenantId: a, userId: boss.id });
    const [run, ...more] = await runsOf(id);
    expect(more).toEqual([]);
    expect(run).toMatchObject({ status: 'COMPLETED', summary: 'Bajó un panel', tokensUsed: 1000 });
    expect(run.steps.find((s) => s.kind === 'claude')!.output).toMatchObject({ suggestions: [{ title: 'Revisar el precio', status: 'PENDING' }] });
    const view = await goalOf(id);
    expect(view).toMatchObject({ lastRun: { id: run.id, status: 'COMPLETED' } });
    expect(new Date(view.nextRunAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('sin presupuesto de la empresa: no trabaja, lo dice y avisa', async () => {
    const { id } = await create();
    await as(boss).put('/system-settings').send({ budgets: { claudeRunsPerDay: 0 } }).expect(200);
    await runs.tick();
    expect(claude.run).not.toHaveBeenCalled();
    expect(await runsOf(id)).toMatchObject([{ status: 'SKIPPED', error: 'sin presupuesto de IA o IA desactivada' }]);
    expect((await as(boss).get('/notifications').expect(200)).body).toMatchObject([{ kind: 'BUDGET_EXHAUSTED' }]);
  });

  it('parado: con la parada no empieza; y si llega mientras trabaja, lo corta', async () => {
    const { id } = await create();
    await as(boss).post('/system-settings/kill-switch').send({ enabled: true }).expect(201);
    await runs.tick();
    expect(await runsOf(id)).toEqual([]);
    await as(boss).post('/system-settings/kill-switch').send({ enabled: false }).expect(201);
    claude.run.mockImplementation(async ({ signal }) => {
      await worker.get(SystemSettingsService, { strict: false }).setKillSwitch({ tenantId: a, userId: boss.id }, true, 'web');
      await new Promise((resolve) => signal.addEventListener('abort', resolve));
      return { text: '', error: 'cancelled', usage: {} };
    });
    await runs.tick();
    expect(await runsOf(id)).toMatchObject([{ status: 'CANCELLED', error: 'parada de emergencia' }]);
  });

  it('si quien lo creó pierde el permiso, se pausa y no se reanuda hasta que lo recupere', async () => {
    const { id } = await create();
    await losePermission('ofertas.ver');
    await runs.tick();
    expect(claude.run).not.toHaveBeenCalled();
    expect(await goalOf(id)).toMatchObject({ status: 'PAUSED', nextRunAt: null, pausedReason: expect.stringContaining('Ver ofertas del mercado') });
    const notices = (await as(boss).get('/notifications').expect(200)).body;
    expect(notices).toMatchObject([{ title: 'El agente «Vigilar paneles» está en pausa', entityId: id }]);
    await as(boss).post(`/goals/${id}/resume`).expect(409);
    const { roleId } = await owner.membership.findFirstOrThrow({ where: { userId: boss.id } });
    const { id: permissionId } = await owner.permission.findFirstOrThrow({ where: { key: 'ofertas.ver' } });
    await owner.rolePermission.create({ data: { roleId, permissionId } });
    expect((await as(boss).post(`/goals/${id}/resume`).expect(201)).body).toMatchObject({ status: 'ACTIVE', pausedReason: null });
  });

  it('REPARAR_CANALES guarda un borrador y, probado, propone activarlo; no lo aprueba', async () => {
    const host = 'reparar.example';
    const channel = await createChannel(owner, a, { baseUrl: `https://${host}`, health: 'ROTO', status: 'CON_ERROR' });
    const base = siteRecipe(host);
    const json = { ...base, fields: { ...base.fields, price: { from: 'css', path: 'b', transform: ['number-dot-decimal'] } }, validation: { ...base.validation, required: ['title', 'price', 'sku'], priceRange: { min: '1', max: '20000' } } };
    const access = worker.get(AccessService, { strict: false });
    const status: number[] = [];
    let strategyId = '';
    claude.run.mockImplementation(async (input) => {
      const ids = input.tooling.tools.map((t) => t.id);
      expect(ids).toEqual(expect.arrayContaining(['read_page', 'save_recipe_draft', 'test_recipe', 'propose_recipe_activation']));
      const { actor } = input as unknown as { actor: { tenantId: string; userId: string; sessionId: string; scope: string; runId: string } };
      const token = await access.signAgentToken((await access.load(actor, 'plugin'))!, actor, 60_000);
      const call = (path: string, body: object) => request(app.getHttpServer()).post(path).set(agentHeaders(token)).send(body);
      const draft = await call(`/channels/${channel.id}/strategies`, { json });
      strategyId = draft.body.id;
      await owner.recipeTest.create({
        data: {
          tenantId: a, strategyId, sample: [{ title: 'Panel', price: '120', currency: 'USD', url: `https://${host}/p/1` }],
          metrics: { found: 8, withPrice: 8, problems: [], errors: [] }, recipeHash: recipeHash((await owner.strategy.findUniqueOrThrow({ where: { id: strategyId } })).json), passed: true, createdBy: 'AGENTE',
        },
      });
      status.push(draft.status, (await call('/assistant/proposals', { tool: 'activate_recipe', params: { strategyId } })).status, (await call(`/strategies/${strategyId}/approve`, {})).status);
      return reply(input);
    });
    const { id } = await create({ kind: 'REPARAR_CANALES', title: 'Reparar canales' });
    await runs.tick();
    const [run] = await runsOf(id);
    expect([run.error, run.status, status]).toEqual([null, 'COMPLETED', [201, 201, 403]]);
    expect(await owner.actionProposal.findMany({ where: { tenantId: a } })).toMatchObject([{ tool: 'activate_recipe', status: 'PENDING', userId: boss.id, sessionId: `agent-run:${run.id}` }]);
    expect((await owner.strategy.findUniqueOrThrow({ where: { id: strategyId } })).isActive).toBe(false);
  });
});
