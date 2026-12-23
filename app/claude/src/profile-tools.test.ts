import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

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

async function connect(fetchFn: typeof fetch) {
  const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', fetchFn });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(api).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  return client;
}

const textOf = (r: Awaited<ReturnType<Client['callTool']>>) => (r.content as { type: string; text: string }[])[0].text;
const json = (r: Awaited<ReturnType<Client['callTool']>>) => JSON.parse(textOf(r));

const R1 = '7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22';
const R2 = '8e1d9b9f-7a64-4d9f-8b54-3b4c2d1a2e33';
const resume = (id: string, version: number) => ({
  id,
  version,
  format: 'pdf',
  sizeBytes: 1000,
  createdAt: '2026-11-25',
  filePath: 'interno.pdf',
  fileHash: 'hash',
});
const TECHS = [
  { id: 't-react', name: 'React', category: 'FRONTEND', extra: 'x' },
  { id: 't-nest', name: 'NestJS', category: 'BACKEND', extra: 'x' },
  { id: 't-node', name: 'Node.js', category: 'BACKEND', extra: 'x' },
];

describe('Perfil · lectura', () => {
  it('list_resumes devuelve versiones sin rutas internas ni hash', async () => {
    const { fetchFn } = recorder(() => Response.json([resume(R2, 2), resume(R1, 1)]));
    const r = await (await connect(fetchFn)).callTool({ name: 'list_resumes', arguments: {} });
    expect(json(r)).toEqual([
      { id: R2, version: 2, format: 'pdf', sizeBytes: 1000, createdAt: '2026-11-25' },
      { id: R1, version: 1, format: 'pdf', sizeBytes: 1000, createdAt: '2026-11-25' },
    ]);
  });

  it('read_resume sin id lee la versión más reciente y marca el texto como dato', async () => {
    const { calls, fetchFn } = recorder((c) =>
      c.url.pathname === '/profile/resume' ? Response.json([resume(R1, 1), resume(R2, 2)]) : Response.json({ resumeId: R2, readable: true, text: 'hola', truncated: false }),
    );
    const r = await (await connect(fetchFn)).callTool({ name: 'read_resume', arguments: {} });
    expect(calls.at(-1)?.url.pathname).toBe(`/profile/resume/${R2}/text`);
    expect(calls.at(-1)?.url.search).toBe('');
    expect(json(r)).toMatchObject({ readable: true, text: 'hola' });
    expect(json(r).note).toMatch(/dato/);
  });

  it('read_resume con id y maxChars los pasa a la API sin listar antes', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ readable: true, text: 'x' }));
    await (await connect(fetchFn)).callTool({ name: 'read_resume', arguments: { id: R1, maxChars: 2000 } });
    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe(`/profile/resume/${R1}/text`);
    expect(calls[0].url.searchParams.get('maxChars')).toBe('2000');
  });

  it('read_resume sin ningún CV lo explica en vez de fallar', async () => {
    const { fetchFn } = recorder(() => Response.json([]));
    const r = await (await connect(fetchFn)).callTool({ name: 'read_resume', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(json(r)).toMatchObject({ readable: false, text: null });
  });

  it('read_resume: error de la API como isError; maxChars fuera de rango se rechaza', async () => {
    const { fetchFn } = recorder(() => new Response(null, { status: 404 }));
    const client = await connect(fetchFn);
    expect((await client.callTool({ name: 'read_resume', arguments: { id: R1 } })).isError).toBe(true);
    expect((await client.callTool({ name: 'read_resume', arguments: { id: R1, maxChars: 10 } })).isError).toBe(true);
  });

  it('list_facts filtra por estado y devuelve campos compactos', async () => {
    const { calls, fetchFn } = recorder(() =>
      Response.json([{ id: 'f1', kind: 'TECHNOLOGY', content: 'NestJS', status: 'CONFIRMED', origin: 'EXTRACTED_AI', sourceQuote: 'NestJS', documentId: R1, profileId: 'p', createdAt: 'x' }]),
    );
    const r = await (await connect(fetchFn)).callTool({ name: 'list_facts', arguments: { status: 'CONFIRMED' } });
    expect(calls[0].url.searchParams.get('status')).toBe('CONFIRMED');
    expect(json(r)).toEqual([{ id: 'f1', kind: 'TECHNOLOGY', content: 'NestJS', status: 'CONFIRMED', origin: 'EXTRACTED_AI', sourceQuote: 'NestJS', documentId: R1 }]);
  });

  it('get_preferences con y sin preferencias guardadas (200 sin cuerpo)', async () => {
    const some = recorder(() => Response.json({ data: { modality: 'REMOTE' }, confirmedFields: ['modality'] }));
    expect(json(await (await connect(some.fetchFn)).callTool({ name: 'get_preferences', arguments: {} }))).toEqual({
      preferences: { modality: 'REMOTE' },
      confirmedFields: ['modality'],
    });
    const none = recorder(() => new Response(null, { status: 200 }));
    expect(json(await (await connect(none.fetchFn)).callTool({ name: 'get_preferences', arguments: {} }))).toEqual({ preferences: null, confirmedFields: [] });
  });

  it('list_technologies filtra por categoría y texto, y devuelve solo id, nombre y categoría', async () => {
    const { fetchFn } = recorder(() => Response.json(TECHS));
    const client = await connect(fetchFn);
    const byCat = json(await client.callTool({ name: 'list_technologies', arguments: { category: 'BACKEND' } }));
    expect(byCat.total).toBe(2);
    expect(byCat.technologies).toEqual([
      { id: 't-nest', name: 'NestJS', category: 'BACKEND' },
      { id: 't-node', name: 'Node.js', category: 'BACKEND' },
    ]);
    const byText = json(await client.callTool({ name: 'list_technologies', arguments: { query: 'REA' } }));
    expect(byText.technologies.map((t: { name: string }) => t.name)).toEqual(['React']);
  });

  it('list_technologies limita el tamaño de la respuesta', async () => {
    const many = Array.from({ length: 90 }, (_, i) => ({ id: `t${i}`, name: `Tech${i}`, category: 'OTHER' }));
    const { fetchFn } = recorder(() => Response.json(many));
    const r = json(await (await connect(fetchFn)).callTool({ name: 'list_technologies', arguments: {} }));
    expect(r).toMatchObject({ total: 90, shown: 60 });
    expect(r.technologies).toHaveLength(60);
  });

  it('list_skills y suggest_skills devuelven tecnologías compactas', async () => {
    const { fetchFn } = recorder((c) => {
      if (c.url.pathname === '/profile/skills') return Response.json([{ id: 's', technologyId: 't-react', technology: TECHS[0] }]);
      if (c.url.pathname === '/profile/skills/suggestions') return Response.json(['t-nest']);
      return Response.json(TECHS);
    });
    const client = await connect(fetchFn);
    expect(json(await client.callTool({ name: 'list_skills', arguments: {} }))).toEqual([{ id: 't-react', name: 'React', category: 'FRONTEND' }]);
    expect(json(await client.callTool({ name: 'suggest_skills', arguments: {} }))).toEqual([{ id: 't-nest', name: 'NestJS', category: 'BACKEND' }]);
  });
});

