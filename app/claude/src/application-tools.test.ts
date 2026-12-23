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

const OFFER = '11111111-1111-4111-8111-111111111111';
const APP = '22222222-2222-4222-8222-222222222222';
const DRAFT = '33333333-3333-4333-8333-333333333333';

describe('Candidaturas · tools del agente (B2)', () => {
  it('prepare_application llama a la API para crear/recuperar la candidatura de la oferta', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ applicationId: APP, channel: 'EMAIL' }));
    const r = await (await connect(fetchFn)).callTool({ name: 'prepare_application', arguments: { jobOpportunityId: OFFER } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST', body: { jobOpportunityId: OFFER } });
    expect(calls[0].url.pathname).toBe('/applications/prepare');
    expect(json(r)).toMatchObject({ channel: 'EMAIL' });
  });

  it('choose_email_template lee la plantilla elegida con su motivo (solo lectura)', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ key: 'tech', reason: 'tecnológica', templates: [] }));
    const r = await (await connect(fetchFn)).callTool({ name: 'choose_email_template', arguments: { applicationId: APP } });
    expect(calls[0]).toMatchObject({ method: 'GET' });
    expect(calls[0].url.pathname).toBe(`/applications/${APP}/email-template`);
    expect(json(r)).toMatchObject({ key: 'tech' });
  });

  it('preview_application_email envía asunto, texto y plantilla; el HTML nunca lo escribe el agente', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ draftId: DRAFT, html: '<p>x</p>', text: 'x' }));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'preview_application_email', arguments: { applicationId: APP, subject: 'Candidatura', body: 'Hola', templateKey: 'creative' } });
    expect(calls[0].url.pathname).toBe(`/applications/${APP}/email-preview`);
    expect(calls[0].body).toEqual({ subject: 'Candidatura', body: 'Hola', templateKey: 'creative' });
    expect(json(r)).toMatchObject({ draftId: DRAFT });
    const tool = (await client.listTools()).tools.find((t) => t.name === 'preview_application_email')!;
    expect(Object.keys((tool.inputSchema as { properties: object }).properties)).not.toContain('html');
    expect((await client.callTool({ name: 'preview_application_email', arguments: { applicationId: APP, subject: 'a', body: 'b', templateKey: 'inventada' } })).isError).toBe(true);
  });

  it('propose_application_send solo crea una propuesta (application_email) y no toca aprobaciones ni envíos', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'p1', status: 'PENDING' }, { status: 201 }));
    const r = await (await connect(fetchFn, '66666666-6666-4666-8666-666666666666')).callTool({ name: 'propose_application_send', arguments: { draftId: DRAFT } });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({ tool: 'application_email', params: { draftId: DRAFT }, sessionId: '66666666-6666-4666-8666-666666666666' });
    expect(calls[0].url.pathname).toBe('/assistant/proposals');
    expect(json(r)).toMatchObject({ status: 'PENDING' });
    expect(calls.some((c) => /approvals|communications/.test(c.url.pathname))).toBe(false);
  });

  it('propose_application_send avisa de que la persona debe aprobar antes en la vista previa y confirmar solo envía', async () => {
    const tool = (await (await connect(recorder(() => Response.json({})).fetchFn)).listTools()).tools.find((t) => t.name === 'propose_application_send')!;
    expect(tool.description).toMatch(/aprob/i);
    expect(tool.description).toMatch(/\/applications\//);
    expect(tool.description).toMatch(/needs_preview_approval/);
    expect(tool.description).not.toMatch(/aprueba ese contenido exacto/);
  });

  it('muestra el motivo si la API rechaza (404) y valida los ids', async () => {
    const { fetchFn } = recorder(() => Response.json({ message: 'job opportunity not found' }, { status: 404 }));
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'prepare_application', arguments: { jobOpportunityId: OFFER } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/not found/);
    expect((await client.callTool({ name: 'prepare_application', arguments: { jobOpportunityId: 'no' } })).isError).toBe(true);
  });

  it('no existe ninguna tool que apruebe o envíe', async () => {
    const names = (await (await connect(recorder(() => Response.json({})).fetchFn)).listTools()).tools.map((t) => t.name);
    expect(names.filter((n) => /approve|send_/.test(n))).toEqual([]);
  });
});
