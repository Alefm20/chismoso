import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ApiClient } from './api-client.js';
import { createServer, parseAllowedTools } from './server.js';

function createApi(): ApiClient {
  try {
    return new ApiClient({
      baseUrl: process.env.API_URL ?? 'http://127.0.0.1:4000',
      clientKey: process.env.PLUGIN_CLIENT_KEY ?? '',
      agentToken: process.env.CHISMOSO_AGENT_TOKEN ?? '',
    });
  } catch (err) {
    // Por stderr: stdout es el canal MCP. Los mensajes de ApiClient no llevan valores.
    console.error(`El plugin de Chismoso no arranca: ${(err as Error).message}.`);
    process.exit(1);
  }
}

// CHISMOSO_TOOLS (lo fija la API por ámbito del asistente): solo esas tools existen.
await createServer(createApi(), {
  allowedTools: parseAllowedTools(process.env.CHISMOSO_TOOLS),
  sessionId: process.env.CHISMOSO_SESSION_ID || undefined,
}).connect(new StdioServerTransport());
