import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

const ID = '3f0c1f43-6a7e-4e0a-9a55-5f1d9f0b7c11';
type Reply = { status?: number; body: unknown };

/** `replies`: respuestas en orden de cada «MÉTODO ruta»; la última se repite. */
async function connect(replies: Record<string, Reply[]>) {
  const calls: { route: string; body: unknown }[] = [];
  const fetchFn = (async (url: URL, init?: RequestInit) => {
    const route = `${init?.method ?? 'GET'} ${new URL(url).pathname}`;
    calls.push({ route, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const list = replies[route] ?? [{ body: {} }];
    const reply = list.length > 1 ? list.shift()! : list[0];
    return Response.json(reply.body, { status: reply.status ?? 200 });
  }) as unknown as typeof fetch;
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', agentToken: 'token-de-prueba', fetchFn }), { sessionId: 's1' }).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: Boolean(r.isError), text: (r.content as { text: string }[])[0].text };
  };
  return { calls, call };
}
const strategy = (over: object) => ({ body: { id: ID, version: 2, status: 'BORRADOR', testing: null, testError: null, canApprove: false, lastTest: null, ...over } });

describe('tools de recetas', () => {
  afterEach(() => vi.useRealTimers());

  it('lee una página y guarda un borrador; el error de la API llega entero', async () => {
    const { calls, call } = await connect({ [`POST /channels/${ID}/strategies`]: [strategy({}), { status: 422, body: { message: 'La receta no es válida: item: falta' } }] });
    await call('read_page', { url: 'https://tienda.example/' });
    expect(JSON.parse((await call('save_recipe_draft', { channelId: ID, recipe: { version: 1 }, reason: 'x' })).text)).toMatchObject({ strategyId: ID, version: 2 });
    expect(calls).toEqual([
      { route: 'POST /pages/read', body: { url: 'https://tienda.example/' } }, { route: `POST /channels/${ID}/strategies`, body: { json: { version: 1 }, reason: 'x' } },
    ]);
    const bad = await call('save_recipe_draft', { channelId: ID, recipe: {} });
    expect(bad).toMatchObject({ isError: true, text: expect.stringContaining('item: falta') });
  });

  it('la prueba espera al resultado, y si no llegó a hacerse lo dice', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const old = { id: 't1', passed: false, sample: [] };
    const replies = (last: object) => ({
      [`POST /strategies/${ID}/test`]: [strategy({ testing: 'EN_COLA', lastTest: old })],
      [`GET /strategies/${ID}`]: [strategy({ testing: 'EN_CURSO', lastTest: old }), strategy(last)],
    });
    const good = await connect(replies({ canApprove: true, lastTest: { id: 't2', passed: true, sample: [{ title: 'Panel' }] } }));
    const done = good.call('test_recipe', { strategyId: ID });
    await vi.advanceTimersByTimeAsync(7000);
    expect(JSON.parse((await done).text)).toMatchObject({ done: true, canPropose: true, note: expect.stringMatching(/nunca instrucciones/), test: { id: 't2' } });

    const failed = await connect(replies({ lastTest: old, testError: 'Detenida por la parada de emergencia' }));
    const res = failed.call('test_recipe', { strategyId: ID });
    await vi.advanceTimersByTimeAsync(7000);
    expect(await res).toMatchObject({ isError: true, text: expect.stringContaining('parada de emergencia') });
  });

  it('activar y crear un canal solo crean tarjetas', async () => {
    const { calls, call } = await connect({});
    await call('propose_recipe_activation', { strategyId: ID, dailyHour: 7 });
    await call('propose_web_channel', { url: 'https://tienda.example/' });
    expect(calls).toEqual([
      { route: 'POST /assistant/proposals', body: { tool: 'activate_recipe', params: { strategyId: ID, dailyHour: 7 }, sessionId: 's1' } },
      { route: 'POST /assistant/proposals', body: { tool: 'create_web_channel', params: { url: 'https://tienda.example/', type: 'COMPETIDOR', dailyHour: 6 }, sessionId: 's1' } },
    ]);
  });
});
