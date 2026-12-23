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
const CHANNEL = '22222222-2222-4222-8222-2222222222a2';
const EVIDENCE = '33333333-3333-4333-8333-3333333333a3';
const DRAFT = '44444444-4444-4444-8444-4444444444a4';

describe('Prospectos · correo con aprobación (S4)', () => {
  it('prepare_outreach_email crea el borrador por la API del prospecto y devuelve la vista previa exacta', async () => {
    const preview = { draftId: DRAFT, contentHash: 'h1', to: 'hola@taqueria.test', subject: 'Vuestra web', body: 'Hola' };
    const { calls, fetchFn } = recorder(() => Response.json(preview, { status: 201 }));
    const r = await (await connect(fetchFn)).callTool({
      name: 'prepare_outreach_email',
      arguments: { companyTargetId: TARGET, contactChannelId: CHANNEL, subject: 'Vuestra web', body: 'Hola', citedEvidenceIds: [EVIDENCE] },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST', body: { contactChannelId: CHANNEL, subject: 'Vuestra web', body: 'Hola', citedEvidenceIds: [EVIDENCE] } });
    expect(calls[0].url.pathname).toBe(`/company-targets/${TARGET}/outreach-email`);
    expect(json(r)).toEqual(preview);
  });

  it('prepare_outreach_email muestra el rechazo de la API (contacto no EMAIL, de otra empresa o en no contactar)', async () => {
    const { fetchFn } = recorder(() => Response.json({ message: 'do_not_contact: this address is on the list' }, { status: 400 }));
    const r = await (await connect(fetchFn)).callTool({
      name: 'prepare_outreach_email',
      arguments: { companyTargetId: TARGET, contactChannelId: CHANNEL, subject: 'a', body: 'b' },
    });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/do_not_contact/);
  });

  it('propose_outreach_send solo crea la propuesta outreach_email y no toca aprobaciones ni envíos', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({ id: 'p1', status: 'PENDING' }, { status: 201 }));
    const r = await (await connect(fetchFn, '66666666-6666-4666-8666-666666666666')).callTool({ name: 'propose_outreach_send', arguments: { draftId: DRAFT } });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({ tool: 'outreach_email', params: { draftId: DRAFT }, sessionId: '66666666-6666-4666-8666-666666666666' });
    expect(calls[0].url.pathname).toBe('/assistant/proposals');
    expect(json(r)).toMatchObject({ status: 'PENDING' });
    expect(calls.some((c) => /approvals|communications|drafts/.test(c.url.pathname))).toBe(false);
  });

  it('propose_outreach_send dice que la persona aprueba y envía pulsando Confirmar en la tarjeta', async () => {
    const tool = (await (await connect(recorder(() => Response.json({})).fetchFn)).listTools()).tools.find((t) => t.name === 'propose_outreach_send')!;
    expect(tool.description).toMatch(/Confirmar/);
    expect(tool.description).toMatch(/No envía ni aprueba/);
  });

  it('el asunto es de una sola línea (sin CR/LF)', async () => {
    const { calls, fetchFn } = recorder(() => Response.json({}));
    const r = await (await connect(fetchFn)).callTool({
      name: 'prepare_outreach_email',
      arguments: { companyTargetId: TARGET, contactChannelId: CHANNEL, subject: 'a\r\nBcc: x@y.z', body: 'b' },
    });
    expect(r.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
