import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

async function connect(fetchFn: typeof fetch) {
  const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', fetchFn });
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
  });
});

// Slice S4 (DEC-042): herramientas mínimas del asistente del dashboard.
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

describe('assistant tools', () => {
  it('search_companies consulta /company-targets con filtros', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ items: [], total: 0 }));
    const client = await connect(fetchFn);
    const r = await client.callTool({
      name: 'search_companies',
      arguments: { city: 'Valencia', q: 'bar', technologies: ['react', 'node'], pageSize: 10 },
    });
    expect(r.isError).toBeFalsy();
    expect(calls[0].url.pathname).toBe('/company-targets');
    expect(calls[0].url.searchParams.get('city')).toBe('Valencia');
    expect(calls[0].url.searchParams.get('technologies')).toBe('react,node');
    expect(calls[0].url.searchParams.get('pageSize')).toBe('10');
    expect(JSON.parse(textOf(r))).toEqual({ items: [], total: 0 });
  });

  it('create_company_target crea con discoveredBy/path ASSISTANT y devuelve la empresa', async () => {
    const { calls, fetchFn } = recorder(() =>
      Response.json({ id: 'T1', companyId: 'C1', relationship: 'CLIENT', reason: 'web antigua' }),
    );
    const client = await connect(fetchFn);
    const r = await client.callTool({
      name: 'create_company_target',
      arguments: { name: 'Acme', website: 'https://acme.test', city: 'Valencia', relationship: 'CLIENT', reason: 'web antigua' },
    });
    expect(r.isError).toBeFalsy();
    expect(calls[0]).toMatchObject({
      method: 'POST',
      body: {
        company: { name: 'Acme', website: 'https://acme.test', city: 'Valencia' },
        relationship: 'CLIENT',
        reason: 'web antigua',
        discoveredBy: 'ASSISTANT',
        path: 'ASSISTANT',
      },
    });
    expect(JSON.parse(textOf(r))).toMatchObject({
      id: 'T1',
      company: { id: 'C1', name: 'Acme', website: 'https://acme.test', city: 'Valencia' },
    });
  });

  it('create_company_target envía la investigación (desglose, evidencia, contactos con fuente, zona) y no manda fitScore', async () => {
    const refs = {
      evidence: [{ id: 'E1', url: 'https://acme.test/c', type: 'FACT' }],
      contacts: [{ id: 'CH1', type: 'EMAIL', value: 'hola@acme.test', personName: null, role: null }],
    };
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'T1', companyId: 'C1', relationship: 'CLIENT', fitScore: 85, ...refs }));
    const client = await connect(fetchFn);
    const research = {
      scoreBreakdown: { services: 25, need: 20, economic: 10, contact: 10, external: 10, location: 10 },
      need: 'Reservas por teléfono',
      needKind: 'DEMONSTRATED',
      offer: 'Reservas online',
      fitRationale: 'Ya hizo reservas',
      confidence: 'HIGH',
      district: 'Coyoacán',
      metroArea: 'CDMX',
      evidence: [{ url: 'https://acme.test/c', excerpt: 'Llama para reservar', type: 'FACT' }],
      contacts: [{ type: 'EMAIL', value: 'hola@acme.test', sourceUrl: 'https://acme.test/c' }],
    };
    const r = await client.callTool({
      name: 'create_company_target',
      arguments: { name: 'Acme', linkedinUrl: 'https://www.linkedin.com/company/acme', relationship: 'CLIENT', ...research },
    });
    expect(r.isError).toBeFalsy();
    expect(calls[0].body).toMatchObject({ company: { name: 'Acme', linkedinUrl: 'https://www.linkedin.com/company/acme' }, ...research });
    expect(calls[0].body).not.toHaveProperty('fitScore');
    expect(calls[0].body).not.toHaveProperty('company.district');
    expect(JSON.parse(textOf(r))).toMatchObject({ fitScore: 85, ...refs });
  });

  it('create_company_target y update_company_research pasan scoreRationale tal cual', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'T1', companyId: 'C1' }));
    const client = await connect(fetchFn);
    const scoreRationale = {
      need: { reason: 'Reservas solo por teléfono', evidenceUrls: ['https://acme.test/c'] },
      external: { reason: 'Sin búsqueda de señales', evidenceUrls: [] },
    };
    const c = await client.callTool({ name: 'create_company_target', arguments: { name: 'Acme', relationship: 'CLIENT', scoreRationale } });
    expect(c.isError).toBeFalsy();
    expect(calls[0].body).toMatchObject({ scoreRationale });
    expect(calls[0].body).not.toHaveProperty('company.scoreRationale');
    const u = await client.callTool({
      name: 'update_company_research',
      arguments: { id: '00000000-0000-4000-8000-000000000001', scoreRationale },
    });
    expect(u.isError).toBeFalsy();
    expect(calls[1].body).toEqual({ scoreRationale });
    const tooLong = await client.callTool({
      name: 'update_company_research',
      arguments: { id: '00000000-0000-4000-8000-000000000001', scoreRationale: { need: { reason: 'x'.repeat(301), evidenceUrls: [] } } },
    });
    expect(tooLong.isError).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('scoreRationale: evidenceUrls opcional (por defecto []), máximo 10 y reason recortado', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'T1' }));
    const client = await connect(fetchFn);
    const id = '00000000-0000-4000-8000-000000000001';
    const r = await client.callTool({ name: 'update_company_research', arguments: { id, scoreRationale: { need: { reason: '  Inferida  ' } } } });
    expect(r.isError).toBeFalsy();
    expect(calls[0].body).toEqual({ scoreRationale: { need: { reason: 'Inferida', evidenceUrls: [] } } });
    const urls = Array.from({ length: 11 }, (_, i) => `https://acme.test/${i}`);
    const many = await client.callTool({ name: 'update_company_research', arguments: { id, scoreRationale: { need: { reason: 'x', evidenceUrls: urls } } } });
    expect(many.isError).toBe(true);
    const blank = await client.callTool({ name: 'update_company_research', arguments: { id, scoreRationale: { need: { reason: '   ' } } } });
    expect(blank.isError).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('create_company_target rechaza contactos sin sourceUrl y puntuaciones fuera de rango', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'T1', companyId: 'C1' }));
    const client = await connect(fetchFn);
    const noSource = await client.callTool({
      name: 'create_company_target',
      arguments: { name: 'X', contacts: [{ type: 'EMAIL', value: 'a@x.test' }] },
    });
    expect(noSource.isError).toBe(true);
    const tooHigh = await client.callTool({
      name: 'create_company_target',
      arguments: { name: 'X', scoreBreakdown: { services: 30, need: 0, economic: 0, contact: 0, external: 0, location: 0 } },
    });
    expect(tooHigh.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('website solo admite http/https (create_company_target y propose_companies)', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'T1', companyId: 'C1' }));
    const client = await connect(fetchFn);
    const bad = await client.callTool({
      name: 'create_company_target',
      arguments: { name: 'X', website: 'javascript:alert(1)', relationship: 'CLIENT' },
    });
    expect(bad.isError).toBe(true);
    const badProposal = await client.callTool({
      name: 'propose_companies',
      arguments: { companies: [{ name: 'Y', website: 'data:text/html,hi' }] },
    });
    expect(badProposal.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('propose_companies no llama a la API y devuelve la lista', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({}));
    const client = await connect(fetchFn);
    const r = await client.callTool({
      name: 'propose_companies',
      arguments: { companies: [{ name: 'Beta', city: 'Madrid', reason: 'sin web' }] },
    });
    expect(calls).toHaveLength(0);
    expect(JSON.parse(textOf(r))).toEqual({ companies: [{ name: 'Beta', city: 'Madrid', reason: 'sin web' }] });
  });

  it('run_osm_search y enrich_company llaman a sus endpoints', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'R1' }));
    const client = await connect(fetchFn);
    await client.callTool({ name: 'run_osm_search', arguments: { categories: ['bares'], zone: 'Valencia' } });
    expect(calls[0]).toMatchObject({ method: 'POST', body: { categories: ['bares'], zone: 'Valencia' } });
    expect(calls[0].url.pathname).toBe('/company-searches');
    await client.callTool({ name: 'enrich_company', arguments: { companyId: '7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22' } });
    expect(calls[1].url.pathname).toBe('/companies/7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22/enrich');
    expect(calls[1].method).toBe('POST');
  });

  it('get_profile junta habilidades, preferencias, versiones de CV y recuento de hechos', async () => {
    const { fetchFn } = recorder((c) => {
      switch (c.url.pathname) {
        case '/profile/skills':
          return Response.json([{ technology: { name: 'React', category: 'FRONTEND' } }]);
        case '/profile/resume':
          return Response.json([
            { id: 'r1', version: 1, format: 'pdf', sizeBytes: 100, createdAt: '2026-11-25', filePath: 'secreto.pdf', fileHash: 'h' },
          ]);
        case '/profile/facts':
          return Response.json([{ status: 'CONFIRMED' }, { status: 'CONFIRMED' }, { status: 'PENDING_REVIEW' }]);
        default:
          return Response.json({ data: { remote: true } });
      }
    });
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'get_profile', arguments: {} });
    expect(JSON.parse(textOf(r))).toEqual({
      technologies: ['React'],
      preferences: { remote: true },
      // Sin filePath ni fileHash: rutas internas que el chat no necesita.
      resumes: [{ id: 'r1', version: 1, format: 'pdf', sizeBytes: 100, createdAt: '2026-11-25' }],
      facts: { total: 3, byStatus: { CONFIRMED: 2, PENDING_REVIEW: 1 } },
    });
  });

  it('get_profile con el perfil vacío (la API responde 200 sin cuerpo) no falla', async () => {
    const { fetchFn } = recorder((c) => (c.url.pathname === '/profile/preferences' ? new Response(null, { status: 200 }) : Response.json([])));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'get_profile', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(textOf(r))).toEqual({
      technologies: [],
      preferences: null,
      resumes: [],
      facts: { total: 0, byStatus: {} },
    });
  });

  it('errores de la API se devuelven como isError', async () => {
    const { fetchFn } = recorder(() => new Response(null, { status: 400 }));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'run_osm_search', arguments: { categories: ['x'], zone: 'Valencia' } });
    expect(r.isError).toBe(true);
  });
});

