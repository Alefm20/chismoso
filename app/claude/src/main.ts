import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ApiClient } from './api-client.js';
import { createServer, parseAllowedTools } from './server.js';

const api = new ApiClient({
  baseUrl: process.env.API_URL ?? 'http://127.0.0.1:4000',
  clientKey: process.env.PLUGIN_CLIENT_KEY ?? '',
});

// CHISMOSO_TOOLS (lo fija la API por ámbito del asistente): solo esas tools existen.
await createServer(api, {
  allowedTools: parseAllowedTools(process.env.CHISMOSO_TOOLS),
  sessionId: process.env.CHISMOSO_SESSION_ID || undefined,
}).connect(new StdioServerTransport());
