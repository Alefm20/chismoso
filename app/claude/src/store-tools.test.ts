import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

async function connect(routes: Record<string, unknown>) {
  const calls: { method: string; path: string; query: Record<string, string>; body: unknown }[] = [];
  const fetchFn = (async (url: URL, init?: RequestInit) => {
    const u = new URL(url);
    calls.push({ method: init?.method ?? 'GET', path: u.pathname, query: Object.fromEntries(u.searchParams), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(routes[u.pathname] ?? {});
  }) as unknown as typeof fetch;
  const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', agentToken: 'token-de-prueba', fetchFn });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(api, { sessionId: 's1' }).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return JSON.parse((r.content as { text: string }[])[0].text);
  };
  return { calls, client, call };
}

const ID = '11111111-1111-4111-8111-111111111111';
const photo = {
  day: '2026-12-23', readAt: 'x', currency: 'USD', price: '100.0000', salePrice: null, priceFrom: null, priceTo: null, priceUsd: '100.0000', salePriceUsd: null, priceFromUsd: null, priceToUsd: null,
  rate: null, rateDate: null, rateSeries: null, available: false, stock: '0.0000', sold: '9.0000', soldInDay: null, soldNote: 'HUECO_DE_DIAS', warnings: ['STOCK_ZERO_UNCERTAIN', 'OTRO_NUEVO'],
};
const product = {
  id: ID, externalId: 'product:1', kind: 'product', name: 'Panel', slug: null, sku: 'P-1', brand: null, categories: [], hasVariants: false, presence: 'VISIBLE', hiddenAt: null, firstSeenAt: 'x', lastSeenAt: 'x',
  product: null, suggestion: { id: ID, sku: 'P1', name: 'Panel nuestro', reason: 'NOMBRE', score: 0.7 }, latest: photo,
};

describe('tools de la tienda', () => {
  it('search_store_products pasa los filtros y explica avisos y vendidos que faltan', async () => {
    const { calls, call } = await connect({ '/store/products': { items: [product], total: 1, page: 1 } });
    const out = await call('search_store_products', { query: 'panel', linked: false, presence: 'VISIBLE', stock: 'SIN_CONFIRMAR' });
    expect(calls[0].query).toEqual({ q: 'panel', linked: 'false', presence: 'VISIBLE', stock: 'SIN_CONFIRMAR', page: '1', pageSize: '20' });
    expect(out.items[0]).toMatchObject({
      linkedTo: null,
      couldBe: { sku: 'P1', because: 'nombre parecido' },
      latest: { soldSincePrevious: null, soldUnknownBecause: 'faltan días sin leer', warnings: ['el cero de existencias no es seguro: puede estar agotado', 'OTRO_NUEVO'] },
    });
  });

  it('get_store_product_history pide los días y no se inventa los que faltan', async () => {
    const { calls, call } = await connect({ [`/store/products/${ID}/history`]: { product, photos: [photo] } });
    const out = await call('get_store_product_history', { storeProductId: ID, days: 7 });
    expect(calls[0].query).toEqual({ days: '7' });
    expect(out.readings.map((r: { day: string }) => r.day)).toEqual(['2026-12-23']);
  });

  it('get_store_status da la última lectura y los que faltan por unir', async () => {
    const run = { id: ID, status: 'FALLIDA', queued: false, startedAt: 'a', endedAt: 'b', productsSeen: 3, catalogState: 'PARCIAL', inventoryState: null, errors: [{ stage: 'catalog', code: 'X', message: 'La tienda no respondió' }] };
    const { call } = await connect({ '/store/status': { state: 'CON_ERROR', configurationError: null, hasAccount: false, currency: 'USD', lastSyncAt: null, lastError: null, running: null, lastRun: run, historySince: null, products: { total: 5, unlinked: 2 } } });
    expect(await call('get_store_status')).toMatchObject({ state: 'CON_ERROR', hasAccount: false, lastRun: { catalog: 'PARCIAL', errors: ['La tienda no respondió'] }, products: { unlinked: 2 } });
  });

  it('trigger_store_sync solo crea una propuesta, y ninguna tool habla de costos como dato', async () => {
    const { calls, call, client } = await connect({ '/assistant/proposals': { id: 'p1' } });
    await call('trigger_store_sync');
    expect(calls).toEqual([{ method: 'POST', path: '/assistant/proposals', query: {}, body: { tool: 'start_store_sync', params: {}, sessionId: 's1' } }]);
    const tools = (await client.listTools()).tools.filter((t) => t.name.includes('store'));
    expect(tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name).sort()).toEqual(['get_store_product_history', 'get_store_status', 'search_store_products']);
  });
});
