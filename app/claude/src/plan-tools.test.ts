import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

type Call = { method: string; url: URL; body: unknown };

function recorder(respond: (c: Call) => Response) {
  const calls: Call[] = [];
  const fetchFn = (async (url: URL, init?: RequestInit) => {
    const c = { method: init?.method ?? 'GET', url: new URL(url), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    return respond(c);
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}

async function connect(fetchFn: typeof fetch, opts: { sessionId?: string; allowedTools?: Set<string> } = {}) {
  const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', fetchFn });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(api, opts).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  return client;
}

const textOf = (r: Awaited<ReturnType<Client['callTool']>>) => (r.content as { type: string; text: string }[])[0].text;

const PLAN = {
  skill: 'buscar-empleadores',
  title: 'Buscar empresas con mi stack',
  questions: [{ question: '¿Zona?', answer: 'Valencia' }],
  contemplates: ['Buscar y guardar empresas como objetivo.'],
  limits: { run_osm_search: 2, create_company_target: 15 },
  budget: { maxClaudeCalls: 6, maxTurnsPerStep: 20, maxMinutes: 30 },
  steps: [
    { order: 1, wave: 1, subagentType: 'buscador-empleadores', title: 'Buscar', instructions: 'Busca empresas en Valencia', dependsOn: [] },
    { order: 2, wave: 2, subagentType: 'evaluador-empresa', title: 'Evaluar', instructions: 'Puntúa las guardadas', dependsOn: [1] },
  ],
};

describe('propose_plan', () => {
  it('hace POST /agent-plans con el plan y la sesión, y devuelve id, hash y estado', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'p1', hash: 'h1', status: 'PROPOSED', steps: [] }, { status: 201 }));
    const client = await connect(fetchFn, { sessionId: 'sess-1' });
    const r = await client.callTool({ name: 'propose_plan', arguments: PLAN });
    expect(r.isError).toBeFalsy();
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url.pathname).toBe('/agent-plans');
    expect(calls[0].body).toEqual({ ...PLAN, sessionId: 'sess-1', origin: 'CHAT' });
    expect(JSON.parse(textOf(r))).toMatchObject({ id: 'p1', hash: 'h1', status: 'PROPOSED' });
  });

  it('sin sesión no envía sessionId; acepta origin USER_REQUEST', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'p2', hash: 'h2', status: 'PROPOSED' }));
    const client = await connect(fetchFn);
    await client.callTool({ name: 'propose_plan', arguments: { ...PLAN, origin: 'USER_REQUEST' } });
    expect(calls[0].body).toEqual({ ...PLAN, origin: 'USER_REQUEST' });
  });

  it('rechaza un plan sin pasos o con un tope inválido sin llamar a la API', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({}));
    const client = await connect(fetchFn);
    expect((await client.callTool({ name: 'propose_plan', arguments: { ...PLAN, steps: [] } })).isError).toBe(true);
    expect((await client.callTool({ name: 'propose_plan', arguments: { ...PLAN, limits: { run_osm_search: 0 } } })).isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('si la API falla devuelve un error legible', async () => {
    const { fetchFn } = recorder(() => Response.json({ message: 'plan inválido' }, { status: 400 }));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'propose_plan', arguments: PLAN });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('plan inválido');
  });

  it('respeta FINDWORK_TOOLS: no se registra si no está permitida', async () => {
    const { fetchFn } = recorder(() => Response.json({}));
    const off = await connect(fetchFn, { allowedTools: new Set(['system_health']) });
    expect((await off.listTools()).tools.map((t) => t.name)).not.toContain('propose_plan');
    const on = await connect(fetchFn, { allowedTools: new Set(['propose_plan']) });
    expect((await on.listTools()).tools.map((t) => t.name)).toEqual(['propose_plan']);
  });
});

