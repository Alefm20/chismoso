import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { registerAgentsTools } from './agents-tools.js';
import { AccessError, ApiClient } from './api-client.js';
import { registerCatalogTools } from './catalog-tools.js';
import { registerCollectionTools } from './collection-tools.js';
import { registerFxTools } from './fx-tools.js';
import { registerIamTools } from './iam-tools.js';
import { registerKnowledgeTools } from './knowledge-tools.js';
import { registerMarketTools } from './market-tools.js';
import { registerOpsTools } from './ops-tools.js';
import { registerPlanTools } from './plan-tools.js';
import { registerRecipesTools } from './recipes-tools.js';
import type { RegisterTools } from './tool-types.js';
import { registerStoreTools } from './store-tools.js';
import { registerStudyTools } from './study-tools.js';

// Un archivo por dominio: cada uno da de alta las suyas.
const DOMAIN_TOOLS: readonly RegisterTools[] = [
  registerCatalogTools,
  registerFxTools,
  registerMarketTools,
  registerCollectionTools,
  registerRecipesTools,
  registerStoreTools,
  registerStudyTools,
  registerIamTools,
  registerOpsTools,
  registerAgentsTools,
];

export interface ServerOptions {
  /**
   * Tools que se registran. Sin definir, todas (uso directo del plugin en
   * Claude Code). El asistente del dashboard la fija por ámbito: las tools que
   * no se registran no existen para Claude ni ocupan contexto.
   */
  allowedTools?: ReadonlySet<string> | null;
  /** Conversación del asistente: se adjunta a las propuestas para rastrearlas. */
  sessionId?: string;
}

/** `CHISMOSO_TOOLS="a,b"` → conjunto; sin definir → null (todas). Definida pero vacía → ninguna. */
export function parseAllowedTools(raw: string | undefined): Set<string> | null {
  if (raw === undefined) return null;
  return new Set(
    raw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
  );
}

export function createServer(api: ApiClient, options: ServerOptions = {}) {
  const server = new McpServer({ name: 'chismoso', version: '0.1.0' });
  const allowed = options.allowedTools ?? null;
  if (allowed) {
    // Todas las altas pasan por registerTool.
    const register = server.registerTool.bind(server) as unknown as (name: string, ...rest: unknown[]) => unknown;
    (server as unknown as { registerTool: typeof register }).registerTool = (name, ...rest) =>
      allowed.has(name) ? register(name, ...rest) : undefined;
  }

  server.registerTool(
    'system_health',
    {
      title: 'Estado de Chismoso',
      description:
        'Comprueba que la API de Chismoso y su base de datos responden. Úsala antes de trabajar si sospechas que los servidores no están arrancados.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const health = await api.get<{ status: string; db: string }>('/health');
        return { content: [{ type: 'text', text: JSON.stringify(health) }] };
      } catch (err) {
        if (err instanceof AccessError) return fail('No se pudo comprobar el estado', err);
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `La API de Chismoso no responde: ${(err as Error).message}. ¿Está arrancada (npm run dev en app/api)?`,
            },
          ],
        };
      }
    },
  );

  const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }] });
  const fail = (what: string, err: unknown) => ({
    isError: true,
    content: [{ type: 'text' as const, text: `${what}: ${(err as Error).message}` }],
  });

  // Cerebro: leer la memoria y proponer.
  registerKnowledgeTools(server, api, { ok, fail }, { sessionId: options.sessionId });
  // Planes con subagentes: propone un plan que la persona aprueba en la tarjeta del chat.
  registerPlanTools(server, api, { ok, fail }, { sessionId: options.sessionId });
  for (const register of DOMAIN_TOOLS) register(server, api, { ok, fail }, { sessionId: options.sessionId });

  return server;
}
