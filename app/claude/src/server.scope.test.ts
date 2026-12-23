import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer, parseAllowedTools } from './server.js';

async function names(allowedTools?: Set<string> | null) {
  const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', fetchFn: async () => Response.json({}) });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(api, { allowedTools }).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  // Sin ninguna tool el servidor no anuncia la capacidad `tools`.
  if (!client.getServerCapabilities()?.tools) return [];
  return (await client.listTools()).tools.map((t) => t.name).sort();
}

describe('parseAllowedTools (FINDWORK_TOOLS)', () => {
  it('sin definir = todas; lista = esas; definida pero vacía = ninguna', () => {
    expect(parseAllowedTools(undefined)).toBeNull();
    expect([...parseAllowedTools('a, b ,,c')!]).toEqual(['a', 'b', 'c']);
    expect(parseAllowedTools('')!.size).toBe(0);
  });
});

describe('registro de tools por ámbito', () => {
  it('sin filtro registra todas', async () => {
    const all = await names(null);
    expect(all.length).toBeGreaterThan(10);
  });

  it('con filtro solo existen las pedidas, también las del helper readTool', async () => {
    const got = await names(new Set(['get_profile', 'list_categories', 'knowledge_context']));
    expect(got).toEqual(['get_profile', 'knowledge_context', 'list_categories']);
  });

  it('un nombre que no existe no registra nada ni rompe; vacío = ninguna tool', async () => {
    expect(await names(new Set(['no_existe']))).toEqual([]);
    expect(await names(new Set())).toEqual([]);
  });
});

describe('tools.manifest.json', () => {
  it('está al día: si falla, ejecuta `npm run manifest`', async () => {
    const manifest = JSON.parse(readFileSync(new URL('../tools.manifest.json', import.meta.url), 'utf8')) as { tools: string[] };
    expect(manifest.tools).toEqual(await names(null));
  });
});
