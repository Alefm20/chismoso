import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

async function connect(routes: Record<string, unknown>, status = 200) {
  const calls: { method: string; path: string; query: Record<string, string>; body: unknown }[] = [];
  const fetchFn = (async (url: URL, init?: RequestInit) => {
    const u = new URL(url);
    calls.push({ method: init?.method ?? 'GET', path: u.pathname, query: Object.fromEntries(u.searchParams), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(routes[u.pathname] ?? {}, { status });
  }) as unknown as typeof fetch;
  const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', agentToken: 'token-de-prueba', fetchFn });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(api, { sessionId: 's1' }).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { text: string }[])[0].text;
    return { isError: Boolean(r.isError), text, data: r.isError ? null : JSON.parse(text) };
  };
  return { calls, call };
}

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const channel = (over: object = {}) => ({
  id: ID, name: 'Tienda', type: 'COMPETIDOR', baseUrl: 'https://t.example', status: 'ACTIVO', health: 'OK', competitorId: ID, offerCount: 3, dailyHour: 6, method: 'JSON_API', recipeVersion: 2,
  nextRunAt: null, lastRun: null, lastSuccessAt: null, ...over,
});
const run = {
  id: ID, channel: { id: ID, name: 'Tienda' }, status: 'FALLIDA', queued: false, scheduledFor: '2026-12-23', requestedBy: OTHER, startedAt: 'a', endedAt: 'b', recipeVersion: 2, pagesVisited: 1, itemsExtracted: 3, itemsWithoutPrice: 0,
  summary: { stopReason: 'BLOCKED', complete: false, health: 'ROTO', newOffers: 0, priceChanges: 0, absences: { counted: false, reason: 'INCOMPLETE', absent: 0, retired: 0 } },
  errors: Array.from({ length: 12 }, () => ({ code: 'BLOCKED', message: 'El sitio bloquea la lectura', url: null, status: 403 })),
};

describe('tools de recogida', () => {
  it('list_channels filtra por competencia y por problemas', async () => {
    const { call } = await connect({ '/channels': [channel(), channel({ name: 'Rota', health: 'ROTO' }), channel({ name: 'Ajena', health: 'ROTO', competitorId: OTHER }), channel({ name: 'A mano', type: 'MANUAL', recipeVersion: null })] });
    expect((await call('list_channels')).data).toMatchObject({ total: 4, items: [{ readsAlone: true, hasApprovedRecipe: true }, {}, {}, { readsAlone: false, hasApprovedRecipe: false }] });
    expect((await call('list_channels', { competitorId: ID, withProblems: true })).data.items.map((c: { name: string }) => c.name)).toEqual(['Rota']);
  });

  it('list_runs y get_run dicen la causa en claro, sin códigos', async () => {
    const { calls, call } = await connect({ '/runs': { items: [run], total: 1, page: 1 }, [`/runs/${ID}`]: run });
    const list = await call('list_runs', { channelId: ID, status: 'FALLIDA' });
    expect(calls[0].query).toEqual({ channel: ID, status: 'FALLIDA', page: '1', pageSize: '10' });
    expect(list.data.items[0]).toMatchObject({ why: 'El sitio bloquea la lectura', daily: true, complete: false });
    const one = await call('get_run', { runId: ID });
    expect(one.data).toMatchObject({ absences: { counted: false, whyNot: 'no se leyó entera' }, errors: { total: 12 } });
    expect(one.data.errors.first).toHaveLength(10);
    for (const r of [list, one]) expect(r.text).not.toMatch(/BLOCKED|INCOMPLETE|requestedBy/);
  });

  it('get_recipe distingue aprobada, sin receta y sin permiso', async () => {
    const state = async (over: object) => (await (await connect({ [`/channels/${ID}`]: channel(over) })).call('get_recipe', { channelId: ID })).data;
    expect(await state({ recipe: { version: 2, json: { v: 1 }, approvedBy: OTHER, approvedAt: 'x' } })).toMatchObject({ state: 'aprobada', version: 2, recipe: { v: 1 } });
    expect((await state({ recipe: null })).state).toBe('sin_permiso');
    expect((await state({ recipe: null, recipeVersion: null })).state).toBe('sin_receta');
  });

  it('trigger_collection solo crea una propuesta, y un rechazo dice por qué', async () => {
    const good = await connect({ '/assistant/proposals': { id: 'p1' } });
    await good.call('trigger_collection', { channelId: ID });
    expect(good.calls).toEqual([{ method: 'POST', path: '/assistant/proposals', query: {}, body: { tool: 'start_collection', params: { channelId: ID }, sessionId: 's1' } }]);
    const bad = await (await connect({ '/assistant/proposals': { message: 'Ya hay una lectura de este canal en marcha' } }, 409)).call('trigger_collection', { channelId: ID });
    expect(bad).toMatchObject({ isError: true, text: expect.stringContaining('en marcha') });
  });
});
