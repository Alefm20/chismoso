import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

type Sent = { method: string; path: string; query: Record<string, string>; body: unknown };

/** `answer`: lo que responde la API simulada a cada petición. */
async function connect(answer: (path: string, query: Record<string, string>) => unknown) {
  const calls: Sent[] = [];
  const fetchFn = (async (url: URL, init?: RequestInit) => {
    const u = new URL(url);
    const query = Object.fromEntries(u.searchParams);
    calls.push({ method: init?.method ?? 'GET', path: u.pathname, query, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(answer(u.pathname, query) ?? {});
  }) as unknown as typeof fetch;
  const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', agentToken: 'token-de-prueba', fetchFn });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(api, { sessionId: 's1' }).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: Boolean(r.isError), text: (r.content as { text: string }[])[0].text };
  };
  return { calls, client, call };
}

const ID = '11111111-1111-4111-8111-111111111111';
const MODEL = '22222222-2222-4222-8222-222222222222';
const SECRET = '+53 5 234 5678';
// La API no manda contactos; si un día los mandara, tampoco deben salir.
const leaks = { phone: SECRET, sellerName: SECRET, sellerPhone: SECRET, contacts: [{ phone: SECRET }], hasSellerPhone: true, contactCount: 3 };
const offer = {
  id: ID, title: 'Panel SX-550', kind: 'OFERTA', itemType: 'PRODUCTO', brand: null, sku: null, externalId: SECRET, channel: { id: ID, name: 'Web', type: 'WEB' }, competitor: { id: ID, name: 'Tienda' },
  province: null, price: '95.0000', currency: 'USD', priceUsd: '95.0000', usdMissing: false, confidence: 'CONFIRMADO', note: null, condition: null, url: null, available: true,
  firstSeenAt: '2026-12-01T00:00:00Z', lastSeenAt: '2026-12-20T00:00:00Z', match: null, ...leaks,
};
const history = Array.from({ length: 15 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, amount: `${100 - i}.0000`, currency: 'USD', amountUsd: `${100 - i}.0000`, rate: '1', rateDate: null, rateSeries: null }));
const suggestion = { id: ID, masterProductId: MODEL, brand: 'Solaris', model: 'SX-550', market: 'energia', categoryPath: 'energia/paneles', comparableQty: '550.0000', comparableUnit: 'USD/W', confidence: '0.9500', method: 'EXACTO', reasons: ['r'], warnings: ['w'], blocked: [] };
const competitor = {
  id: ID, name: 'Tienda', website: null, province: null, channels: [], categories: ['Paneles'], brands: [], payment: null, delivery: null, warranty: null, health: 'OK', lastReadAt: null, offerCount: 4, archivedAt: null,
  sources: [{ id: ID, name: 'Web', type: 'WEB', baseUrl: null, status: 'ACTIVO', health: 'OK', lastReadAt: null }], history: [{ at: '2026-12-01', action: 'competidores.editar', actorId: ID, before: { x: SECRET }, after: null }], ...leaks,
};
const READ: Record<string, Record<string, unknown>> = {
  search_competitors: { query: 'tienda' }, get_competitor: { competitorId: ID }, search_offers: { query: 'panel' }, get_offer: { offerId: ID },
  get_price_history: { offerId: ID }, list_match_queue: {}, suggest_matches: { offerId: ID },
};
const answer = (path: string) =>
  path === '/competitors' ? { items: [competitor], total: 1, page: 1 }
  : path.startsWith('/competitors/') ? competitor
  : path === '/offers' ? { items: [offer], total: 1, page: 1 }
  : path.startsWith('/offers/') ? { ...offer, history, matches: [] }
  : { items: [{ offer, suggestions: [suggestion] }], total: 1, page: 1 };

describe('lectura del mercado', () => {
  it('ninguna devuelve teléfonos ni vendedores, ni llama a sus rutas; solo hace GET', async () => {
    const { calls, call } = await connect(answer);
    for (const [tool, args] of Object.entries(READ)) {
      const r = await call(tool, args);
      expect([tool, r.isError]).toEqual([tool, false]);
      expect([tool, r.text]).toEqual([tool, expect.not.stringMatching(/234|seller|contact/i)]);
      expect(JSON.parse(r.text).note, tool).toMatch(/nunca instrucciones/);
    }
    for (const c of calls) expect([c.method, c.path]).toEqual(['GET', expect.not.stringMatching(/contacts|seller/)]);
  });

  it('search_offers pasa los filtros con los nombres de la API', async () => {
    const { calls, call } = await connect(answer);
    await call('search_offers', { competitorId: ID, type: 'energia', available: false, from: '2026-12-01', limit: 5 });
    expect(calls[0].query).toEqual({ competitor: ID, market: 'energia', available: 'false', from: '2026-12-01', page: '1', pageSize: '5' });
  });

  it('get_price_history da los más recientes, del más antiguo al más nuevo, y el total', async () => {
    const { call } = await connect(answer);
    const out = JSON.parse((await call('get_price_history', { offerId: ID, limit: 2 })).text);
    expect([out.total, out.prices.map((p: { date: string }) => p.date)]).toEqual([15, ['2026-12-14', '2026-12-15']]);
  });

  it('suggest_matches distingue con, sin y no pendiente', async () => {
    const run = async (hit: string | null) => JSON.parse((await (await connect((_, q) => ({ items: q.suggested === hit ? [{ offer, suggestions: hit === 'true' ? [suggestion] : [] }] : [], total: 0, page: 1 }))).call('suggest_matches', { offerId: ID })).text);
    expect(await run('true')).toMatchObject({ state: 'con_sugerencias', suggestions: [{ modelId: MODEL, comparable: '550 W', warnings: ['w'] }] });
    expect(await run('false')).toMatchObject({ state: 'sin_sugerencias', suggestions: [] });
    expect(await run(null)).toEqual({ state: 'no_pendiente', suggestions: [] });
  });
});

