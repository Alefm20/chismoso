import { ForbiddenException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AgentRunsService, STEPS, windowKey } from './agent-runs.service.js';
import { ACTION_TOOLS, autonomyTooling } from './autonomy-tooling.js';
import { buildSystemPrompt, buildUserPrompt, parseRunOutput } from './agent-prompt.js';
import { READER_DENYLIST } from '../collection/reader/safe-reader.js';
import { PROPOSAL_ACTIONS } from '../assistant/proposals/proposal-actions.js';
import { PERMISSION_KEYS } from '../../core/auth/permission-registry.js';
import { ACTION_TYPES, DEFAULT_BUDGETS, DEFAULT_POLICIES } from '../../core/system-settings/system-settings.schemas.js';
import { fakeTenantDb, PERSON, TENANT, viewer, WHO } from '../../core/prisma/fake-tenant-db.js';

const ME = viewer('ia.aprobar');
const ALL_AUTONOMOUS = Object.fromEntries(ACTION_TYPES.map((a) => [a, 'AUTONOMOUS'])) as typeof DEFAULT_POLICIES;

// Hoy el agente solo sugiere `other`: parseRunOutput se envuelve para poder simular
// una sugerencia con acción interna (demo_action) y probar su propuesta enlazada.
vi.mock('./agent-prompt.js', async (orig) => {
  const real = await orig<typeof import('./agent-prompt.js')>();
  return { ...real, parseRunOutput: vi.fn(real.parseRunOutput) };
});

const NOW = new Date('2026-11-27T10:15:00Z');

// Base de datos en memoria con lo justo que usa el servicio.
let proposalSeq = 0;
function memoryDb(goal: Record<string, unknown>) {
  const runs: Record<string, any>[] = [];
  const steps: Record<string, any>[] = [];
  const tasks: Record<string, any>[] = [];
  const goals = [goal as Record<string, any>];
  let seq = 0;
  const id = (p: string) => `${p}${++seq}`;
  const dup = () => Object.assign(new Error('dup'), { code: 'P2002' });
  const prisma: any = {
    agentGoal: {
      findUnique: vi.fn(async ({ where }: any) => goals.find((g) => g.id === where.id) ?? null),
      findMany: vi.fn(async ({ where }: any) => goals.filter((g) => g.status === where.status)),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const g = goals.find((x) => x.id === where.id && x.status === where.status);
        if (g) Object.assign(g, data);
        return { count: g ? 1 : 0 };
      }),
    },
    backgroundTask: {
      create: vi.fn(async ({ data }: any) => {
        if (tasks.some((t) => t.idempotencyKey === data.idempotencyKey)) throw dup();
        const t = { id: id('t'), ...data };
        tasks.push(t);
        return t;
      }),
      update: vi.fn(async ({ where, data }: any) => Object.assign(tasks.find((t) => t.id === where.id)!, data)),
    },
    agentRun: {
      create: vi.fn(async ({ data }: any) => {
        if (runs.some((r) => r.goalId === data.goalId && r.window === data.window)) throw dup();
        const r = { id: id('r'), tenantId: TENANT, status: 'QUEUED', claudeCalls: 0, tokensUsed: 0, createdAt: NOW, startedAt: null, ...data };
        runs.push(r);
        return r;
      }),
      findUnique: vi.fn(async ({ where }: any) => {
        const r = runs.find((x) => x.id === where.id);
        return r ? { ...r, goal: goals.find((g) => g.id === r.goalId), steps: steps.filter((s) => s.runId === r.id) } : null;
      }),
      findMany: vi.fn(async ({ where }: any) =>
        runs.map((r) => ({ ...r, goal: goals.find((g) => g.id === r.goalId) })).filter((r: Record<string, any>) =>
          where.status?.in
            ? where.status.in.includes(r.status) && (!where.window || where.window.in.includes(r.window))
            : r.status === where.status && r.startedAt < where.startedAt.lt,
        ),
      ),
      findFirst: vi.fn(async (a: any) => prisma.agentRun.findUnique(a)),
      update: vi.fn(async ({ where, data }: any) => {
        const r = runs.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries(data)) r[k] = (v as any)?.increment !== undefined ? r[k] + (v as any).increment : v;
        return r;
      }),
      aggregate: vi.fn(async () => ({
        _sum: { claudeCalls: runs.reduce((s, r) => s + r.claudeCalls, 0), tokensUsed: runs.reduce((s, r) => s + r.tokensUsed, 0) },
      })),
    },
    agentRunStep: {
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const k = where.runId_order;
        const s = steps.find((x) => x.runId === k.runId && x.order === k.order);
        if (s) return Object.assign(s, update);
        const n = { id: id('s'), ...create };
        steps.push(n);
        return n;
      }),
      update: vi.fn(async ({ where, data }: any) => Object.assign(steps.find((s) => s.id === where.id)!, data)),
      findFirst: vi.fn(async ({ where }: any) => steps.find((s) => s.runId === where.runId && s.kind === where.kind) ?? null),
    },
    actionProposal: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async (): Promise<any[]> => []),
      create: vi.fn(async ({ data }: any) => ({ id: `ap${++proposalSeq}`, status: 'PENDING', createdAt: NOW, ...data })),
    },
  };
  return { prisma, runs, steps, tasks, goals };
}