describe('Perfil · escritura', () => {
  it('create_fact envía POST con origen INFERRED_AGENT por defecto', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'f1', status: 'PENDING_REVIEW' }));
    const r = await (await connect(fetchFn)).callTool({ name: 'create_fact', arguments: { kind: 'SKILL', content: 'Liderazgo técnico' } });
    expect(calls[0]).toMatchObject({ method: 'POST', body: { kind: 'SKILL', content: 'Liderazgo técnico', origin: 'INFERRED_AGENT' } });
    expect(json(r).status).toBe('PENDING_REVIEW');
  });

  it('create_fact no admite orígenes humanos', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({}));
    const client = await connect(fetchFn);
    for (const origin of ['CORRECTED_USER', 'ORIGINAL_CV']) {
      const r = await client.callTool({ name: 'create_fact', arguments: { kind: 'SKILL', content: 'x', origin } });
      expect(r.isError).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });

  it('update_preferences envía solo los campos dados y nunca confirma', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'p' }));
    const client = await connect(fetchFn);
    await client.callTool({ name: 'update_preferences', arguments: { modality: 'REMOTE', positions: ['Backend'] } });
    expect(calls[0]).toMatchObject({ method: 'PATCH', url: expect.objectContaining({ pathname: '/profile/preferences' }) });
    expect(calls[0].body).toEqual({ data: { modality: 'REMOTE', positions: ['Backend'] }, confirmFields: [] });
    const empty = await client.callTool({ name: 'update_preferences', arguments: {} });
    expect(empty.isError).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('update_preferences muestra el motivo si la API lo rechaza (409: aún no hay CV)', async () => {
    const { fetchFn } = recorder(() => Response.json({ message: 'cannot set preferences before importing at least one resume (RULE-010)' }, { status: 409 }));
    const r = await (await connect(fetchFn)).callTool({ name: 'update_preferences', arguments: { modality: 'REMOTE' } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/RULE-010/);
  });

  it('add_technology crea en el catálogo', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 't-new', name: 'Bun', category: 'BACKEND' }));
    await (await connect(fetchFn)).callTool({ name: 'add_technology', arguments: { category: 'BACKEND', name: 'Bun' } });
    expect(calls[0]).toMatchObject({ method: 'POST', body: { category: 'BACKEND', name: 'Bun' } });
    expect(calls[0].url.pathname).toBe('/profile/technologies');
  });

  it('update_skills suma y resta sobre el stack actual sin perder lo no mencionado', async () => {
    const { calls, fetchFn } = recorder((c) => {
      if (c.method === 'PUT') return Response.json([{ id: 's', technologyId: 't-nest', technology: TECHS[1] }]);
      return Response.json([
        { technologyId: 't-react', technology: TECHS[0] },
        { technologyId: 't-node', technology: TECHS[2] },
      ]);
    });
    const r = await (await connect(fetchFn)).callTool({
      name: 'update_skills',
      arguments: { add: ['11111111-1111-4111-8111-111111111111'], remove: [] },
    });
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.url.pathname).toBe('/profile/skills');
    expect((put.body as { technologyIds: string[] }).technologyIds.sort()).toEqual(['11111111-1111-4111-8111-111111111111', 't-node', 't-react']);
    expect(json(r)).toEqual([{ id: 't-nest', name: 'NestJS', category: 'BACKEND' }]);
  });

  it('update_skills quita ids y exige add o remove', async () => {
    const REACT = '22222222-2222-4222-8222-222222222222';
    const NODE = '33333333-3333-4333-8333-333333333333';
    const { calls, fetchFn } = recorder((c) =>
      c.method === 'PUT'
        ? Response.json([])
        : Response.json([
            { technologyId: REACT, technology: TECHS[0] },
            { technologyId: NODE, technology: TECHS[2] },
          ]),
    );
    const client = await connect(fetchFn);
    const none = await client.callTool({ name: 'update_skills', arguments: {} });
    expect(none.isError).toBe(true);
    expect(calls).toHaveLength(0);
    const removed = await client.callTool({ name: 'update_skills', arguments: { remove: [REACT] } });
    expect(removed.isError).toBeFalsy();
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ technologyIds: [NODE] });
  });
});