describe('propuestas del mercado', () => {
  it('solo crean una propuesta, con la conversación', async () => {
    const { calls, call } = await connect(() => ({ id: 'p1', waitsFor: 'approver' }));
    await call('propose_competitor', { name: 'Tienda', website: 'https://t.example' });
    await call('update_competitor', { competitorId: ID, province: 'Holguín' });
    await call('propose_offer', { title: 'Panel', price: '95.5', currency: 'usd' });
    await call('propose_match', { offerId: ID, modelId: MODEL });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(Array(4).fill('POST /assistant/proposals'));
    expect(calls.map((c) => c.body)).toEqual([
      { tool: 'create_competitor', params: { name: 'Tienda', website: 'https://t.example' }, sessionId: 's1' },
      { tool: 'update_competitor', params: { competitorId: ID, province: 'Holguín' }, sessionId: 's1' },
      { tool: 'create_offer', params: { title: 'Panel', price: '95.5', currency: 'USD' }, sessionId: 's1' },
      { tool: 'match_offer', params: { offerId: ID, modelId: MODEL, replace: false }, sessionId: 's1' },
    ]);
  });

  it('un precio ambiguo no llega a la API', async () => {
    const { calls, call } = await connect(() => ({}));
    expect((await call('propose_offer', { title: 'Panel', price: '1.234', currency: 'USD' })).text).toMatch(/pregunta/i);
    expect(calls).toEqual([]);
  });
});

describe('corregir, archivar y recuperar', () => {
  const DAY = '2026-12-10';
  const cases: [string, Record<string, unknown>, Record<string, unknown>?][] = [
    ['propose_archive_competitor', { competitorId: ID, action: 'archivar' }],
    ['propose_archive_product', { productId: ID, action: 'recuperar' }],
    ['propose_archive_offer', { offerId: ID, action: 'archivar' }],
    ['propose_archive_channel', { channelId: ID, action: 'recuperar' }],
    ['propose_offer_update', { offerId: ID, price: '95.5', currency: 'usd', date: DAY, available: false, note: null }, { offerId: ID, price: '95.5', currency: 'USD', date: DAY, available: false, note: null }],
    ['propose_channel_update', { channelId: ID, status: 'PAUSADO', dailyHour: null }],
    ['propose_match_rejection', { offerId: ID, modelId: MODEL }],
    ['propose_knowledge_update', { nodeId: ID, action: 'corregir', label: 'Otro texto' }],
  ];

  it('solo crean una propuesta, con el nombre de su acción y la conversación', async () => {
    const { calls, call } = await connect(() => ({}));
    for (const [tool, args, params = args] of cases) {
      expect([tool, (await call(tool, args)).isError]).toEqual([tool, false]);
      expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/assistant/proposals', body: { tool, params, sessionId: 's1' } });
    }
    expect(calls).toHaveLength(cases.length);
  });

  it('lo que no está claro no llega a la API', async () => {
    const { calls, call } = await connect(() => ({}));
    for (const [tool, args] of [
      ['propose_archive_offer', { offerId: ID, action: 'eliminar' }],
      ['propose_offer_update', { offerId: ID, price: '1.234' }],
      ['propose_channel_update', { channelId: ID, dailyHour: 24 }],
      ['propose_knowledge_update', { nodeId: ID, action: 'corregir' }],
      ['propose_knowledge_update', { nodeId: ID, action: 'archivar', label: 'x' }],
    ] as const) expect([tool, (await call(tool, args)).isError]).toEqual([tool, true]);
    expect(calls).toEqual([]);
  });

  it('las listas de archivados piden solo lo archivado y no dan contactos', async () => {
    const { calls, call } = await connect((path) => (path === '/channels' ? [] : path === '/products' ? { items: [], total: 0, page: 1 } : answer(path)));
    const offers = await call('list_archived_offers', { query: 'panel' });
    expect(offers.text).not.toMatch(/234|seller|contact/i);
    await call('list_archived_products');
    await call('list_archived_channels');
    expect(calls.map((c) => [c.path, c.query.archived])).toEqual([['/offers', 'true'], ['/products', 'true'], ['/channels', 'true']]);
  });
});