// Slice S5 (DEC-042): herramientas que necesitan las skills.
describe('skill tools', () => {
  const id = '7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22';

  it('update_company_target hace PATCH solo con los campos dados', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id, status: 'DISCARDED' }));
    const client = await connect(fetchFn);
    const r = await client.callTool({
      name: 'update_company_target',
      arguments: { id, status: 'DISCARDED', reason: 'sin encaje' },
    });
    expect(r.isError).toBeFalsy();
    expect(calls[0].method).toBe('PATCH');
    expect(calls[0].url.pathname).toBe(`/company-targets/${id}`);
    expect(calls[0].body).toEqual({ status: 'DISCARDED', reason: 'sin encaje' });
  });

  it('update_company_research hace PATCH /company-targets/:id/research con lo dado', async () => {
    const refs = { evidence: [{ id: 'E2', url: 'https://acme.test/blog', type: 'INFERENCE' }], contacts: [{ id: 'CH1', type: 'EMAIL', value: 'hola@acme.test' }] };
    const { calls, fetchFn } = recorder(() => Response.json({ id, fitScore: 70, ...refs }));
    const client = await connect(fetchFn);
    const r = await client.callTool({
      name: 'update_company_research',
      arguments: {
        id,
        needKind: 'INFERRED',
        evidence: [{ url: 'https://acme.test/blog', excerpt: 'Nueva sucursal', type: 'INFERENCE' }],
      },
    });
    expect(r.isError).toBeFalsy();
    expect(calls[0].method).toBe('PATCH');
    expect(calls[0].url.pathname).toBe(`/company-targets/${id}/research`);
    expect(calls[0].body).toEqual({
      needKind: 'INFERRED',
      evidence: [{ url: 'https://acme.test/blog', excerpt: 'Nueva sucursal', type: 'INFERENCE' }],
    });
    expect(JSON.parse(textOf(r))).toMatchObject(refs);
  });

  it('update_company_research sin campos no llama a la API', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({}));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'update_company_research', arguments: { id } });
    expect(r.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('update_company_target sin campos no llama a la API', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({}));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'update_company_target', arguments: { id } });
    expect(r.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('list_categories, list_search_definitions y list_opportunities leen sus endpoints', async () => {
    const { calls, fetchFn } = recorder(() => Response.json([]));
    const client = await connect(fetchFn);
    await client.callTool({ name: 'list_categories', arguments: {} });
    await client.callTool({ name: 'list_search_definitions', arguments: {} });
    await client.callTool({ name: 'list_opportunities', arguments: { sort: 'score', certainty: 'VERIFIED_VACANCY' } });
    expect(calls.map((c) => [c.method, c.url.pathname])).toEqual([
      ['GET', '/company-searches/categories'],
      ['GET', '/search-definitions'],
      ['GET', '/opportunities'],
    ]);
    expect(calls[2].url.searchParams.get('sort')).toBe('score');
    expect(calls[2].url.searchParams.get('certainty')).toBe('VERIFIED_VACANCY');
  });

  it('update_company_target envía reason:null para borrar la razón', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id, reason: null }));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'update_company_target', arguments: { id, reason: null } });
    expect(r.isError).toBeFalsy();
    expect(calls[0].body).toEqual({ reason: null });
  });

  it('update_company_target informa del error de la API', async () => {
    const client = await connect(async () => Response.json({ message: 'not found' }, { status: 404 }));
    const r = await client.callTool({ name: 'update_company_target', arguments: { id, status: 'RESEARCHED' } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/No se pudo actualizar la empresa/);
  });

  it('update_company_target rechaza priority fuera de 0-100 sin llamar a la API', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({}));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'update_company_target', arguments: { id, priority: 101 } });
    expect(r.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('las tools de lectura devuelven la respuesta de la API', async () => {
    const client = await connect(async (url) =>
      Response.json(new URL(String(url)).pathname === '/search-definitions' ? [{ id: 's1', name: 'TS remoto' }] : ['dentist']),
    );
    expect(JSON.parse(textOf(await client.callTool({ name: 'list_categories', arguments: {} })))).toEqual(['dentist']);
    expect(JSON.parse(textOf(await client.callTool({ name: 'list_search_definitions', arguments: {} })))).toEqual([
      { id: 's1', name: 'TS remoto' },
    ]);
  });

  it('list_opportunities recorta a limit y avisa del total', async () => {
    const opps = Array.from({ length: 30 }, (_, i) => ({ id: `o${i}` }));
    const client = await connect(async () => Response.json(opps));
    const r = await client.callTool({ name: 'list_opportunities', arguments: { limit: 5 } });
    const body = JSON.parse(textOf(r));
    expect(body.items.map((o: { id: string }) => o.id)).toEqual(['o0', 'o1', 'o2', 'o3', 'o4']);
    expect(body.total).toBe(30);
    expect(body.note).toMatch(/5 de 30/);

    const all = JSON.parse(textOf(await client.callTool({ name: 'list_opportunities', arguments: {} })));
    expect(all.items).toHaveLength(20);
    expect(all.total).toBe(30);
  });
});

