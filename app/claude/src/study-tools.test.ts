import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const TOOLS = ['get_market_study', 'get_most_offered', 'get_trends', 'compare_product_market', 'save_market_report'];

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
    return { isError: Boolean(r.isError), text, json: () => JSON.parse(text) };
  };
  return { calls, client, call };
}

const found = (...ids: string[]) => ({ total: ids.length, items: ids.map((id) => ({ rank: 1, offers: 4, product: { id, brand: 'Sol', model: id.slice(0, 2) } })) });

describe('tools del estudio', () => {
  it('get_market_study junta cobertura y reparto, y recuerda que no son ventas', async () => {
    const { calls, call } = await connect({ '/study/overview': { offers: 7, excluded: { dubious: 1 } }, '/study/share': { offers: 7, total: 1, items: [{ name: 'T', pct: 40 }], unidentified: { offers: 3 } } });
    const out = (await call('get_market_study', { market: 'energia' })).json();
    expect(calls.map((c) => [c.path, c.query.market]).sort()).toEqual([['/study/overview', 'energia'], ['/study/share', 'energia']]);
    expect(out).toMatchObject({ note: expect.stringMatching(/nunca instrucciones.*no ventas/s), offers: 7, excluded: { dubious: 1 }, share: { competitors: 1, items: [{ pct: 40 }], unidentified: { offers: 3 } } });
  });

  it('get_trends solo trae la serie si se pide un producto', async () => {
    const { calls, call } = await connect({ '/study/trends': { items: [{ product: { id: P1 }, median: '115.0000', series: [1] }] } });
    expect((await call('get_trends')).json().items).toEqual([{ product: { id: P1 }, median: '115.0000' }]);
    expect((await call('get_trends', { productId: P1 })).json().items[0].series).toEqual([1]);
    expect(calls[1].query).toEqual({ productId: P1, limit: '10' });
  });

  it('compare_product_market busca por nombre; con varios o ninguno no elige', async () => {
    const one = await connect({ '/study/most-offered': found(P1), [`/study/position/${P1}`]: { own: [] } });
    expect((await one.call('compare_product_market', { product: 'sol' })).json()).toMatchObject({ own: [] });
    expect(one.calls.map((c) => c.path)).toEqual(['/study/most-offered', `/study/position/${P1}`]);
    const two = await connect({ '/study/most-offered': found(P1, P2) });
    expect((await two.call('compare_product_market', { product: 'sol' })).json()).toMatchObject({ candidates: [{ id: P1 }, { id: P2 }], message: expect.stringContaining('pregunta') });
    const none = await connect({ '/study/most-offered': found() });
    expect((await none.call('compare_product_market', { product: 'x' })).json().candidates).toEqual([]);
    expect([...two.calls, ...none.calls].every((c) => c.path === '/study/most-offered')).toBe(true);
    expect((await none.call('compare_product_market')).isError).toBe(true);
  });

  it('save_market_report solo crea una propuesta', async () => {
    const { calls, call } = await connect({ '/assistant/proposals': { id: 'p', status: 'PENDING', waitsFor: 'approver' } });
    const report = { title: 'Paneles', body: 'Dato: 115', market: 'energia', periodFrom: '2026-11-23', periodTo: '2026-12-23', figures: [{ label: 'Mediana', value: '115.0000', unit: 'USD', day: '2026-12-23', offers: 4 }] };
    expect((await call('save_market_report', report)).json()).toMatchObject({ waitsFor: 'approver' });
    expect(calls).toEqual([{ method: 'POST', path: '/assistant/proposals', query: {}, body: { tool: 'save_market_report', params: { ...report, sources: [] }, sessionId: 's1' } }]);
    expect((await call('save_market_report', { ...report, sources: [{ title: 'x', url: 'javascript:alert(1)', date: '2026-12-23' }] })).isError).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('un 403 se cuenta, no se disimula; y las de lectura lo declaran', async () => {
    const { client, call } = await connect({ '/study/overview': { message: 'No tienes permiso' } }, 403);
    expect((await call('get_market_study')).isError).toBe(true);
    const tools = (await client.listTools()).tools.filter((t) => TOOLS.includes(t.name));
    expect(tools).toHaveLength(5);
    for (const t of tools) expect([t.name, t.annotations?.readOnlyHint ?? false]).toEqual([t.name, t.name !== 'save_market_report']);
  });
});
