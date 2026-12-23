import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

// Cada dominio registra sus tools en src/<dominio>-tools.ts. Aquí se sustituye cada
// registro por uno que da de alta una tool de prueba: así se comprueba que server.ts
// los llama a todos y que el filtro por ámbito también les llega.
const { calls, probe } = vi.hoisted(() => {
  const calls: { domain: string; args: unknown[] }[] = [];
  const probe = (domain: string) => (...args: unknown[]) => {
    calls.push({ domain, args });
    (args[0] as McpServer).registerTool(`probe_${domain}`, { description: domain, inputSchema: z.object({}) }, async () => ({ content: [] }));
  };
  return { calls, probe };
});
vi.mock('./catalog-tools.js', () => ({ registerCatalogTools: probe('catalog') }));
vi.mock('./fx-tools.js', () => ({ registerFxTools: probe('fx') }));
vi.mock('./market-tools.js', () => ({ registerMarketTools: probe('market') }));
vi.mock('./collection-tools.js', () => ({ registerCollectionTools: probe('collection') }));
vi.mock('./recipes-tools.js', () => ({ registerRecipesTools: probe('recipes') }));
vi.mock('./store-tools.js', () => ({ registerStoreTools: probe('store') }));
vi.mock('./study-tools.js', () => ({ registerStudyTools: probe('study') }));
vi.mock('./iam-tools.js', () => ({ registerIamTools: probe('iam') }));
vi.mock('./ops-tools.js', () => ({ registerOpsTools: probe('ops') }));
vi.mock('./agents-tools.js', () => ({ registerAgentsTools: probe('agents') }));

const DOMAINS = ['agents', 'catalog', 'collection', 'fx', 'iam', 'market', 'ops', 'recipes', 'store', 'study'];
const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', agentToken: 'token-de-prueba', fetchFn: async () => Response.json({}) });

async function connect(allowedTools: Set<string> | null) {
  calls.length = 0;
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(api, { allowedTools, sessionId: 's1' }).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  return client;
}

describe('tools por dominio', () => {
  it('hay un archivo por dominio', () => {
    const files = readdirSync(new URL('.', import.meta.url)).filter((f) => f.endsWith('-tools.ts')).map((f) => f.replace('-tools.ts', ''));
    expect(files.filter((f) => !['knowledge', 'plan'].includes(f)).sort()).toEqual(DOMAINS);
  });

  it('el servidor llama a todos con (server, api, helpers, opts)', async () => {
    const client = await connect(null);
    expect(calls.map((c) => c.domain).sort()).toEqual(DOMAINS);
    for (const { args } of calls) {
      expect(args[1]).toBe(api);
      expect(args[2]).toEqual({ ok: expect.any(Function), fail: expect.any(Function) });
      expect(args[3]).toEqual({ sessionId: 's1' });
    }
    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const d of DOMAINS) expect(names).toContain(`probe_${d}`);
  });

  it('un ámbito sin tools registra cero, y uno con una, solo esa', async () => {
    expect((await connect(new Set())).getServerCapabilities()?.tools).toBeUndefined();
    const one = await connect(new Set(['probe_market']));
    expect((await one.listTools()).tools.map((t) => t.name)).toEqual(['probe_market']);
  });

  it('se presenta como chismoso', async () => {
    expect((await connect(null)).getServerVersion()?.name).toBe('chismoso');
  });
});
