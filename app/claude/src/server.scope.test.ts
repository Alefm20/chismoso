import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';
import { createServer, parseAllowedTools } from './server.js';

const TOOLS = [
  'get_plan_status',
  'get_plan_step_log',
  'knowledge_context',
  'knowledge_neighbors',
  'list_active_plans',
  'propose_cancel_plan',
  'propose_knowledge',
  'propose_plan',
  'system_health',
];

async function listTools(allowedTools?: Set<string> | null) {
  const api = new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', fetchFn: async () => Response.json({}) });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createServer(api, { allowedTools }).connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  // Sin ninguna tool el servidor no anuncia la capacidad `tools`.
  if (!client.getServerCapabilities()?.tools) return [];
  return (await client.listTools()).tools;
}

const names = async (allowedTools?: Set<string> | null) => (await listTools(allowedTools)).map((t) => t.name).sort();

describe('parseAllowedTools (CHISMOSO_TOOLS)', () => {
  it('sin definir = todas; lista = esas; definida pero vacía = ninguna', () => {
    expect(parseAllowedTools(undefined)).toBeNull();
    expect([...parseAllowedTools('a, b ,,c')!]).toEqual(['a', 'b', 'c']);
    expect(parseAllowedTools('')!.size).toBe(0);
  });
});

describe('registro de tools por ámbito', () => {
  it('sin filtro registra exactamente las 9 tools', async () => {
    expect(await names(null)).toEqual(TOOLS);
  });

  it('con filtro solo existen las pedidas, vengan del módulo que vengan', async () => {
    const got = await names(new Set(['system_health', 'propose_plan', 'knowledge_context']));
    expect(got).toEqual(['knowledge_context', 'propose_plan', 'system_health']);
  });

  it('ninguna tool menciona empleo, CV, correo ni FindWork', async () => {
    for (const tool of await listTools(null)) {
      expect(JSON.stringify(tool), tool.name).not.toMatch(/findwork|empleo|empleador|\bcv\b|curr[ií]cul|correo|candidatura|oferta|prospect/i);
    }
  });

  it('un nombre que no existe no registra nada ni rompe; vacío = ninguna tool', async () => {
    expect(await names(new Set(['no_existe']))).toEqual([]);
    expect(await names(new Set())).toEqual([]);
  });
});

describe('tools.manifest.json', () => {
  it('está al día: si falla, ejecuta `npm run manifest`', async () => {
    const manifest = JSON.parse(readFileSync(new URL('../tools.manifest.json', import.meta.url), 'utf8')) as { tools: string[] };
    expect(manifest.tools).toEqual(TOOLS);
    expect(manifest.tools).toEqual(await names(null));
  });
});
