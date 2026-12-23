import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

async function connect(fetchFn: typeof fetch) {
  const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', agentToken: 'token-de-prueba', fetchFn });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(api).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  return client;
}

describe('system_health', () => {
  it('returns the API health and sends the client key', async () => {
    let sentKey: string | null = null;
    const client = await connect(async (_url, init) => {
      sentKey = new Headers(init?.headers).get('x-client-key');
      return Response.json({ status: 'ok', db: 'up' });
    });
    const result = await client.callTool({ name: 'system_health', arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(result.content).toEqual([
      { type: 'text', text: '{"status":"ok","db":"up"}' },
    ]);
    expect(sentKey).toBe('k');
  });

  it('reports an error the model can act on when the API is down', async () => {
    const client = await connect(async () => new Response(null, { status: 503 }));
    const result = await client.callTool({ name: 'system_health', arguments: {} });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^La API de Chismoso no responde: /);
  });
});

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
const textOf = (r: Awaited<ReturnType<Client['callTool']>>) =>
  (r.content as { type: string; text: string }[])[0].text;

// Cerebro (DEC-065): leer la memoria y proponer; nunca curar.
describe('knowledge tools', () => {
  it('knowledge_context pide la memoria con foco y devuelve el texto tal cual', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ text: '### Perfil confirmado\n- Tecnologías: TypeScript', empty: false, nodeIds: [] }));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'knowledge_context', arguments: { focus: 'Next.js' } });
    expect(calls[0].url.pathname).toBe('/knowledge/context');
    expect(calls[0].url.searchParams.get('focus')).toBe('Next.js');
    expect(textOf(r)).toContain('TypeScript');
  });

  it('knowledge_context avisa si la memoria está vacía', async () => {
    const { fetchFn } = recorder(() => Response.json({ text: '', empty: true, nodeIds: [] }));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'knowledge_context', arguments: {} });
    expect(textOf(r)).toMatch(/aún no tiene memoria/);
  });

  it('knowledge_context devuelve como isError el error de la API', async () => {
    const { fetchFn } = recorder(() => Response.json({ message: 'foco no válido' }, { status: 400 }));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'knowledge_context', arguments: { focus: 'x' } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe('No se pudo leer la memoria: API 400 on GET /knowledge/context?focus=x: foco no válido');
  });

  it('knowledge_neighbors busca por texto y resume las relaciones', async () => {
    const { calls, fetchFn } = recorder((c) =>
      c.url.pathname === '/knowledge/nodes'
        ? Response.json({ total: 1, items: [{ id: 'n1' }] })
        : Response.json({
            center: 'n1',
            nodes: [
              { id: 'n1', type: 'Company', label: 'Acme', status: 'CONFIRMED', depth: 0, x: 0, y: 0 },
              { id: 'n2', type: 'Technology', label: 'React', status: 'INFERRED', depth: 1, x: 1, y: 1 },
            ],
            edges: [{ id: 'e1', fromId: 'n1', toId: 'n2', relation: 'USES_TECHNOLOGY', status: 'PENDING' }],
            truncated: false,
          }),
    );
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'knowledge_neighbors', arguments: { query: 'Acme', depth: 2 } });
    expect(calls[0].url.searchParams.get('q')).toBe('Acme');
    expect(calls[1].url.pathname).toBe('/knowledge/nodes/n1/neighbors');
    expect(calls[1].url.searchParams.get('depth')).toBe('2');
    const out = JSON.parse(textOf(r));
    expect(out.relations).toEqual(['Acme -USES_TECHNOLOGY-> React [PENDING]']);
    expect(out.center.label).toBe('Acme');
  });

  it('knowledge_neighbors sin coincidencias no falla', async () => {
    const { fetchFn } = recorder(() => Response.json({ total: 0, items: [] }));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'knowledge_neighbors', arguments: { query: 'nada' } });
    expect(JSON.parse(textOf(r)).note).toMatch(/Nada en la memoria/);
  });

  it('propose_knowledge envía la propuesta a /knowledge/proposals y no acepta tipos de actividad', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ items: [{ id: 'k1', status: 'PENDING', known: false }] }, { status: 201 }));
    const client = await connect(fetchFn);
    const r = await client.callTool({
      name: 'propose_knowledge',
      arguments: { items: [{ type: 'Exclusion', label: 'No comprar a revendedores', reason: 'lo dijo en el chat' }] },
    });
    expect(calls[0]).toMatchObject({ method: 'POST', body: { items: [{ type: 'Exclusion', label: 'No comprar a revendedores' }] } });
    expect(calls[0].url.pathname).toBe('/knowledge/proposals');
    expect(JSON.parse(textOf(r)).items[0].status).toBe('PENDING');

    const bad = await client.callTool({ name: 'propose_knowledge', arguments: { items: [{ type: 'Company', label: 'Acme' }] } });
    expect(bad.isError).toBe(true);
    expect(calls).toHaveLength(1);
  });
});

// 401 y 403 no son fallos de la API: el modelo debe explicarlos y no insistir.
describe('401 y 403', () => {
  const reply = (status: number, code: string, message: string) => async () =>
    Response.json({ statusCode: status, message, error: { code, message } }, { status });
  const call = async (fetchFn: typeof fetch, name = 'knowledge_context') => {
    const r = await (await connect(fetchFn)).callTool({ name, arguments: {} });
    expect(r.isError).toBe(true);
    return textOf(r);
  };

  it('403 por permiso: tu rol no permite…, sin reintentar', async () => {
    const text = await call(reply(403, 'FORBIDDEN', 'No tienes permiso para esta acción'));
    expect(text).toBe('No se pudo leer la memoria: tu rol no permite esta acción (API 403: No tienes permiso para esta acción). No la reintentes ni busques otra vía: díselo a la persona. Los permisos los cambia quien administra los roles.');
  });

  it('403 por otro motivo: el de la API, sin culpar al rol', async () => {
    const text = await call(reply(403, 'TENANT_FORBIDDEN', 'No perteneces a esa empresa'));
    expect(text).toContain('No perteneces a esa empresa');
    expect(text).toMatch(/No la reintentes/);
    expect(text).not.toMatch(/tu rol/);
  });

  it('403 sin cuerpo JSON: también es falta de permiso', async () => {
    expect(await call(async () => new Response('', { status: 403 }))).toMatch(/tu rol no permite esta acción \(API 403\)\. No la reintentes/);
  });

  it('401: la sesión del asistente ha terminado', async () => {
    const text = await call(reply(401, 'UNAUTHENTICATED', 'Sesión no válida o caducada'));
    expect(text).toMatch(/la sesión del asistente ha terminado \(API 401: Sesión no válida o caducada\)\. No la reintentes/);
  });

  it('401 por la clave del plugin: es configuración, no la sesión', async () => {
    const text = await call(reply(401, 'UNAUTHENTICATED', 'X-Client-Key no válida'));
    expect(text).toMatch(/PLUGIN_CLIENT_KEY/);
    expect(text).not.toMatch(/sesión/);
  });

  it('system_health no dice que la API esté caída ante 401 o 403', async () => {
    for (const [status, why] of [[401, /sesión del asistente ha terminado/], [403, /tu rol no permite/]] as const) {
      const text = await call(async () => new Response(null, { status }), 'system_health');
      expect(text).toMatch(why);
      expect(text).not.toMatch(/no responde|arrancada/);
    }
  });

  it('no reintenta: una sola petición', async () => {
    const { calls, fetchFn } = recorder(() => new Response(null, { status: 403 }));
    await call(fetchFn);
    expect(calls).toHaveLength(1);
  });
});
