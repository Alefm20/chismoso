import { z } from 'zod';

// Periodo de las comparaciones del Resumen: últimos N días frente a los N
// anteriores.
export const summaryQuerySchema = z.object({
  period: z.enum(['7', '30']).default('7').transform(Number),
});
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;

// Acciones de auditoría que merecen salir en "Actividad reciente". Las
// internas (grafo de conocimiento, sincronización de correo, mensajes del
// asistente, evidencias, puntuaciones) se dejan fuera: no le dicen nada a la
// persona.
export const ACTIVITY_ACTIONS = [
  'opportunity.ingested',
  'opportunity.verified',
  'company_target.created',
  'company_target.updated',
  'company.created',
  'company.enriched',
  'hiring_signal.created',
  'contact_channel.created',
  'draft.created',
  'draft.revised',
  'approval.created',
  'approval.rejected',
  'communication.sent',
  'communication.send_failed',
  'communication.send_rejected',
  'application.created',
  'application.stage_changed',
  'follow_up.created',
  'follow_up.status_changed',
  'search_definition.created',
  'search_definition.run_triggered',
  'resume.uploaded',
  'preferences.updated',
  'mail_account.connected',
  'mail_account.expired',
] as const;
