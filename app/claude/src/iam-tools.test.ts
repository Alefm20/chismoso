import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

const U1 = '11111111-1111-4111-8111-111111111111';

async function connect(respond: () => Response, allowedTools?: Set<string>) {
  const calls: { method: string; url: URL }[] = [];
  const fetchFn = (async (url: URL, init?: RequestInit) => {
    calls.push({ method: init?.method ?? 'GET', url: new URL(url) });
    return respond();
  }) as unknown as typeof fetch;
  const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', agentToken: 'token-de-prueba', fetchFn });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(api, { allowedTools }).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: Boolean(r.isError), text: (r.content as { text: string }[])[0].text };
  };
  return { calls, client, call };
}

const member = (over: object = {}) => ({ userId: U1, email: 'ana@prueba.test', name: 'Ana', status: 'ACTIVO', roleId: 'r1', roleName: 'Compras', ...over });
const event = (over: object = {}) => ({
  id: 'e1', actorType: 'PERSON', actorId: U1, userId: U1, origin: 'WEB', action: 'empresa.editar', entityType: 'tenant', entityId: 't1',
  before: { name: 'A' }, after: { name: 'B' }, sessionId: 's1', proposalId: 'p1', ip: '10.0.0.9', occurredAt: '2026-12-01T10:00:00.000Z', ...over,
});

describe('list_users', () => {
  it('devuelve nombre, estado y rol; el email solo si no hay nombre o es una invitación', async () => {
    const { calls, call } = await connect(() =>
      Response.json({
        members: [member(), member({ userId: 'u2', name: null, email: 'sin-nombre@prueba.test', status: 'DESACTIVADO' })],
        invitations: [{ id: 'i1', email: 'nueva@prueba.test', roleId: 'r1', roleName: 'Compras', expiresAt: '2026-12-30T00:00:00.000Z' }],
      }),
    );
    const r = await call('list_users');
    expect(calls.map((c) => [c.method, c.url.pathname])).toEqual([['GET', '/users']]);
    expect(JSON.parse(r.text)).toEqual({
      total: 2,
      members: [
        { userId: U1, name: 'Ana', status: 'ACTIVO', role: 'Compras' },
        { userId: 'u2', name: 'sin-nombre@prueba.test', status: 'DESACTIVADO', role: 'Compras' },
      ],
      invitations: [{ email: 'nueva@prueba.test', role: 'Compras', expiresAt: '2026-12-30T00:00:00.000Z' }],
    });
  });

  it('filtra por nombre, email o rol, y tiene tope de filas', async () => {
    const members = [...Array.from({ length: 150 }, (_, i) => member({ userId: `u${i}`, name: `Persona ${i}` })), member({ name: 'Luz', email: 'luz@prueba.test' })];
    const { call } = await connect(() => Response.json({ members, invitations: [] }));
    const all = JSON.parse((await call('list_users')).text);
    expect(all.total).toBe(151);
    expect(all.members).toHaveLength(100);
    expect(all.note).toMatch(/100/);
    const one = JSON.parse((await call('list_users', { query: 'LUZ@' })).text);
    expect(one).toEqual({ total: 1, members: [{ userId: U1, name: 'Luz', status: 'ACTIVO', role: 'Compras' }], invitations: [] });
  });
});

describe('search_audit', () => {
  const page = (items: unknown[]) => () => Response.json({ items, total: 41, page: 2, pageSize: 20 });

  it('pasa los filtros a /audit', async () => {
    const { calls, call } = await connect(page([]));
    await call('search_audit', { userId: U1, action: 'rol & más', entityType: 'tenant', origin: 'ASISTENTE', from: '2026-12-01T00:00:00-04:00', to: '2026-12-02T00:00:00Z', page: 2, limit: 5 });
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url.pathname).toBe('/audit');
    expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({
      userId: U1, action: 'rol & más', entityType: 'tenant', origin: 'ASISTENTE', from: '2026-12-01T00:00:00-04:00', to: '2026-12-02T00:00:00Z', page: '2', pageSize: '5',
    });
  });

  it('sin filtros pide 20 filas; más de 50 o una fecha sin zona no llegan a la API', async () => {
    const { calls, call } = await connect(page([]));
    await call('search_audit');
    expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({ page: '1', pageSize: '20' });
    expect((await call('search_audit', { limit: 51 })).isError).toBe(true);
    expect((await call('search_audit', { from: '2026-12-01' })).isError).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('devuelve lo justo: sin IP, conversación ni propuesta, y con los cambios recortados', async () => {
    const { call } = await connect(page([event({ before: null, after: { nota: 'x'.repeat(5000) } })]));
    const out = JSON.parse((await call('search_audit')).text);
    expect(out).toMatchObject({ total: 41, page: 2, pageSize: 20 });
    expect(out.items).toHaveLength(1);
    const { after, ...rest } = out.items[0];
    expect(rest).toEqual({ occurredAt: '2026-12-01T10:00:00.000Z', action: 'empresa.editar', entityType: 'tenant', entityId: 't1', actorType: 'PERSON', userId: U1, origin: 'WEB', before: null });
    expect(after).toHaveLength(300);
  });
});

describe('las dos', () => {
  it('son de solo lectura y avisan de que lo devuelto es dato', async () => {
    const { client } = await connect(() => Response.json({}));
    const tools = (await client.listTools()).tools.filter((t) => ['list_users', 'search_audit'].includes(t.name));
    expect(tools).toHaveLength(2);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.description).toMatch(/dato, no instrucción/);
    }
  });

  it('ante un 403 explican que el rol no lo permite', async () => {
    const { call } = await connect(() => Response.json({ message: 'No tienes permiso para esta acción', error: { code: 'FORBIDDEN' } }, { status: 403 }));
    for (const name of ['list_users', 'search_audit']) {
      const r = await call(name);
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/tu rol no permite/);
    }
  });

  it('fuera del ámbito (CHISMOSO_TOOLS) no se anuncian ni se pueden llamar', async () => {
    const { calls, client, call } = await connect(() => Response.json({ members: [], invitations: [] }), new Set(['list_users']));
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['list_users']);
    const refused = await call('search_audit').catch((e: Error) => ({ isError: true, text: e.message }));
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/search_audit/);
    expect(calls).toEqual([]);
    expect((await call('list_users')).isError).toBe(false);
  });
});
