// REQ-097, REQ-098, REQ-110 y REQ-112: el asistente hace lo que puede la persona, y nada
// más, en el chat, en los planes y en las ejecuciones programadas. API y trabajador
// reales, conectados como chismoso_api. Claude es un doble que, como haría el plugin,
// llama a la API con el token que recibe en su entorno.
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { AgentRunsService } from '../src/modules/agent-runs/agent-runs.service.js';
import { NO_ACTOR } from '../src/modules/agent-runs/claude-runner.js';
import { PlanOrchestrator } from '../src/modules/agent-runs/orchestrator/plan-orchestrator.service.js';
import '../src/modules/agent-runs/subagents/test-subagents.js';
import { validInput } from '../src/modules/agent-runs/plans/plan-fixtures.js';
import { CLAUDE_SPAWNER, type ClaudeChild, type ClaudeSpawner } from '../src/modules/assistant/runtime/claude-spawner.js';
import { proposalAction, type ProposalActionName } from '../src/modules/assistant/proposals/proposal-actions.js';
import { RETIRED_SCOPE } from '../src/modules/assistant/scopes/scope-registry.js';
import { TOOL_CATALOG } from '../src/modules/assistant/tools/tool-catalog.js';
import { WorkerModule } from '../src/worker.module.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient, webKey } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { agentHeaders, agentSession } from './helpers/agent-session.js';
import { planData, stepData } from './helpers/plan-data.js';
import { routeAccess } from './helpers/route-access.js';
import { openSse, until } from './helpers/sse.js';

type Call = { args: string[]; env: Record<string, string>; input: string };
type Person = { id: string; email: string; cookie: string };

