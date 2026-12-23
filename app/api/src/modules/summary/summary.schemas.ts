import { z } from 'zod';

// Periodo de la actividad reciente del Resumen: últimos N días.
export const summaryQuerySchema = z.object({
  period: z.enum(['7', '30']).default('7').transform(Number),
});
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;

// Acciones de auditoría que merecen salir en "Actividad reciente". Las
// internas (grafo de conocimiento, mensajes del asistente) se dejan fuera: no
// le dicen nada a la persona.
export const ACTIVITY_ACTIONS = [
  'agent_plan.proposed',
  'agent_plan.approved',
  'agent_plan.rejected',
  'agent_plan.started',
  'agent_plan.done',
  'agent_plan.failed',
  'agent_plan.cancelled',
  'agent_plan.needs_attention',
  'agent_run.completed',
  'agent_run.failed',
  'agent_goal.created',
  'agent_goal.pause',
  'agent_goal.resume',
  'agent_goal.stop',
  'assistant.proposal.created',
  'assistant.proposal.confirmed',
  'assistant.proposal.rejected',
  'assistant.proposal.failed',
  'system_settings.updated',
] as const;
