// Escribe tools.manifest.json con las tools que registra el servidor MCP.
// La API lo lee en su test de contrato (catálogo del asistente ⊆ plugin).
// Uso: npm run manifest
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { writeFileSync } from 'node:fs';
import { ApiClient } from '../src/api-client.js';
import { createServer } from '../src/server.js';

const api = new ApiClient({ baseUrl: 'http://manifest.invalid', clientKey: 'x', agentToken: 'manifiesto' });
const [clientT, serverT] = InMemoryTransport.createLinkedPair();
await createServer(api).connect(serverT);
const client = new Client({ name: 'manifest', version: '0' });
await client.connect(clientT);
const tools = (await client.listTools()).tools.map((t) => t.name).sort();
writeFileSync(new URL('../tools.manifest.json', import.meta.url), `${JSON.stringify({ tools }, null, 2)}\n`);
console.log(`tools.manifest.json: ${tools.length} tools`);
