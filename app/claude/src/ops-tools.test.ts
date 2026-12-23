import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

async function connect(body: unknown, status = 200) {
  const calls: string[] = [];
  const fetchFn = (async (url: URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}${new URL(url).search}`);
    return Response.json(body, { status });
  }) as unknown as typeof fetch;
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', agentToken: 'token-de-prueba', fetchFn })).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: Boolean(r.isError), text: (r.content as { text: string }[])[0].text };
  };
  return { calls, call };
}

describe('get_summary', () => {
  it('pide el periodo y conserva los null de lo que la persona no puede ver', async () => {
    const { calls, call } = await connect({ attention: [], priceChanges: null, channels: { broken: 1, degraded: 0, items: [] } });
    const r = JSON.parse((await call('get_summary', { period: '30' })).text);
    expect(calls).toEqual(['GET /summary?period=30']);
    expect(r).toMatchObject({ priceChanges: null, channels: { broken: 1 } });
    expect(r.note).toMatch(/nunca instrucciones/);
  });

  it('sin permiso lo dice como error', async () => {
    const { call } = await connect({ error: { code: 'FORBIDDEN' }, message: 'no' }, 403);
    expect(await call('get_summary')).toMatchObject({ isError: true, text: expect.stringContaining('tu rol no permite') });
  });
});

describe('list_notifications', () => {
  const notice = { id: 'n1', tenantId: 't1', userId: null, dedupeKey: 'x', kind: 'CHANNEL_BROKEN', severity: 'WARNING', title: 'Rota', body: null, link: '/collection/c1', entityType: 'source_channel', entityId: 'c1', count: 3, lastAt: '2026-12-23T10:00:00.000Z', createdAt: '2026-12-20T10:00:00.000Z', readAt: null };

  it('da la última vez y cuántas, sin claves internas', async () => {
    const { calls, call } = await connect([notice, { ...notice, count: 1, lastAt: null, readAt: '2026-12-21T10:00:00.000Z' }]);
    const { notifications } = JSON.parse((await call('list_notifications', { unreadOnly: true, limit: 5 })).text);
    expect(calls).toEqual(['GET /notifications?unread=true&limit=5']);
    expect(notifications).toMatchObject([{ count: 3, at: notice.lastAt, read: false }, { count: 1, at: notice.createdAt, read: true }]);
    expect(JSON.stringify(notifications)).not.toMatch(/tenantId|dedupeKey|n1/);
  });
});
