import type { z } from 'zod';
import type { Viewer } from '../../../../core/context/identity.js';
import type { TenantDb } from '../../../../core/prisma/tenant-db.js';

// Acciones que el asistente PROPONE y solo la persona ejecuta. Cada una dice
// qué parámetros acepta, cómo se describe a la persona (calculado desde los
// datos reales, nunca desde lo que escriba el modelo) y cómo se ejecuta: con
// la clave web, como PERSONA (REQ-003, RULE-004, DEC-075).

export type ProposalRisk = 'write' | 'destructive';

export interface ProposalContext {
  /** Datos de la empresa: siempre `db.run(who.tenantId, …)`. */
  db: TenantDb;
  /** Persona a la que se le propone: la acción solo alcanza lo que ella puede ver. */
  who: Viewer;
  // cancel_plan: la cancelación normal del plan (instantánea, RISK-024), como PERSON.
  plans?: { cancel(id: string): Promise<unknown> };
  /** Conversación desde la que se propone. */
  sessionId?: string;
  /** La propuesta nació en una ejecución del agente autónomo: lo que lance cuenta como del agente (AGENT). */
  fromAgentRun?: boolean;
}

export interface ProposalAction<P> {
  /** Con efectos de worker/externos: la parada de emergencia bloquea su confirmación (AC14). */
  effects?: boolean;
  /** También la puede sugerir un agente sin conversación (ejecución autónoma o subagente de un plan). */
  suggestedByAgent?: boolean;
  schema: z.ZodType<P>;
  /** Valida contra los datos reales y describe la acción a la persona. */
  prepare(params: P, ctx: ProposalContext): Promise<{ summary: string; risk: ProposalRisk; prepared?: Record<string, unknown> }>;
  /** `prepared`: lo que `prepare` dejó guardado en la propuesta. */
  execute(params: P, ctx: ProposalContext, prepared: Record<string, unknown>): Promise<unknown>;
}

/** Lo que exporta cada <dominio>.actions.ts: nombre de la acción → acción. */
export type ProposalActions = Record<string, ProposalAction<unknown>>;
