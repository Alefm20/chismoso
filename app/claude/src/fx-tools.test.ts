import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

type Sent = { method: string; path: string; query: Record<string, string>; body: unknown };

/** `routes`: respuesta de cada ruta de la API simulada. */
async function connect(routes: Record<string, unknown>, status = 200) {
  const calls: Sent[] = [];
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
    return { isError: Boolean(r.isError), text: (r.content as { text: string }[])[0].text };
  };
  return { calls, client, call };
}

const TODAY = { date: '2026-12-23', timezone: 'America/Havana' };
const FX = ['list_rate_series', 'get_rate', 'convert_amount', 'propose_rate'];

describe('list_rate_series', () => {
  it('da las series, para qué se usa cada una y el día de hoy', async () => {
    const { calls, call } = await connect({
      '/fx/series': [{ key: 'ELTOQUE', name: 'elTOQUE' }],
      '/fx/usage': [{ usage: 'MERCADO', seriesKey: 'ELTOQUE', seriesName: 'elTOQUE', current: { rate: '420.0000', date: '2026-12-20' } }],
      '/fx/today': TODAY,
    });
    const out = JSON.parse((await call('list_rate_series')).text);
    expect(calls.map((c) => `${c.method} ${c.path}`).sort()).toEqual(['GET /fx/series', 'GET /fx/today', 'GET /fx/usage']);
    expect(out).toEqual({
      note: expect.stringMatching(/dato/),
      today: '2026-12-23',
      series: [{ key: 'ELTOQUE', name: 'elTOQUE' }],
      usage: [{ usage: 'MERCADO', seriesKey: 'ELTOQUE', usdToCup: { rate: '420.0000', date: '2026-12-20' } }],
    });
  });
});

describe('get_rate', () => {
  it('sin fecha usa hoy, y dice la fecha pedida y la de la tasa', async () => {
    const { calls, call } = await connect({ '/fx/today': TODAY, '/fx/rates/at': { rate: '420.0000', date: '2026-12-20' } });
    const out = JSON.parse((await call('get_rate', { series: 'ELTOQUE', from: 'usd' })).text);
    expect(calls.at(-1)).toMatchObject({ method: 'GET', path: '/fx/rates/at', query: { series: 'ELTOQUE', from: 'USD', to: 'CUP', date: '2026-12-23' } });
    expect(out).toEqual({ series: 'ELTOQUE', from: 'USD', to: 'CUP', rate: '420.0000', rateDate: '2026-12-20', askedDate: '2026-12-23' });
  });

  it('si no hay tasa devuelve el motivo de la API, sin inventar otra', async () => {
    const { call } = await connect({ '/fx/rates/at': { message: 'No hay tasa EUR→CUP en ELTOQUE', error: { code: 'FX_NO_RATE' } } }, 422);
    const r = await call('get_rate', { series: 'ELTOQUE', from: 'EUR', date: '2026-12-01' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('No hay tasa EUR→CUP');
  });
});

describe('convert_amount', () => {
  it('manda el importe como texto y devuelve serie y fecha de la tasa', async () => {
    const { calls, call } = await connect({ '/fx/convert': { amount: '42000.0000', rate: '420.0000', rateDate: '2026-12-20', seriesKey: 'ELTOQUE', inverse: false } });
    const out = JSON.parse((await call('convert_amount', { amount: '100', from: 'USD', to: 'CUP', date: '2026-12-21', usage: 'MERCADO' })).text);
    expect(calls).toEqual([{ method: 'GET', path: '/fx/convert', query: { amount: '100', from: 'USD', to: 'CUP', date: '2026-12-21', usage: 'MERCADO' }, body: undefined }]);
    expect(out).toEqual({ amount: '100', from: 'USD', result: '42000.0000', to: 'CUP', rate: '420.0000', rateDate: '2026-12-20', series: 'ELTOQUE', inverse: false, askedDate: '2026-12-21' });
  });

  it('un importe ambiguo o que no es texto no llega a la API', async () => {
    const { calls, call } = await connect({});
    for (const amount of ['1.234', '1,234', '12.345.678', '1e5', 100]) {
      const r = await call('convert_amount', { amount, from: 'USD', to: 'CUP', date: '2026-12-21', series: 'ELTOQUE' });
      expect([amount, r.isError]).toEqual([amount, true]);
      if (String(amount).startsWith('1.234')) expect(r.text).toMatch(/pregunta/i);
    }
    expect(calls).toEqual([]);
  });
});

describe('propose_rate', () => {
  const args = { series: 'ELTOQUE', from: 'USD', date: '2026-12-23', rate: '420', source: { type: 'persona' } };
  const proposal = { id: 'p1', tool: 'save_rate', summary: 'Registrar…', risk: 'write', status: 'PENDING', waitsFor: 'approver' };

  it('solo crea una propuesta, con la conversación, y dice quién la confirma', async () => {
    const { calls, call } = await connect({ '/assistant/proposals': proposal });
    const r = await call('propose_rate', args);
    expect(calls).toEqual([
      { method: 'POST', path: '/assistant/proposals', query: {}, body: { tool: 'save_rate', params: { seriesKey: 'ELTOQUE', from: 'USD', date: '2026-12-23', rate: '420', source: { type: 'persona' } }, sessionId: 's1' } },
    ]);
    expect(JSON.parse(r.text)).toEqual(proposal);
  });

  it('exige de dónde sale, y no admite tasas ambiguas, numéricas ni el CUP como origen', async () => {
    const { calls, call } = await connect({ '/assistant/proposals': proposal });
    const web = { type: 'web', url: 'https://tasas.example/hoy', date: '2026-12-23' };
    for (const over of [{ rate: '1.234' }, { rate: 420 }, { from: 'CUP' }, { source: undefined }, { source: { type: 'web', url: web.url } }, { source: { type: 'web', date: web.date } }]) {
      expect([over, (await call('propose_rate', { ...args, ...over })).isError]).toEqual([over, true]);
    }
    expect(calls).toEqual([]);
    expect((await call('propose_rate', { ...args, source: web })).isError).toBe(false);
  });
});

describe('tools de tasas', () => {
  it('las de lectura lo declaran, y ninguna llama a una escritura de /fx', async () => {
    const { client } = await connect({});
    const tools = (await client.listTools()).tools.filter((t) => FX.includes(t.name));
    expect(tools).toHaveLength(4);
    for (const t of tools) expect([t.name, t.annotations?.readOnlyHint ?? false]).toEqual([t.name, t.name !== 'propose_rate']);
  });
});