// Centro de búsqueda: el agente lanza búsquedas por el Centro (activador AGENT).
describe('search center tools', () => {
  it('trigger_search lanza la búsqueda con el activador AGENT', async () => {
    const { calls, fetchFn } = recorder(() => Response.json([{ id: 'r1' }]));
    const client = await connect(fetchFn);
    const id = '7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22';
    await client.callTool({ name: 'trigger_search', arguments: { searchDefinitionId: id } });
    expect(calls[0]).toMatchObject({ method: 'POST', body: { trigger: 'AGENT' } });
    expect(calls[0].url.pathname).toBe(`/search-definitions/${id}/runs`);
  });

  it('si el Centro rechaza la búsqueda, el agente ve el motivo', async () => {
    const { fetchFn } = recorder(() =>
      Response.json({ statusCode: 409, message: 'la búsqueda no tiene habilitado el activador AGENT' }, { status: 409 }),
    );
    const client = await connect(fetchFn);
    const r = await client.callTool({
      name: 'trigger_search',
      arguments: { searchDefinitionId: '7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22' },
    });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/no tiene habilitado el activador AGENT/);
  });

  it('start_web_search abre la búsqueda web en el Centro y devuelve sus IDs', async () => {
    const { calls, fetchFn } = recorder(() =>
      Response.json({ searchDefinitionId: 's1', runId: 'r1', sourceId: 'w1' }, { status: 201 }),
    );
    const client = await connect(fetchFn);
    const r = await client.callTool({
      name: 'start_web_search',
      arguments: { terms: ['saas'], zones: ['Valencia'], technologies: ['react'], relationship: 'EMPLOYER' },
    });
    expect(calls[0]).toMatchObject({
      method: 'POST',
      body: { terms: ['saas'], zones: ['Valencia'], technologies: ['react'], relationship: 'EMPLOYER' },
    });
    expect(calls[0].url.pathname).toBe('/agent-searches');
    expect(JSON.parse(textOf(r))).toMatchObject({ searchDefinitionId: 's1', runId: 'r1' });
  });

  it('finish_web_search cierra el run con sus contadores', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'r1', status: 'COMPLETED' }));
    const client = await connect(fetchFn);
    const runId = '7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22';
    await client.callTool({ name: 'finish_web_search', arguments: { runId, saved: 3, discarded: 2 } });
    expect(calls[0]).toMatchObject({
      method: 'PATCH',
      body: { newCount: 3, duplicateCount: 2, finished: true },
    });
    expect(calls[0].url.pathname).toBe(`/runs/${runId}`);
  });

  it('create_company_target vincula la empresa a la búsqueda web', async () => {
    const { calls, fetchFn } = recorder(() =>
      Response.json({ id: 't1', companyId: 'c1', relationship: 'EMPLOYER' }, { status: 201 }),
    );
    const client = await connect(fetchFn);
    const searchDefinitionId = '7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22';
    await client.callTool({
      name: 'create_company_target',
      arguments: { name: 'Acme', relationship: 'EMPLOYER', searchDefinitionId },
    });
    expect(calls[0].body).toMatchObject({ searchDefinitionId, path: 'WEB_PROSPECTING' });
  });
});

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
      arguments: { items: [{ type: 'Exclusion', label: 'No trabajar con WordPress', reason: 'lo dijo en el chat' }] },
    });
    expect(calls[0]).toMatchObject({ method: 'POST', body: { items: [{ type: 'Exclusion', label: 'No trabajar con WordPress' }] } });
    expect(calls[0].url.pathname).toBe('/knowledge/proposals');
    expect(JSON.parse(textOf(r)).items[0].status).toBe('PENDING');

    const bad = await client.callTool({ name: 'propose_knowledge', arguments: { items: [{ type: 'Company', label: 'Acme' }] } });
    expect(bad.isError).toBe(true);
    expect(calls).toHaveLength(1);
  });
});