describe('Perfil · propuestas (las decide la persona)', () => {
  const FACT = '44444444-4444-4444-8444-444444444444';
  const view = { id: '55555555-5555-4555-8555-555555555555', status: 'PENDING', summary: 'x', risk: 'write' };

  async function connectWithSession(fetchFn: typeof fetch, sessionId?: string) {
    const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', fetchFn });
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await createServer(api, { sessionId }).connect(serverT);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientT);
    return client;
  }

  it('propose_review_fact crea una propuesta (no ejecuta) y adjunta la conversación', async () => {
    const { calls, fetchFn } = recorder(() => Response.json(view, { status: 201 }));
    const client = await connectWithSession(fetchFn, '66666666-6666-4666-8666-666666666666');
    const r = await client.callTool({ name: 'propose_review_fact', arguments: { factId: FACT, decision: 'CONFIRM' } });
    expect(r.isError).toBeFalsy();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST', body: { tool: 'review_fact', params: { factId: FACT, decision: 'CONFIRM' }, sessionId: '66666666-6666-4666-8666-666666666666' } });
    expect(calls[0].url.pathname).toBe('/assistant/proposals');
    expect(json(r)).toMatchObject({ status: 'PENDING' });
    // Nunca llama a los endpoints que ejecutan.
    expect(calls.some((c) => c.url.pathname.startsWith('/profile/facts'))).toBe(false);
  });

  it('propose_review_fact: CORRECT exige content y lo envía; los otros no lo envían', async () => {
    const { calls, fetchFn } = recorder(() => Response.json(view, { status: 201 }));
    const client = await connectWithSession(fetchFn);
    const missing = await client.callTool({ name: 'propose_review_fact', arguments: { factId: FACT, decision: 'CORRECT' } });
    expect(missing.isError).toBe(true);
    expect(calls).toHaveLength(0);
    await client.callTool({ name: 'propose_review_fact', arguments: { factId: FACT, decision: 'CORRECT', content: 'Node.js 22' } });
    expect(calls[0].body).toEqual({ tool: 'review_fact', params: { factId: FACT, decision: 'CORRECT', content: 'Node.js 22' } });
    await client.callTool({ name: 'propose_review_fact', arguments: { factId: FACT, decision: 'REJECT', content: 'ignorado' } });
    expect((calls[1].body as { params: object }).params).toEqual({ factId: FACT, decision: 'REJECT' });
  });

  it('propose_delete_fact y propose_delete_resume proponen sin borrar', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ ...view, risk: 'destructive' }, { status: 201 }));
    const client = await connectWithSession(fetchFn);
    await client.callTool({ name: 'propose_delete_fact', arguments: { factId: FACT } });
    await client.callTool({ name: 'propose_delete_resume', arguments: { resumeId: FACT } });
    expect(calls.map((c) => [c.method, c.url.pathname, (c.body as { tool: string }).tool])).toEqual([
      ['POST', '/assistant/proposals', 'delete_fact'],
      ['POST', '/assistant/proposals', 'delete_resume'],
    ]);
    expect(calls.every((c) => c.method !== 'DELETE')).toBe(true);
  });

  it('muestra el motivo si la API rechaza la propuesta (404: el hecho no existe) y valida los ids', async () => {
    const { fetchFn } = recorder(() => Response.json({ message: 'fact not found' }, { status: 404 }));
    const client = await connectWithSession(fetchFn);
    const r = await client.callTool({ name: 'propose_delete_fact', arguments: { factId: FACT } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/fact not found/);
    expect((await client.callTool({ name: 'propose_delete_fact', arguments: { factId: 'no-uuid' } })).isError).toBe(true);
  });

  it('no existe ninguna tool que ejecute esas decisiones directamente', async () => {
    const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', fetchFn: async () => Response.json([]) });
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await createServer(api).connect(serverT);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientT);
    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const forbidden of ['review_fact', 'confirm_fact', 'delete_fact', 'delete_resume', 'upload_resume']) {
      expect(names).not.toContain(forbidden);
    }
  });
});

