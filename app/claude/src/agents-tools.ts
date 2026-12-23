import { z } from 'zod';
import { DATA_NOTE } from './tool-input.js';
import type { RegisterTools } from './tool-types.js';

// Tools de agentes programados: ver los que hay y proponer uno. Crear, pausar o detener
// lo hace una persona.

const KINDS = ['VIGILAR_PRECIOS', 'INFORME_SEMANAL', 'REPARAR_CANALES'] as const;
const MAX_AGENTS = 50;
const MAX_SUMMARY = 1500;

interface Goal {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  status: string;
  pausedReason: string | null;
  schedule: unknown;
  budget: unknown;
  params: unknown;
  createdBy: { name: string | null } | null;
  nextRunAt: string | null;
  lastRun: { id: string; status: string; summary: string | null; error: string | null; finishedAt: string | null } | null;
}

const clip = (s: string | null) => (s && s.length > MAX_SUMMARY ? `${s.slice(0, MAX_SUMMARY - 1)}…` : s);

export const registerAgentsTools: RegisterTools = (server, api, { ok, fail }, opts) => {
  server.registerTool(
    'list_scheduled_agents',
    {
      title: 'Ver los agentes programados',
      description:
        'Lista los agentes programados que puede ver la persona: tipo, horario en hora de Cuba (`weekdays`: 1 es lunes y 7, domingo), estado, `pausedReason`, quién lo creó (trabaja con sus permisos), última ejecución y `nextRunAt`. Solo lee. Los de tipo CLIENT son objetivos libres sin horario.',
      inputSchema: z.object({ status: z.enum(['ACTIVE', 'PAUSED', 'STOPPED', 'COMPLETED']).optional().describe('Solo los que están así') }),
      annotations: { readOnlyHint: true },
    },
    async ({ status }) => {
      try {
        const goals = (await api.get<Goal[]>('/goals')).filter((g) => !status || g.status === status);
        return ok({
          note: DATA_NOTE,
          total: goals.length,
          agents: goals.slice(0, MAX_AGENTS).map((g) => ({
            id: g.id, kind: g.kind, title: g.title, description: g.description, status: g.status, pausedReason: g.pausedReason, schedule: g.schedule, budget: g.budget,
            params: g.params, createdBy: g.createdBy?.name ?? null, nextRunAt: g.nextRunAt,
            lastRun: g.lastRun && { id: g.lastRun.id, status: g.lastRun.status, finishedAt: g.lastRun.finishedAt, summary: clip(g.lastRun.summary), error: clip(g.lastRun.error) },
          })),
        });
      } catch (err) {
        return fail('No se pudieron leer los agentes programados', err);
      }
    },
  );

  server.registerTool(
    'propose_scheduled_agent',
    {
      title: 'Proponer un agente programado',
      description:
        'Propone crear un agente que trabaja solo a unas horas: VIGILAR_PRECIOS, INFORME_SEMANAL o REPARAR_CANALES. No crea nada: aparece una tarjeta y la confirma una persona que puede configurar la IA; el agente trabajará con los permisos de esa persona y solo deja propuestas. Mira antes list_scheduled_agents para no repetir uno. Sin `schedule`: vigilar, cada día a las 9; informe, los lunes a las 8; reparar, cada día a las 10. Con `waitsFor` "approver", di que la tiene que confirmar otra persona.',
      inputSchema: z.object({
        kind: z.enum(KINDS),
        title: z.string().trim().min(3).max(120).describe('Nombre corto'),
        description: z.string().trim().max(500).optional().describe('Qué debe mirar, con las palabras de la persona'),
        schedule: z
          .object({ hour: z.number().int().min(0).max(23).describe('Hora de Cuba'), weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).describe('1 es lunes y 7, domingo') })
          .optional(),
        minChangePct: z.number().min(0.1).max(100).optional().describe('Solo VIGILAR_PRECIOS: desde qué cambio, en %, destaca un precio (por defecto, 5)'),
        budget: z
          .object({ maxTurns: z.number().int().min(5).max(50).optional(), tokensPerDay: z.number().int().min(1000).max(2_000_000).optional() })
          .optional()
          .describe('Solo si la persona lo pide'),
      }),
    },
    async ({ minChangePct, ...rest }) => {
      try {
        const params = { ...rest, ...(minChangePct === undefined ? {} : { params: { minChangePct } }) };
        return ok(await api.post('/assistant/proposals', { tool: 'create_scheduled_agent', params, ...(opts.sessionId ? { sessionId: opts.sessionId } : {}) }));
      } catch (err) {
        return fail('No se pudo crear la propuesta', err);
      }
    },
  );
};
