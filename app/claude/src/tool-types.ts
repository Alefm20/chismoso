import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ApiClient } from './api-client.js';

export type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

export interface ToolHelpers {
  ok: (data: unknown) => ToolResult;
  fail: (what: string, err: unknown) => ToolResult;
}

export interface ToolOptions {
  /** Conversación del asistente: se adjunta a las propuestas para rastrearlas. */
  sessionId?: string;
}

/**
 * Alta de las tools de un dominio (src/<dominio>-tools.ts). Usa siempre
 * `server.registerTool`: es la que filtra por ámbito (CHISMOSO_TOOLS).
 */
export type RegisterTools = (server: McpServer, api: ApiClient, helpers: ToolHelpers, opts: ToolOptions) => void;