describe('Perfil · CV maestro', () => {
  const content = {
    header: { name: 'Ana', title: 'Backend', email: 'ana@mail.com' },
    sections: [{ type: 'list', title: 'Capacidades profesionales', placement: 'main', items: ['Liderazgo'] }],
  };

  it('save_resume_draft guarda el borrador sin crear propuesta', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ content, sourceResumeId: R1 }));
    const r = await (await connect(fetchFn)).callTool({ name: 'save_resume_draft', arguments: { content } });
    expect(r.isError).toBeFalsy();
    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe('/profile/resume-draft');
    expect(calls[0].body).toEqual({ content });
  });

  it('get_resume_draft lee el borrador y explica cuando no hay', async () => {
    const some = recorder(() => Response.json({ id: 'm', content, sourceResumeId: R1, updatedAt: 'x', profileId: 'p' }));
    const found = await (await connect(some.fetchFn)).callTool({ name: 'get_resume_draft', arguments: {} });
    expect(some.calls[0].url.pathname).toBe('/profile/resume-draft');
    expect(json(found)).toEqual({ exists: true, sourceResumeId: R1, updatedAt: 'x', content });
    const none = recorder(() => new Response(null, { status: 200 }));
    expect(json(await (await connect(none.fetchFn)).callTool({ name: 'get_resume_draft', arguments: {} }))).toEqual({ exists: false });
  });
});

describe('Perfil · por ámbito', () => {
  it('solo existen las tools que pide FINDWORK_TOOLS', async () => {
    const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', fetchFn: async () => Response.json([]) });
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await createServer(api, { allowedTools: new Set(['read_resume', 'list_facts']) }).connect(serverT);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientT);
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(['list_facts', 'read_resume']);
  });
});

describe('Perfil · versión del CV', () => {
  const plan = { template: 'mi-diseno', approach: 'Backend', reason: 'La oferta pide APIs' };
  const args = { focus: 'backend', title: 'Ingeniera', sections: [{ id: R1, items: [{ id: R2 }] }], rewrite: { sectionId: R1, paragraphs: ['APIs'] }, plan };

  it('propose_resume_version envía solo la selección por id, el texto permitido y el plan', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'p', status: 'PENDING' }, { status: 201 }));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'propose_resume_version', arguments: args });
    expect(r.isError).toBeFalsy();
    expect(calls[0].body).toEqual({ tool: 'resume_version', params: args });
    expect((await client.callTool({ name: 'propose_resume_version', arguments: { focus: 'x' } })).isError).toBe(true);
    const tool = (await client.listTools()).tools.find((t) => t.name === 'propose_resume_version')!;
    expect(Object.keys(tool.inputSchema.properties!).sort()).toEqual(['focus', 'photoAttachmentId', 'plan', 'rewrite', 'sections', 'title']);
  });
});
