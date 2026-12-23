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

async function connect(fetchFn: typeof fetch, sessionId?: string) {
  const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', fetchFn });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(api, sessionId ? { sessionId } : undefined).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  return client;
}

const textOf = (r: Awaited<ReturnType<Client['callTool']>>) => (r.content as { type: string; text: string }[])[0].text;
const json = (r: Awaited<ReturnType<Client['callTool']>>) => JSON.parse(textOf(r));


const TARGET = '11111111-1111-4111-8111-1111111111a1';
const DRAFT = '44444444-4444-4444-8444-4444444444a4';
const NEW_DRAFT = '55555555-5555-4555-8555-5555555555a5';

const row = (over: Record<string, unknown> = {}) => ({
  id: DRAFT,
  targetType: 'COMPANY_TARGET',
  status: 'DRAFT',
  version: 1,
  subject: 'Idea',
  body: 'Hola',
  templateKey: null,
  attachments: [],
  createdAt: '2026-12-12T10:00:00Z',
  contentHash: 'secreto',
  approvals: [{ id: 'a1', approvedHash: 'secreto' }],
  recipientChannel: { value: 'office@quest.test' },
  companyTarget: { id: TARGET, company: { name: 'Quest English' } },
  jobOpportunity: null,
  ...over,
});

describe('Paquete correo · list_communications (solo lectura)', () => {
  it('lee /communications/overview con los filtros y no escribe nada', async () => {
    const page = { items: [{ draftId: DRAFT, delivery: 'SENT', to: 'a@acme.test' }], total: 1 };
    const { calls, fetchFn } = recorder(() => Response.json(page));
    const r = await (await connect(fetchFn)).callTool({ name: 'list_communications', arguments: { companyTargetId: TARGET, delivery: 'SENT' } });
    expect(json(r)).toEqual(page);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url.pathname).toBe('/communications/overview');
    expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({ limit: '30', companyTargetId: TARGET, delivery: 'SENT' });
  });

  it('es de solo lectura y rechaza un estado inventado', async () => {
    const client = await connect(recorder(() => Response.json({})).fetchFn);
    const tool = (await client.listTools()).tools.find((t) => t.name === 'list_communications')!;
    expect(tool.annotations?.readOnlyHint).toBe(true);
    const r = await client.callTool({ name: 'list_communications', arguments: { delivery: 'HACKED' } });
    expect(r.isError).toBe(true);
  });
});

describe('Paquete correo · get_email_draft', () => {
  it('lee el borrador entero (con cuerpo) sin hashes ni aprobaciones', async () => {
    const { calls, fetchFn } = recorder(() => Response.json(row()));
    const r = json(await (await connect(fetchFn)).callTool({ name: 'get_email_draft', arguments: { draftId: DRAFT } }));
    expect(calls[0]).toMatchObject({ method: 'GET' });
    expect(calls[0].url.pathname).toBe(`/drafts/${DRAFT}`);
    expect(r).toMatchObject({ draftId: DRAFT, kind: 'prospect', company: 'Quest English', to: 'office@quest.test', subject: 'Idea', body: 'Hola', attachments: 0 });
    expect(JSON.stringify(r)).not.toContain('secreto');
  });
});

describe('Paquete correo · revise_email_draft', () => {
  it('no edita un borrador descartado ni una versión sustituida (no hace PATCH)', async () => {
    for (const status of ['REJECTED', 'SUPERSEDED']) {
      const { calls, fetchFn } = recorder(() => Response.json(row({ status })));
      const r = await (await connect(fetchFn)).callTool({ name: 'revise_email_draft', arguments: { draftId: DRAFT, body: 'x' } });
      expect(r.isError, status).toBe(true);
      expect(calls.map((c) => c.method)).toEqual(['GET']);
    }
  });

  it('PATCH /drafts/:id/revise con solo lo que cambia y devuelve el draftId nuevo', async () => {
    const { calls, fetchFn } = recorder((c) => Response.json(c.method === 'GET' ? row() : row({ id: NEW_DRAFT, version: 2, subject: 'Nuevo' })));
    const r = json(await (await connect(fetchFn)).callTool({ name: 'revise_email_draft', arguments: { draftId: DRAFT, subject: 'Nuevo' } }));
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PATCH']);
    expect(calls[1].url.pathname).toBe(`/drafts/${DRAFT}/revise`);
    expect(calls[1].body).toEqual({ subject: 'Nuevo' });
    expect(r).toMatchObject({ draftId: NEW_DRAFT, previousDraftId: DRAFT, version: 2 });
  });

  it('exige subject o body y un asunto de una sola línea; muestra el rechazo de la API (ya enviado)', async () => {
    const client = await connect(recorder((c) => (c.method === 'GET' ? Response.json(row()) : Response.json({ message: 'this version was already sent' }, { status: 409 }))).fetchFn);
    expect((await client.callTool({ name: 'revise_email_draft', arguments: { draftId: DRAFT } })).isError).toBe(true);
    expect((await client.callTool({ name: 'revise_email_draft', arguments: { draftId: DRAFT, subject: 'a\nb' } })).isError).toBe(true);
    const r = await client.callTool({ name: 'revise_email_draft', arguments: { draftId: DRAFT, body: 'x' } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('already sent');
  });
});

describe('Paquete correo · propose_discard_email_draft', () => {
  it('solo crea la propuesta discard_email_draft (con la sesión) y no toca el borrador', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'p1', status: 'PENDING' }, { status: 201 }));
    await (await connect(fetchFn, '66666666-6666-4666-8666-666666666666')).callTool({ name: 'propose_discard_email_draft', arguments: { draftId: DRAFT } });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url.pathname).toBe('/assistant/proposals');
    expect(calls[0].body).toEqual({ tool: 'discard_email_draft', params: { draftId: DRAFT }, sessionId: '66666666-6666-4666-8666-666666666666' });
  });

  it('ninguna tool del paquete aprueba, envía ni cancela la cola', async () => {
    const tools = (await (await connect(recorder(() => Response.json({})).fetchFn)).listTools()).tools.map((t) => t.name);
    expect(tools).toEqual(expect.arrayContaining(['list_communications', 'get_email_draft', 'revise_email_draft', 'propose_discard_email_draft']));
    // propose_cancel_plan no toca la cola de correo: solo crea una tarjeta para cancelar un plan de subagentes.
    expect(tools.filter((t) => t !== 'propose_cancel_plan' && /approve|send_now|cancel|delete_draft/.test(t))).toEqual([]);
  });
});