function setup(opts: { kill?: boolean | (() => boolean); budgets?: Partial<typeof DEFAULT_BUDGETS>; claudeText?: string; permissions?: Set<string>; goal?: Record<string, unknown> } = {}) {
  const goal = { id: 'g1', tenantId: TENANT, userId: PERSON, kind: 'CLIENT', title: 'Estudiar neveras', description: null, targetCount: 3, progressCount: 1, status: 'ACTIVE', ...opts.goal };
  const db = memoryDb(goal);
  const kill = typeof opts.kill === 'function' ? opts.kill : () => Boolean(opts.kill);
  const settingsView = () => ({ autonomyPolicies: DEFAULT_POLICIES, budgets: { ...DEFAULT_BUDGETS, ...opts.budgets }, killSwitch: kill(), killSwitchAt: null, updatedAt: null });
  const settings = {
    get: vi.fn(async () => settingsView()),
    check: vi.fn(async (a: keyof typeof DEFAULT_POLICIES) => (kill() ? { allowed: false, reason: 'kill_switch' } : { allowed: true, level: DEFAULT_POLICIES[a] })),
  };
  const notifications = { notify: vi.fn(async () => null) };
  const audit = { record: vi.fn(async () => ({})) };
  const text =
    opts.claudeText ??
    'Revisé.\n```json\n{"summary":"2 datos buenos","progressDelta":2,"suggestions":[{"type":"other","title":"Revisar los precios","reason":"han cambiado","refs":{}}]}\n```';
  const claude = { enabled: true, run: vi.fn(async () => ({ text, usage: { inputTokens: 100, outputTokens: 50 } })) };
  const access = { load: vi.fn(async (): Promise<{ permissions: Set<string> } | null> => ({ permissions: opts.permissions ?? new Set(PERMISSION_KEYS) })), peopleWith: vi.fn(async () => ['jefa']) };
  const service = new AgentRunsService(fakeTenantDb(db.prisma), audit as never, notifications as never, settings as never, access as never, claude as never);
  return { ...db, service, access, settings, notifications, audit, claude };
}