// Rutas a las que llama cada tool del plugin (app/claude). Una tool nueva añade su fila.
const TOOL_ROUTES: Record<string, string[]> = {
  system_health: ['GET /health'],
  get_summary: ['GET /summary'],
  list_notifications: ['GET /notifications'],
  list_scheduled_agents: ['GET /goals'],
  propose_scheduled_agent: ['POST /assistant/proposals'],
  knowledge_context: ['GET /knowledge/context'],
  knowledge_neighbors: ['GET /knowledge/nodes', 'GET /knowledge/nodes/{id}/neighbors'],
  propose_knowledge: ['POST /knowledge/proposals'],
  propose_plan: ['POST /agent-plans'],
  list_active_plans: ['GET /agent-plans/activity', 'GET /agent-plans'],
  get_plan_status: ['GET /agent-plans/{id}'],
  get_plan_step_log: ['GET /agent-plans/{id}'],
  propose_cancel_plan: ['POST /assistant/proposals'],
  list_users: ['GET /users'],
  search_audit: ['GET /audit'],
  list_rate_series: ['GET /fx/series', 'GET /fx/usage', 'GET /fx/today'],
  get_rate: ['GET /fx/rates/at', 'GET /fx/today'],
  convert_amount: ['GET /fx/convert', 'GET /fx/today'],
  propose_rate: ['POST /assistant/proposals'],
  search_products: ['GET /products', 'GET /master-products'],
  get_product: ['GET /products/{id}', 'GET /master-products/{id}'],
  list_product_categories: ['GET /markets', 'GET /categories'],
  propose_product: ['POST /assistant/proposals'],
  propose_product_update: ['POST /assistant/proposals'],
  search_competitors: ['GET /competitors'],
  get_competitor: ['GET /competitors/{id}'],
  propose_competitor: ['POST /assistant/proposals'],
  update_competitor: ['POST /assistant/proposals'],
  search_offers: ['GET /offers'],
  get_offer: ['GET /offers/{id}'],
  get_price_history: ['GET /offers/{id}'],
  propose_offer: ['POST /assistant/proposals'],
  list_match_queue: ['GET /matches/queue'],
  suggest_matches: ['GET /matches/queue'],
  propose_match: ['POST /assistant/proposals'],
  list_channels: ['GET /channels'],
  list_runs: ['GET /runs'],
  get_run: ['GET /runs/{id}'],
  get_recipe: ['GET /channels/{id}'],
  trigger_collection: ['POST /assistant/proposals'],
  get_store_status: ['GET /store/status'],
  search_store_products: ['GET /store/products'],
  get_store_product_history: ['GET /store/products/{id}/history'],
  trigger_store_sync: ['POST /assistant/proposals'],
  read_page: ['POST /pages/read'],
  save_recipe_draft: ['POST /channels/{id}/strategies'],
  test_recipe: ['POST /strategies/{id}/test'],
  propose_recipe_activation: ['POST /assistant/proposals'],
  propose_web_channel: ['POST /assistant/proposals'],
  get_market_study: ['GET /study/overview', 'GET /study/share'],
  get_most_offered: ['GET /study/most-offered'],
  get_trends: ['GET /study/trends'],
  compare_product_market: ['GET /study/most-offered', 'GET /study/position/{productId}'],
  save_market_report: ['POST /assistant/proposals'],
  list_archived_offers: ['GET /offers'],
  list_archived_products: ['GET /products'],
  list_archived_channels: ['GET /channels'],
  propose_archive_competitor: ['POST /assistant/proposals'],
  propose_archive_product: ['POST /assistant/proposals'],
  propose_archive_offer: ['POST /assistant/proposals'],
  propose_archive_channel: ['POST /assistant/proposals'],
  propose_offer_update: ['POST /assistant/proposals'],
  propose_channel_update: ['POST /assistant/proposals'],
  propose_match_rejection: ['POST /assistant/proposals'],
  propose_knowledge_update: ['POST /assistant/proposals'],
};
// Las que crean una propuesta: la ruta es común y el permiso lo pone su acción.
const TOOL_ACTIONS: Record<string, ProposalActionName> = {
  propose_cancel_plan: 'cancel_plan',
  propose_scheduled_agent: 'create_scheduled_agent',
  propose_rate: 'save_rate',
  propose_product: 'create_product',
  propose_product_update: 'update_product',
  propose_competitor: 'create_competitor',
  update_competitor: 'update_competitor',
  propose_offer: 'create_offer',
  propose_match: 'match_offer',
  trigger_collection: 'start_collection',
  trigger_store_sync: 'start_store_sync',
  propose_recipe_activation: 'activate_recipe',
  propose_web_channel: 'create_web_channel',
  save_market_report: 'save_market_report',
  propose_archive_competitor: 'propose_archive_competitor',
  propose_archive_product: 'propose_archive_product',
  propose_archive_offer: 'propose_archive_offer',
  propose_archive_channel: 'propose_archive_channel',
  propose_offer_update: 'propose_offer_update',
  propose_channel_update: 'propose_channel_update',
  propose_match_rejection: 'propose_match_rejection',
  propose_knowledge_update: 'propose_knowledge_update',
};

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill() {
    this.finish(null);
    return true;
  }
  say(text: string) {
    this.stdout.write(`${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } })}\n`);
  }
  finish(code: number | null = 0) {
    if (this.stdout.writableEnded) return;
    if (code === 0) this.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'p-1' })}\n`);
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit('close', code));
  }
}

const REPORT = '```json\n{"status":"DONE","summary":"ok","findings":[],"refs":{},"outOfScope":[]}\n```';
const CONTINUE = '```json\n{"decision":"CONTINUE","reason":"sigue"}\n```';

describe('El asistente respeta los permisos de cada persona (integración)', () => {
  let app: INestApplication<App>;
  let worker: TestingModule;
  let owner: PrismaClient;
  let tenantId: string;
  const emails: string[] = [];
  const calls: Call[] = [];
  /** Lo que hace el «plugin» mientras Claude trabaja. */
  let failure: unknown;
  let work: (call: Call, child: FakeChild) => Promise<unknown> | void = () => undefined;

  const spawner: ClaudeSpawner = (_command, args, { env, input }) => {
    const child = new FakeChild();
    const call = { args, env, input };
    calls.push(call);
    setImmediate(async () => {
      try {
        await work(call, child);
      } catch (err) {
        failure = err;
      } finally {
        child.say(args.some((a) => a.includes('COORDINADOR')) ? CONTINUE : REPORT);
        child.finish();
      }
    });
    return child as unknown as ClaudeChild;
  };

  const role = async (...keys: string[]) =>
    (
      await owner.role.create({
        data: { tenantId, key: `rol-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: `Rol ${emails.length}-${keys.length}-${Math.random()}`, permissions: { create: keys.map((key) => ({ permission: { connect: { key } } })) } },
      })
    ).id;
  const person = async (roleId: string): Promise<Person> => {
    const u = await createMember(owner, tenantId, roleId);
    emails.push(u.email);
    return { id: u.id, email: u.email, cookie: await sessionCookie(u.id) };
  };
  const dueno = async () => person(await templateRoleId(owner, 'dueno'));
  const as = (p: Person) => webClient(app).set('Cookie', p.cookie);
  const plugin = (env: Record<string, string>) => request.agent(app.getHttpServer()).set(agentHeaders(env.CHISMOSO_AGENT_TOKEN));
  const newChat = async (p: Person, scope: string) => (await as(p).post('/assistant/sessions').send({ scope }).expect(201)).body.id as string;
  const send = async (p: Person, id: string, content = 'hola') => {
    const res = await as(p).post(`/assistant/sessions/${id}/messages`).send({ content }).expect(200);
    return { call: calls.at(-1)!, text: res.text };
  };
  const toolsOf = (c: Call) => {
    const i = c.args.indexOf('--mcp-config');
    return i < 0 ? [] : (JSON.parse(c.args[i + 1]).mcpServers.chismoso.env.CHISMOSO_TOOLS as string).split(',');
  };
  const newPlan = async (by: Person, steps: object[], over: object = {}) =>
    owner.agentPlan.create({
      data: { ...planData({ status: 'APPROVED' }), budget: { maxClaudeCalls: 10, maxTurnsPerStep: 3, maxMinutes: 5 }, tenantId, userId: by.id, approvedBy: by.id, approvedAt: new Date(), ...over, steps: { create: steps.map((s) => ({ ...s, tenantId })) as never } },
      include: { steps: { orderBy: { order: 'asc' } } },
    });
  const readerStep = (order: number, wave = 1) => ({ ...stepData(order), wave, subagentType: 'ejemplo-lector', tools: ['knowledge_context', 'propose_knowledge', 'system_health'] });

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    process.env.ACCESS_RECHECK_MS = '150';
    app = await bootApi((b) => b.overrideProvider(CLAUDE_SPAWNER).useValue(spawner));
    worker = await Test.createTestingModule({ imports: [WorkerModule] }).overrideProvider(CLAUDE_SPAWNER).useValue(spawner).compile();
    owner = await createOwnerPrisma();
    tenantId = (await createTenant(owner, 'Permisos')).id;
  });
  beforeEach(() => {
    calls.length = 0;
    work = () => undefined;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    const err = failure;
    failure = undefined;
    if (err) throw err;
  });
  afterAll(async () => {
    delete process.env.ACCESS_RECHECK_MS;
    vi.restoreAllMocks();
    await worker?.close();
    await cleanupTenants([tenantId].filter(Boolean), emails);
    await owner?.$disconnect();
    await app?.close();
  });

  it('cada tool del catálogo pide el permiso de las rutas a las que llama', () => {
    const access = new Map(routeAccess(app).map((r) => [r.route, r.access]));
    expect(Object.keys(TOOL_ROUTES).sort()).toEqual(TOOL_CATALOG.map((t) => t.id).sort());
    for (const t of TOOL_CATALOG) {
      const proposes = TOOL_ROUTES[t.id].includes('POST /assistant/proposals');
      expect([t.id, t.id in TOOL_ACTIONS]).toEqual([t.id, proposes]);
      if (proposes) {
        const action = proposalAction(TOOL_ACTIONS[t.id])!;
        expect([t.id, t.permission]).toEqual([t.id, action.proposeWith ?? action.permission]);
        expect(access.get('POST /assistant/proposals')).toBe('ia.usar');
        continue;
      }
      for (const route of TOOL_ROUTES[t.id]) expect([t.id, route, access.get(route)]).toEqual([t.id, route, t.permission ?? 'público']);
    }
  });

  describe('chat', () => {
    it('sin el permiso no ve la tool, y si aun así se llama a su ruta la API responde 403', async () => {
      const p = await person(await role('ia.usar', 'cerebro.ver'));
      const id = await newChat(p, 'users');
      const status: number[] = [];
      work = async ({ env }) => {
        for (const path of ['/users', '/audit', '/agent-plans', '/knowledge/context']) status.push((await plugin(env).get(path)).status);
      };
      const { call } = await send(p, id);
      expect(toolsOf(call)).not.toContain('list_users');
      expect(toolsOf(call)).toContain('knowledge_context');
      expect(call.args[call.args.indexOf('--allowedTools') + 1]).not.toContain('list_users');
      expect(call.args[call.args.indexOf('--append-system-prompt') + 1]).not.toContain('- list_users:');
      expect(status).toEqual([403, 403, 200, 200]);
      const scopes = (await as(p).get('/assistant/scopes').expect(200)).body.scopes as { key: string; tools: string[] }[];
      expect(scopes.find((s) => s.key === 'users')!.tools).toEqual(toolsOf(call));
    });

    it('un Dueño sí la ve, pero su asistente no aprueba, no confirma ni configura', async () => {
      const p = await dueno();
      const plan = await newPlan(p, [stepData(1)], { status: 'PROPOSED', approvedBy: null, approvedAt: null });
      const status: number[] = [];
      work = async ({ env }) => {
        const agent = plugin(env);
        status.push((await agent.get('/users')).status);
        status.push((await agent.post(`/agent-plans/${plan.id}/approve`).send({ hash: 'h' })).status);
        status.push((await agent.post('/system-settings/kill-switch').send({ enabled: true })).status);
        status.push((await agent.patch('/tenant').send({ name: 'x' })).status);
      };
      const { call } = await send(p, await newChat(p, 'users'));
      expect(toolsOf(call)).toContain('list_users');
      expect(status).toEqual([200, 403, 403, 403]);
    });

    it('los permisos se vuelven a leer en cada mensaje, y el token muere con la respuesta', async () => {
      const roleId = await role('ia.usar', 'usuarios.ver');
      const p = await person(roleId);
      const id = await newChat(p, 'users');
      const first = (await send(p, id)).call;
      expect(toolsOf(first)).toContain('list_users');
      await plugin(first.env).get('/users').expect(401);
      await owner.rolePermission.deleteMany({ where: { roleId, permission: { key: 'usuarios.ver' } } });
      const second = (await send(p, id)).call;
      expect(toolsOf(second)).not.toContain('list_users');
      expect(second.env.CHISMOSO_AGENT_TOKEN).not.toBe(first.env.CHISMOSO_AGENT_TOKEN);
    });

    it('sin permiso para ver la memoria, tampoco se le cuenta al empezar', async () => {
      const node = { tenantId, type: 'Learning', key: 'learning:x', label: 'Dato reservado', layer: 'SEMANTIC' as const, status: 'CONFIRMED' as const, origin: 'USER' as const };
      await owner.knowledgeNode.create({ data: node });
      const without = await person(await role('ia.usar'));
      expect((await send(without, await newChat(without, 'agent'))).call.input).not.toContain('Dato reservado');
      const reader = await person(await role('ia.usar', 'cerebro.ver'));
      expect((await send(reader, await newChat(reader, 'agent'))).call.input).toContain('Dato reservado');
    });

    it('ni el token ni la clave de Claude salen en argv, eventos, mensajes guardados ni registros', async () => {
      vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-e2e-secreta');
      const p = await dueno();
      const id = await newChat(p, 'agent');
      const logged = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      logged.mockClear();
      work = ({ env }, child) => {
        child.say(`uno ${env.CHISMOSO_AGENT_TOKEN} dos ${env.ANTHROPIC_API_KEY}`);
        child.stderr.write(`fallo ${env.CHISMOSO_AGENT_TOKEN} ${env.ANTHROPIC_API_KEY}`);
        child.finish(1);
      };
      const { call, text } = await send(p, id);
      expect(call.env.ANTHROPIC_API_KEY).toBe('sk-ant-e2e-secreta');
      const saved = await owner.assistantMessage.findMany({ where: { sessionId: id } });
      const out = JSON.stringify([text, saved, logged.mock.calls, call.args]);
      expect(out).toContain('uno [oculto] dos [oculto]');
      expect(JSON.stringify(logged.mock.calls)).toContain('fallo [oculto]');
      expect(out).not.toContain(call.env.CHISMOSO_AGENT_TOKEN);
      expect(out).not.toContain('sk-ant-e2e');
    });

    it('la auditoría separa lo que hizo la persona de lo que hizo su asistente, con la conversación', async () => {
      const p = await dueno();
      const id = await newChat(p, 'agent');
      const plan = await newPlan(p, [stepData(1)]);
      let proposal = '';
      work = async ({ env }) => {
        // La conversación sale del token: el cuerpo no la dice.
        const res = await plugin(env).post('/assistant/proposals').send({ tool: 'cancel_plan', params: { planId: plan.id } }).expect(201);
        proposal = res.body.id;
        expect(res.body.sessionId).toBe(id);
        await plugin(env).post('/knowledge/proposals').send({ items: [{ type: 'Goal', label: 'Vender más' }] }).expect(201);
      };
      await send(p, id);
      await as(p).post(`/assistant/proposals/${proposal}/confirm`).expect(200);
      const events = await owner.auditEvent.findMany({ where: { tenantId, userId: p.id }, orderBy: { occurredAt: 'asc' } });
      const of = (action: string) => events.filter((e) => e.action.includes(action)).map((e) => [e.actorType, e.origin, e.sessionId]);
      expect(of('assistant.message')).toEqual([['PERSON', 'WEB', null]]);
      expect(of('assistant.proposal.created')).toEqual([['AGENT', 'ASISTENTE', id]]);
      // La confirma la persona, y consta la conversación de la que salió.
      expect(of('assistant.proposal.confirmed')).toEqual([['PERSON', 'WEB', id]]);
      expect(of('agent_plan.cancelled')).toEqual([['PERSON', 'WEB', id]]);
      const viaPlugin = events.filter((e) => e.origin === 'ASISTENTE');
      expect(viaPlugin.map((e) => e.action).sort()).toEqual(['assistant.proposal.created', 'knowledge.node.created']);
      expect(viaPlugin.every((e) => e.actorType === 'AGENT' && e.sessionId === id)).toBe(true);
    });
  });

  describe('conversación de la que nace un plan o una propuesta', () => {
    const { sessionId: _s, scope: _c, ...body } = validInput();

    it('una retirada, ajena o inexistente se rechaza, desde la web y desde el asistente', async () => {
      const [p, other] = [await dueno(), await dueno()];
      const plan = await newPlan(p, [stepData(1)]);
      const retired = (await owner.assistantSession.create({ data: { tenantId, userId: p.id, scope: RETIRED_SCOPE, title: 'x', context: {} } })).id;
      const cases: [string, number][] = [
        [retired, 409],
        [await newChat(other, 'agent'), 404],
        ['00000000-0000-4000-8000-000000000000', 404],
      ];
      const { headers } = await agentSession(owner, p, tenantId);
      const agent = () => request.agent(app.getHttpServer()).set(headers);
      for (const [sessionId, status] of cases) {
        await as(p).post('/agent-plans').send({ ...body, sessionId }).expect(status);
        // El asistente solo propone desde la suya: cualquier otra no existe para él.
        await agent().post('/agent-plans').send({ ...body, sessionId }).expect(404);
        await agent().post('/assistant/proposals').send({ tool: 'cancel_plan', params: { planId: plan.id }, sessionId }).expect(404);
      }
    });

    it('en una retirada el asistente no propone nada, lo diga o no', async () => {
      const p = await dueno();
      const plan = await newPlan(p, [stepData(1)]);
      const { headers, sessionId } = await agentSession(owner, p, tenantId, { scope: RETIRED_SCOPE });
      const agent = () => request.agent(app.getHttpServer()).set(headers);
      for (const extra of [{}, { sessionId }]) {
        await agent().post('/agent-plans').send({ ...body, ...extra }).expect(409);
        await agent().post('/assistant/proposals').send({ tool: 'cancel_plan', params: { planId: plan.id }, ...extra }).expect(409);
      }
      await agent().post('/knowledge/proposals').send({ items: [{ type: 'Goal', label: 'Algo' }] }).expect(409);
      await agent().get('/agent-plans').expect(200);
      expect(await owner.actionProposal.count({ where: { userId: p.id } })).toBe(0);
    });
  });

  describe('planes y ejecuciones programadas', () => {
    const run = async () => {
      const orch = worker.get(PlanOrchestrator, { strict: false });
      await orch.tick();
      await orch.idle();
    };
    const wipe = async () => {
      await owner.agentPlan.deleteMany({ where: { tenantId } });
      await owner.agentRunStep.deleteMany({ where: { tenantId } });
      await owner.agentRun.deleteMany({ where: { tenantId } });
      await owner.agentGoal.deleteMany({ where: { tenantId } });
    };
    beforeEach(wipe);
    afterEach(wipe);

    it('cada paso actúa por quien aprobó el plan, no por quien lo pidió, con su propio token', async () => {
      const asker = await person(await role('ia.usar'));
      const approver = await dueno();
      const plan = await newPlan(approver, [readerStep(1), readerStep(2, 2)], { userId: asker.id });
      const seen: unknown[] = [];
      work = async ({ env }) => {
        if (!env.CHISMOSO_AGENT_TOKEN) return; // el coordinador no lleva tools
        seen.push((await plugin(env).get('/me')).body.user?.id);
        seen.push((await plugin(env).post('/knowledge/proposals').send({ items: [{ type: 'Goal', label: `Meta ${seen.length}` }] })).status);
      };
      await run();
      await run();
      expect(seen).toEqual([approver.id, 201, approver.id, 201]);
      const steps = calls.filter((c) => c.env.CHISMOSO_AGENT_TOKEN);
      expect(toolsOf(steps[0])).toEqual(['knowledge_context', 'propose_knowledge', 'system_health']);
      expect(new Set(steps.map((c) => c.env.CHISMOSO_AGENT_TOKEN)).size).toBe(2);
      // Terminado el paso, su token ya no sirve.
      await plugin(steps[0].env).get('/me').expect(401);
      const created = await owner.auditEvent.findMany({ where: { tenantId, action: 'knowledge.node.created', sessionId: `agent-run:plan:${plan.id}` } });
      expect(created.map((e) => [e.actorType, e.origin, e.userId])).toEqual([['AGENT', 'ASISTENTE', approver.id], ['AGENT', 'ASISTENTE', approver.id]]);
      expect((await owner.agentPlan.findUniqueOrThrow({ where: { id: plan.id } })).status).toBe('DONE');
    });

    it('un plan largo: el paso siguiente tiene identidad aunque la persona cerrara su sesión entre medias, y los permisos de ese momento', async () => {
      const roleId = await role('ia.usar', 'cerebro.ver');
      const approver = await person(roleId);
      await newPlan(approver, [readerStep(1), readerStep(2, 2)]);
      const status: number[] = [];
      work = async ({ env }) => {
        if (env.CHISMOSO_AGENT_TOKEN) status.push((await plugin(env).get('/me')).status);
      };
      await run();
      await as(approver).post('/auth/logout').expect(200);
      await owner.rolePermission.deleteMany({ where: { roleId, permission: { key: 'cerebro.ver' } } });
      await run();
      expect(status).toEqual([200, 200]);
      const [one, two] = calls.filter((c) => c.env.CHISMOSO_AGENT_TOKEN);
      expect(toolsOf(one)).toContain('knowledge_context');
      expect(toolsOf(two)).not.toContain('knowledge_context');
    });

    it('si quien lo aprobó ya no tiene acceso, el paso falla diciéndolo y Claude no arranca', async () => {
      const approver = await dueno();
      const plan = await newPlan(approver, [readerStep(1)]);
      await owner.user.update({ where: { id: approver.id }, data: { status: 'DESACTIVADO' } });
      await run();
      expect(calls.filter((c) => c.env.CHISMOSO_AGENT_TOKEN)).toEqual([]);
      expect(await owner.agentPlanStep.findFirstOrThrow({ where: { planId: plan.id } })).toMatchObject({ status: 'FAILED', error: NO_ACTOR });
    });

    it('una ejecución programada actúa por la persona de su objetivo', async () => {
      const p = await person(await role('ia.usar', 'cerebro.ver'));
      const goal = await owner.agentGoal.create({ data: { tenantId, userId: p.id, kind: 'CLIENT', title: 'Vigilar' } });
      const seen: unknown[] = [];
      work = async ({ env }) => {
        seen.push((await plugin(env).get('/me')).body.user?.id, (await plugin(env).get('/users')).status);
      };
      await worker.get(AgentRunsService, { strict: false }).tick();
      expect(seen).toEqual([p.id, 403]);
      const done = await owner.agentRun.findFirstOrThrow({ where: { goalId: goal.id } });
      expect(done.status).toBe('COMPLETED');
      await plugin(calls[0].env).get('/me').expect(401);
      const [event] = await owner.auditEvent.findMany({ where: { tenantId, entityId: done.id } });
      expect(event).toMatchObject({ action: 'agent_run.completed', userId: p.id, sessionId: `agent-run:${done.id}` });
    });
  });

  describe('memoria propuesta en el chat de otra persona (R4)', () => {
    it('solo entra en el chat de quien la originó hasta que alguien con permiso la confirma', async () => {
      const [vera, omar] = [await person(await role('ia.usar', 'cerebro.ver')), await person(await role('ia.usar', 'cerebro.ver', 'auditoria.ver'))];
      const ana = await dueno();
      const label = 'Solo neveras azules';
      let id = '';
      work = async ({ env }) => {
        id = (await plugin(env).post('/knowledge/proposals').send({ items: [{ type: 'Preference', label }] })).body.items[0].id;
      };
      await send(vera, await newChat(vera, 'agent'));
      const known = async (p: Person) => {
        let viaTools = '';
        work = async ({ env }) => {
          const get = async (path: string) => JSON.stringify((await plugin(env).get(path)).body);
          const root = (await owner.knowledgeNode.findFirstOrThrow({ where: { tenantId, type: 'Person' } })).id;
          viaTools = [
            await get('/knowledge/context?focus=neveras'), await get('/knowledge/nodes?q=neveras'),
            await get(`/knowledge/nodes/${id}/neighbors`), await get(`/knowledge/nodes/${root}/neighbors`), await get('/audit?pageSize=200'),
            await get('/knowledge/overview'), await get('/knowledge/export'), await get(`/knowledge/nodes/${id}`),
          ].join('\n');
        };
        const { call } = await send(p, await newChat(p, 'agent'));
        return [call.input.includes(label), viaTools.includes(label)];
      };
      expect(await known(vera)).toEqual([true, true]);
      expect(await known(omar)).toEqual([false, false]);
      // En la pantalla del cerebro sí se ve: ahí se decide.
      expect((await as(ana).get('/knowledge/nodes?q=azules').expect(200)).body.total).toBe(1);
      // Que el asistente de otra persona proponga lo mismo no lo confirma ni lo reescribe.
      work = async ({ env }) => void (await plugin(env).post('/knowledge/proposals').send({ items: [{ type: 'Preference', label: label.toUpperCase() }] }).expect(201));
      await send(omar, await newChat(omar, 'agent'));
      expect(await owner.knowledgeNode.findUniqueOrThrow({ where: { id } })).toMatchObject({ label, status: 'PENDING', userId: vera.id });
      await as(ana).patch(`/knowledge/nodes/${id}`).send({ decision: 'CONFIRM' }).expect(200);
      expect(await known(omar)).toEqual([true, true]);
    });
  });

  describe('canales de eventos abiertos (R2)', () => {
    const open = (p: Person, path = '/agent-plans/events') => openSse(app, path, { cookie: p.cookie, 'x-client-key': webKey() });

    it('se cierran al cerrar sesión, desactivar a la persona o cambiar sus permisos; el resto sigue', async () => {
      const roleId = await role('ia.usar', 'ia.aprobar');
      const changes: ((p: Person) => Promise<unknown>)[] = [
        (p) => as(p).post('/auth/logout').expect(200),
        (p) => owner.user.update({ where: { id: p.id }, data: { status: 'DESACTIVADO' } }),
        () => owner.rolePermission.deleteMany({ where: { roleId, permission: { key: 'ia.aprobar' } } }),
      ];
      const stays = await dueno();
      const kept = await open(stays);
      for (const change of changes) {
        const p = await person(roleId);
        const plan = await newPlan(p, [stepData(1)]);
        const streams = [await open(p), await open(p, `/agent-plans/${plan.id}/events`)];
        expect(streams.map((s) => s.status)).toEqual([200, 200]);
        await new Promise((r) => setTimeout(r, 400));
        expect(streams.map((s) => s.ended())).toEqual([false, false]);
        await change(p);
        await until(() => streams.every((s) => s.ended()), 'se cierran sus canales');
        await owner.agentPlan.delete({ where: { id: plan.id } });
      }
      expect(kept.ended()).toBe(false);
      kept.close();
    });

    it('la respuesta del chat en curso se detiene al cerrar la sesión, y lo dice', async () => {
      const p = await dueno();
      const id = await newChat(p, 'agent');
      let stop!: () => void;
      work = () => new Promise<void>((r) => (stop = r));
      const sending = as(p).post(`/assistant/sessions/${id}/messages`).send({ content: 'largo' }).then((r) => r);
      await until(() => calls.length === 1, 'arranca Claude');
      await as(p).post('/auth/logout').expect(200);
      const res = await sending;
      expect(res.text).toContain('"code":"access_lost"');
      expect(res.text).not.toContain('Detenido por la persona');
      const saved = await owner.assistantMessage.findFirstOrThrow({ where: { sessionId: id, role: 'SYSTEM' } });
      expect(saved.content).toMatch(/sesión se cerró o cambiaron tus permisos/);
      expect((await owner.assistantSession.findUniqueOrThrow({ where: { id } })).status).toBe('IDLE');
      stop();
    });
  });
});