const PID = '11111111-1111-4111-8111-111111111111';
const DETAIL = {
  id: PID,
  title: 'Buscar empleadores',
  status: 'RUNNING',
  summary: null,
  error: null,
  tokensUsed: 120,
  startedAt: '2026-12-15T10:00:00.000Z',
  finishedAt: null,
  steps: [
    {
      order: 1, wave: 1, subagentType: 'buscador-empleadores', title: 'Buscar', instructions: 'x'.repeat(3000), status: 'DONE', currentAction: null,
      report: { status: 'DONE', summary: '5 empresas', findings: ['a'], refs: { Company: ['c1', 'c2'] } }, tokensUsed: 100, claudeCalls: 1,
      startedAt: '2026-12-15T10:00:00.000Z', finishedAt: '2026-12-15T10:01:00.000Z', error: null,
      actions: [
        { tool: 'run_osm_search', input: '{"q":"x"}', result: 'r'.repeat(1000), ok: true, startedAt: '2026-12-15T10:00:01.000Z', finishedAt: '2026-12-15T10:00:03.000Z' },
        { tool: 'create_company_target', input: null, result: 'duplicada', ok: false, startedAt: '2026-12-15T10:00:04.000Z', finishedAt: '2026-12-15T10:00:05.000Z' },
      ],
    },
    { order: 2, wave: 2, subagentType: 'evaluador-empresa', title: 'Evaluar', status: 'RUNNING', currentAction: 'get_company', report: null, tokensUsed: 20, claudeCalls: 1, startedAt: '2026-12-15T10:01:00.000Z', finishedAt: null, error: null, actions: [] },
  ],
};

describe('seguimiento de planes (solo lectura)', () => {
  it('list_active_plans junta la actividad y los planes recientes', async () => {
    const { calls, fetchFn } = recorder((c) =>
      c.url.pathname.endsWith('/activity') ? Response.json({ plans: [{ id: PID, title: 'Buscar empleadores', status: 'RUNNING' }], steps: [{ planId: PID, order: 2, status: 'RUNNING', currentAction: 'get_company' }] }) : Response.json({ items: [DETAIL], total: 1 }),
    );
    const client = await connect(fetchFn);
    const res = await client.callTool({ name: 'list_active_plans', arguments: {} });
    expect(res.isError).toBeFalsy();
    const data = JSON.parse(textOf(res));
    expect(data.active.steps[0]).toEqual({ planId: PID, order: 2, status: 'RUNNING', currentAction: 'get_company' });
    expect(data.recent[0]).toMatchObject({ id: PID, status: 'RUNNING', steps: 2, done: 1 });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}${c.url.search}`).sort()).toEqual(['GET /agent-plans/activity', 'GET /agent-plans?limit=5']);
  });

  it('get_plan_status resume cada paso sin instrucciones ni registro', async () => {
    const { fetchFn } = recorder(() => Response.json(DETAIL));
    const client = await connect(fetchFn);
    const text = textOf(await client.callTool({ name: 'get_plan_status', arguments: { planId: PID } }));
    const data = JSON.parse(text);
    expect(text).not.toContain('xxxx');
    expect(JSON.parse(textOf(await (await connect(recorder(() => Response.json({ ...DETAIL, error: 'e'.repeat(5000) })).fetchFn)).callTool({ name: 'get_plan_status', arguments: { planId: PID } }))).error).toHaveLength(300);
    expect(data.steps[0]).toMatchObject({ status: 'DONE', report: { summary: '5 empresas', refs: { Company: 2 } }, actions: 2 });
    expect(data.steps[1]).toMatchObject({ status: 'RUNNING', currentAction: 'get_company' });
  });

  it('get_plan_step_log devuelve las acciones recortadas con duración y resultado', async () => {
    const { fetchFn } = recorder(() => Response.json(DETAIL));
    const client = await connect(fetchFn);
    const data = JSON.parse(textOf(await client.callTool({ name: 'get_plan_step_log', arguments: { planId: PID, order: 1 } })));
    expect(data.actions).toHaveLength(2);
    expect(data.actions[0]).toMatchObject({ tool: 'run_osm_search', ok: true, ms: 2000 });
    expect(data.actions[0].result).toHaveLength(300);
    expect(data.actions[1]).toMatchObject({ ok: false, result: 'duplicada' });
  });

  it('get_plan_step_log con un paso inexistente da error', async () => {
    const { fetchFn } = recorder(() => Response.json(DETAIL));
    const client = await connect(fetchFn);
    expect((await client.callTool({ name: 'get_plan_step_log', arguments: { planId: PID, order: 9 } })).isError).toBe(true);
  });
});

describe('propose_cancel_plan', () => {
  it('solo crea una propuesta cancel_plan con la sesión; no llama a /cancel', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'prop1', status: 'PENDING' }, { status: 201 }));
    const client = await connect(fetchFn, { sessionId: 's1' });
    const res = await client.callTool({ name: 'propose_cancel_plan', arguments: { planId: PID } });
    expect(res.isError).toBeFalsy();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST', body: { tool: 'cancel_plan', params: { planId: PID }, sessionId: 's1' } });
    expect(calls[0].url.pathname).toBe('/assistant/proposals');
  });
});
