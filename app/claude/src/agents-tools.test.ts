import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

async function connect(response: unknown) {
  const calls: { path: string; body: unknown }[] = [];
  const fetchFn = (async (url: URL, init?: RequestInit) => {
    calls.push({ path: `${init?.method ?? 'GET'} ${new URL(url).pathname}`, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(response);
  }) as unknown as typeof fetch;
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', agentToken: 'token-de-prueba', fetchFn }), { sessionId: 's1' }).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: Boolean(r.isError), text: (r.content as { text: string }[])[0].text };
  };
  return { calls, call };
}

describe('list_scheduled_agents', () => {
  it('filtra por estado y da el motivo de la pausa, sin ids de personas', async () => {
    const goal = { id: 'g1', userId: 'u1', tenantId: 't1', kind: 'VIGILAR_PRECIOS', title: 'Vigilar', status: 'PAUSED', pausedReason: 'falta un permiso', createdBy: { id: 'u1', name: 'Ana' }, nextRunAt: null, lastRun: null };
    const { calls, call } = await connect([goal, { ...goal, id: 'g2', status: 'ACTIVE' }]);
    const r = await call('list_scheduled_agents', { status: 'PAUSED' });
    expect(calls[0].path).toBe('GET /goals');
    expect(JSON.parse(r.text)).toMatchObject({ total: 1, agents: [{ id: 'g1', pausedReason: 'falta un permiso', createdBy: 'Ana' }] });
    expect(r.text).not.toMatch(/u1|t1/);
  });
});

describe('propose_scheduled_agent', () => {
  it('solo crea una propuesta, con su conversación', async () => {
    const { calls, call } = await connect({ id: 'p1', waitsFor: 'approver' });
    await call('propose_scheduled_agent', { kind: 'VIGILAR_PRECIOS', title: 'Vigilar paneles', minChangePct: 3 });
    expect(calls).toEqual([
      { path: 'POST /assistant/proposals', body: { tool: 'create_scheduled_agent', params: { kind: 'VIGILAR_PRECIOS', title: 'Vigilar paneles', params: { minChangePct: 3 } }, sessionId: 's1' } },
    ]);
  });

  it('un tipo o una hora que no existen no llegan a la API', async () => {
    const { calls, call } = await connect({});
    expect((await call('propose_scheduled_agent', { kind: 'CLIENT', title: 'Libre' })).isError).toBe(true);
    expect((await call('propose_scheduled_agent', { kind: 'INFORME_SEMANAL', title: 'Informe', schedule: { hour: 24, weekdays: [1] } })).isError).toBe(true);
    expect(calls).toEqual([]);
  });
});