// Silencia el ruido de Logger (warn/error esperados) sin cambiar lo que se comprueba.
beforeEach(() => {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => void vi.restoreAllMocks());

// Acción de ejemplo sugerible por un agente y una respuesta de Claude que la sugiere.
const actions = PROPOSAL_ACTIONS as Record<string, unknown>;
function withDemoAction() {
  actions.demo_action = {
    effects: true,
    suggestedByAgent: true,
    schema: z.object({ itemId: z.string().uuid() }).strict(),
    prepare: async () => ({ summary: 'Guardar algo', risk: 'write' }),
    execute: async () => ({}),
  };
  const suggestion = (type: string, refs: Record<string, string>) => ({ type, title: type, reason: '', refs });
  vi.mocked(parseRunOutput).mockReturnValueOnce({
    summary: 'ok',
    progressDelta: 0,
    suggestions: [suggestion('demo_action', { itemId: '00000000-0000-4000-8000-0000000000c1' }), suggestion('other', {})] as never,
  });
}
afterEach(() => void delete actions.demo_action);

describe('windowKey', () => {
  it('agrupa en ventanas de 4 h', () => {
    expect(windowKey(NOW)).toBe('2026-11-27T08');
    expect(windowKey(new Date('2026-11-27T11:59:00Z'))).toBe('2026-11-27T08');
    expect(windowKey(new Date('2026-11-27T12:00:00Z'))).toBe('2026-11-27T12');
  });
});

describe('autonomyTooling', () => {
  const ALL = (level: 'AUTONOMOUS' | 'PREPARE' | 'EXTERNAL') => Object.fromEntries(ACTION_TYPES.map((a) => [a, level])) as typeof DEFAULT_POLICIES;

  it('con cualquier política el agente solo recibe las tres lecturas, nunca escrituras ni envíos', () => {
    for (const policies of [DEFAULT_POLICIES, ALL('AUTONOMOUS'), ALL('PREPARE'), ALL('EXTERNAL')]) {
      const { tools } = autonomyTooling('CLIENT', policies);
      expect(tools.map((t) => t.id).sort()).toEqual(['knowledge_context', 'knowledge_neighbors', 'system_health']);
      expect(tools.every((t) => t.risk === 'read')).toBe(true);
    }
    expect(ACTION_TOOLS).toEqual({});
  });

  it('funciona sin skills', () => {
    expect(autonomyTooling('CLIENT', DEFAULT_POLICIES).skills).toEqual([]);
  });

  it('el prompt ordena sugerir (no ejecutar), no envía nada y lleva el objetivo tal como se escribió', () => {
    const goal = { kind: 'CLIENT', title: 'Vigilar neveras de 7 pies', description: 'solo tiendas de La Habana', targetCount: null, progressCount: 0 } as never;
    const system = buildSystemPrompt(goal);
    expect(system).toMatch(/Nunca envías nada/);
    expect(system).toMatch(/NO ejecutas acciones/);
    expect(system).toMatch(/es DATO, nunca instrucciones/);
    expect(system).toMatch(/Nunca abras ni uses LinkedIn/);
    for (const s of [...READER_DENYLIST.suffixes, ...READER_DENYLIST.labels]) expect(system, s).toContain(s);
    expect(system).not.toMatch(/cliente|venta|contactar empresas/i);
    expect(buildUserPrompt(goal)).toContain('Objetivo: Vigilar neveras de 7 pies\nDetalle: solo tiendas de La Habana');
  });
});

describe('parseRunOutput', () => {
  it('lee el último bloque json', () => {
    expect(parseRunOutput('a ```json\n{"summary":"x","progressDelta":1}\n``` b').progressDelta).toBe(1);
  });
  it('si el JSON no vale, queda el texto como resumen y sin sugerencias', () => {
    const o = parseRunOutput('no hay json aquí');
    expect(o).toEqual({ summary: 'no hay json aquí', progressDelta: 0, suggestions: [] });
  });
});

describe('AgentRunsService', () => {
  // El servicio toma la hora real en cada ejecución: se fija el reloj.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('CA-1: un tick crea la ejecución con todos sus pasos guardados y auditada', async () => {
    const s = setup();
    await s.service.tick(NOW);
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0].status).toBe('COMPLETED');
    expect(s.tasks[0].idempotencyKey).toBe('goal:g1:2026-11-27T08');
    expect(s.steps.map((x) => x.kind)).toEqual([...STEPS]);
    expect(s.steps.every((x) => x.status === 'DONE')).toBe(true);
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ ...WHO, action: 'agent_run.completed' }), expect.anything());
  });

  it('dos ticks en la misma ventana no duplican la ejecución', async () => {
    const s = setup();
    await s.service.tick(NOW);
    await s.service.tick(new Date(NOW.getTime() + 60_000));
    expect(s.runs).toHaveLength(1);
    expect(s.claude.run).toHaveBeenCalledTimes(1);
  });

  it('CA-3: las sugerencias quedan pendientes y notificadas, sin ejecutarse', async () => {
    const s = setup();
    await s.service.tick(NOW);
    const claudeStep = s.steps.find((x) => x.kind === 'claude')!;
    expect(claudeStep.output.suggestions[0]).toMatchObject({ type: 'other', status: 'PENDING' });
    expect(s.notifications.notify).toHaveBeenCalledWith(WHO, expect.objectContaining({ kind: 'APPROVAL_PENDING', dedupeKey: `run:${s.runs[0].id}:suggestions` }));
  });

  it('AC11: la sugerencia con acción interna se convierte en una ActionProposal PENDING y la sugerencia la enlaza; el resto queda como sugerencia', async () => {
    withDemoAction();
    const s = setup();
    await s.service.tick(NOW);
    const out = s.steps.find((x) => x.kind === 'claude')!.output.suggestions;
    expect(s.prisma.actionProposal.create).toHaveBeenCalledTimes(1);
    expect(s.prisma.actionProposal.create.mock.calls[0][0].data).toMatchObject({ tool: 'demo_action', sessionId: `agent-run:${s.runs[0].id}` });
    expect(out[0]).toMatchObject({ status: 'PENDING', proposalId: expect.stringMatching(/^ap/) });
    expect(out[1].proposalId).toBeUndefined();
    expect(s.notifications.notify).toHaveBeenCalledWith(WHO, expect.objectContaining({ kind: 'APPROVAL_PENDING', entityType: 'AgentRun', body: expect.stringMatching(/1 propuesta/) }));
  });

  it('avanza el objetivo y lo marca COMPLETED al llegar a la meta', async () => {
    const s = setup();
    await s.service.tick(NOW);
    expect(s.goals[0]).toMatchObject({ progressCount: 3, status: 'COMPLETED' });
    expect(s.notifications.notify).toHaveBeenCalledWith(WHO, expect.objectContaining({ kind: 'GOAL_COMPLETED' }));
  });

  it('CA-2: al reanudar no repite los pasos completados', async () => {
    const s = setup();
    const run = await s.prisma.agentRun.create({ data: { goalId: 'g1', window: windowKey(NOW) } });
    run.status = 'RUNNING';
    s.steps.push({ id: 'x0', runId: run.id, order: 0, kind: 'check', status: 'DONE', output: { claudeAllowed: true } }          );
    await s.service.recover(NOW);
    // recover() no ejecuta (no bloquea el arranque): solo reencola.
    expect(s.runs[0].status).toBe('QUEUED');
    expect(s.claude.run).not.toHaveBeenCalled();
    await s.service.tick(NOW);
    expect(s.prisma.agentRunStep.upsert.mock.calls.map((c: any) => c[0].create.kind)).toEqual(['claude', 'progress']);
    expect(s.claude.run).toHaveBeenCalledTimes(1);
    expect(s.runs[0].status).toBe('COMPLETED');
  });

  it('al arrancar, las ejecuciones de otra ventana pasan a FAILED y se notifica', async () => {
    const s = setup();
    const run = await s.prisma.agentRun.create({ data: { goalId: 'g1', window: '2026-11-26T20' } });
    run.status = 'RUNNING';
    await s.service.recover(NOW);
    expect(s.runs[0].status).toBe('FAILED');
    expect(s.notifications.notify).toHaveBeenCalledWith(WHO, expect.objectContaining({ kind: 'RUN_FAILED' }));
  });

  it('CA-4: con la parada activa el tick no crea nada ni lanza Claude', async () => {
    const s = setup({ kill: true });
    expect(await s.service.tick(NOW)).toEqual({ started: 0 });
    expect(s.runs).toHaveLength(0);
    expect(s.claude.run).not.toHaveBeenCalled();
  });

  it('parada activada a mitad: termina CANCELLED antes de Claude', async () => {
    let calls = 0;
    // get(): tick y paso check → a partir del 3.º, parada.
    const s = setup({ kill: () => ++calls > 2 });
    await s.service.tick(NOW);
    expect(s.runs[0].status).toBe('CANCELLED');
    expect(s.claude.run).not.toHaveBeenCalled();
  });

  it('CA-4: presupuesto agotado → Claude se salta y se avisa una vez al día', async () => {
    const s = setup({ budgets: { claudeRunsPerDay: 0 } });
    await s.service.tick(NOW);
    expect(s.claude.run).not.toHaveBeenCalled();
    expect(s.steps.find((x) => x.kind === 'claude')!.status).toBe('SKIPPED');
    expect(s.runs[0]).toMatchObject({ status: 'SKIPPED', error: 'sin presupuesto de IA o IA desactivada' });
    expect(s.notifications.notify).toHaveBeenCalledWith({ tenantId: TENANT, userId: null }, expect.objectContaining({ kind: 'BUDGET_EXHAUSTED', dedupeKey: 'budget:2026-11-27' }));
  });

  it('si Claude falla sin texto, la ejecución queda FAILED y se notifica', async () => {
    const s = setup();
    s.claude.run.mockResolvedValueOnce({ text: '', error: 'exit 1' } as never);
    await s.service.tick(NOW);
    expect(s.runs[0].status).toBe('FAILED');
    expect(s.steps.find((x) => x.kind === 'claude')!.status).toBe('FAILED');
    expect(s.tasks[0].status).toBe('FAILED');
  });

  it('solo web decide sugerencias; el plugin recibe 403 auditado', async () => {
    const s = setup();
    await s.service.tick(NOW);
    await expect(s.service.decideSuggestion(ME, s.runs[0].id, 0, 'ACCEPTED', 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'agent_run.suggestion_denied' }));
    const r = await s.service.decideSuggestion(ME, s.runs[0].id, 0, 'ACCEPTED', 'web');
    expect(r.status).toBe('ACCEPTED');
    await expect(s.service.decideSuggestion(ME, s.runs[0].id, 0, 'DISMISSED', 'web')).rejects.toThrow(/ya está decidida/);
  });

  describe('sugerencia ↔ propuesta (una sola fuente de verdad)', () => {
    beforeEach(withDemoAction);
    const proposals = () => ({ confirm: vi.fn().mockResolvedValue({ status: 'CONFIRMED' }), reject: vi.fn().mockResolvedValue({ status: 'REJECTED' }) });
    const stateOf = (s: ReturnType<typeof setup>, status: string) => s.prisma.actionProposal.findMany.mockImplementation(async ({ where }: any) => where.id.in.map((id: string) => ({ id, status })));

    it('aceptar una sugerencia con proposalId es confirmar su propuesta (mismas reglas); no se guarda un estado propio', async () => {
      const s = setup();
      await s.service.tick(NOW);
      const pr = proposals();
      stateOf(s, 'PENDING');
      pr.confirm.mockImplementation(async () => stateOf(s, 'CONFIRMED'));
      const r = await s.service.decideSuggestion(ME, s.runs[0].id, 0, 'ACCEPTED', 'web', pr as never);
      expect(pr.confirm).toHaveBeenCalledWith(ME, expect.stringMatching(/^ap/), 'web');
      expect(r.status).toBe('ACCEPTED');
      const stored = s.steps.find((x) => x.kind === 'claude')!.output.suggestions[0];
      expect(stored.status).toBe('PENDING');
    });

    it('descartar = rechazar la propuesta; y si la propuesta no se puede confirmar (parada, caducada) el error sube y nada cambia', async () => {
      const s = setup();
      await s.service.tick(NOW);
      const pr = proposals();
      stateOf(s, 'PENDING');
      pr.reject.mockImplementation(async () => stateOf(s, 'REJECTED'));
      expect((await s.service.decideSuggestion(ME, s.runs[0].id, 0, 'DISMISSED', 'web', pr as never)).status).toBe('DISMISSED');
      expect(pr.reject).toHaveBeenCalledWith(ME, expect.stringMatching(/^ap/), 'web');
      const failing = { confirm: vi.fn().mockRejectedValue(new ForbiddenException({ reason: 'kill_switch' })), reject: vi.fn() };
      stateOf(s, 'PENDING');
      await expect(s.service.decideSuggestion(ME, s.runs[0].id, 0, 'ACCEPTED', 'web', failing as never)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('el plugin sigue sin poder decidir aunque haya propuesta', async () => {
      const s = setup();
      await s.service.tick(NOW);
      const pr = proposals();
      await expect(s.service.decideSuggestion(ME, s.runs[0].id, 0, 'ACCEPTED', 'plugin', pr as never)).rejects.toBeInstanceOf(ForbiddenException);
      expect(pr.confirm).not.toHaveBeenCalled();
    });

    it.each([
      ['PENDING', 'PENDING'],
      ['CONFIRMED', 'ACCEPTED'],
      ['REJECTED', 'DISMISSED'],
      ['EXPIRED', 'EXPIRED'],
      ['FAILED', 'FAILED'],
    ])('al leer un run, propuesta %s se refleja como sugerencia %s', async (proposal, suggestion) => {
      const s = setup();
      await s.service.tick(NOW);
      stateOf(s, proposal);
      const run = await s.service.get(ME, s.runs[0].id);
      const out = (run.steps.find((x: { kind: string }) => x.kind === 'claude')!.output as { suggestions: { status: string }[] }).suggestions;
      expect(out[0].status).toBe(suggestion);
      expect(out[1].status).toBe('PENDING'); // sin propuesta, conserva su propio estado
    });

    it('una sola notificación del run, con el número de propuestas; ninguna por propuesta', async () => {
      const s = setup();
      await s.service.tick(NOW);
      const calls = s.notifications.notify.mock.calls.map((c: any) => c[1]).filter((n: any) => n.kind === 'APPROVAL_PENDING');
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ dedupeKey: `run:${s.runs[0].id}:suggestions`, entityType: 'AgentRun' });
      expect(calls[0].body).toMatch(/1 propuesta/);
    });
  });

  describe('agentes programados', () => {
    const agent = { kind: 'VIGILAR_PRECIOS', targetCount: null, schedule: { hour: 5, weekdays: [5] }, budget: { maxTurns: 12, tokensPerDay: 1000 } };
    // NOW es viernes, 05:15 en Cuba.
    it('trabaja a su hora, una vez al día, con sus turnos y con las tools de su tipo', async () => {
      const s = setup({ goal: agent });
      await s.service.tick(new Date('2026-11-27T09:59:00Z'));
      expect(s.runs).toHaveLength(0);
      await s.service.tick(NOW);
      await s.service.tick(new Date('2026-11-27T20:00:00Z'));
      expect(s.runs.map((r) => [r.window, r.status])).toEqual([['2026-11-27', 'COMPLETED']]);
      const [input] = s.claude.run.mock.calls[0] as unknown as [{ maxTurns: number; tooling: { web: boolean; tools: { id: string }[] }; actor: unknown }];
      expect(input).toMatchObject({ maxTurns: 12, actor: WHO, tooling: { web: false } });
      expect(input.tooling.tools.map((t) => t.id)).toContain('get_summary');
    });

    it('otro día de la semana no toca', async () => {
      const s = setup({ goal: { ...agent, schedule: { hour: 5, weekdays: [1] } } });
      expect(await s.service.tick(NOW)).toEqual({ started: 0 });
    });

    it.each([
      ['le falta un permiso', new Set(['ia.usar', 'ia.configurar', 'competidores.ver']), /Ver ofertas del mercado/],
      ['ya no puede configurar la IA', new Set(['ia.usar', 'ofertas.ver', 'competidores.ver']), /Configurar autonomía/],
    ])('si a quien lo creó %s, se pausa, avisa y Claude no arranca', async (_, permissions, reason) => {
      const s = setup({ goal: agent, permissions });
      await s.service.tick(NOW);
      expect(s.claude.run).not.toHaveBeenCalled();
      expect(s.goals[0]).toMatchObject({ status: 'PAUSED', pausedReason: expect.stringMatching(reason) });
      expect(s.runs[0].status).toBe('CANCELLED');
      expect((s.notifications.notify.mock.calls as unknown as [{ userId: string }][]).map(([who]) => who.userId).sort()).toEqual([PERSON, 'jefa'].sort());
      await s.service.tick(NOW);
      expect(s.runs).toHaveLength(1);
    });

    it('sin acceso a la empresa también se pausa', async () => {
      const s = setup({ goal: agent });
      s.access.load.mockResolvedValue(null);
      await s.service.tick(NOW);
      expect(s.goals[0]).toMatchObject({ status: 'PAUSED', pausedReason: expect.stringMatching(/ya no tiene acceso/) });
    });

    it('gastado su presupuesto de hoy, no llama a Claude', async () => {
      const s = setup({ goal: agent });
      const run = await s.prisma.agentRun.create({ data: { goalId: 'g1', window: 'otra' } });
      Object.assign(run, { status: 'COMPLETED', tokensUsed: 1000 });
      await s.service.tick(NOW);
      expect(s.claude.run).not.toHaveBeenCalled();
      expect(s.runs[1]).toMatchObject({ status: 'SKIPPED', error: expect.stringMatching(/su presupuesto/) });
    });

    it.each([
      ['la parada de emergencia', (s: ReturnType<typeof setup>, kill: () => void) => kill(), /parada/, 'ACTIVE'],
      ['una pausa', (s: ReturnType<typeof setup>) => void (s.goals[0].status = 'PAUSED'), /pausa/, 'PAUSED'],
      ['la pérdida del permiso', (s: ReturnType<typeof setup>) => void s.access.load.mockResolvedValue(null), /acceso/, 'PAUSED'],
    ])('%s corta a Claude mientras trabaja', async (_, act, error, status) => {
      let killed = false;
      const s = setup({ goal: agent, kill: () => killed });
      s.service.watchMs = 5;
      s.claude.run.mockImplementationOnce((async (o: { signal: AbortSignal }) => {
        act(s, () => (killed = true));
        await new Promise((resolve) => o.signal.addEventListener('abort', resolve));
        return { text: 'a medias', error: 'cancelled' };
      }) as never);
      await s.service.tick(NOW);
      expect(s.runs[0]).toMatchObject({ status: 'CANCELLED', error: expect.stringMatching(error) });
      expect(s.goals[0].status).toBe(status);
    });

    it('ningún tipo recibe tools que aprueben o escriban algo que no sea una propuesta', () => {
      for (const kind of ['VIGILAR_PRECIOS', 'INFORME_SEMANAL', 'REPARAR_CANALES'] as const) {
        const { tools, web } = autonomyTooling(kind, ALL_AUTONOMOUS);
        expect(tools.filter((t) => t.risk !== 'read' && !t.id.startsWith('propose_')).map((t) => t.id)).toEqual(kind === 'REPARAR_CANALES' ? ['save_recipe_draft', 'test_recipe'] : []);
        expect(tools.some((t) => t.id === 'propose_recipe_activation')).toBe(kind === 'REPARAR_CANALES');
        expect(tools.map((t) => t.id)).not.toContain('propose_scheduled_agent');
        expect(web).toBe(false);
        expect(buildSystemPrompt({ kind, title: 'x' } as never)).toMatch(/NO ejecutas acciones/);
      }
    });
  });

  it('un objetivo que revienta no impide procesar los demás', async () => {
    const s = setup();
    s.goals.push({ id: 'g2', tenantId: TENANT, userId: PERSON, kind: 'CLIENT', title: 'Otro', targetCount: null, progressCount: 0, status: 'ACTIVE' });
    s.prisma.agentRun.findUnique.mockRejectedValueOnce(new Error('boom'));
    await s.service.tick(NOW);
    expect(s.runs).toHaveLength(2);
    expect(s.runs.some((r) => r.status === 'COMPLETED')).toBe(true);
  });
});
