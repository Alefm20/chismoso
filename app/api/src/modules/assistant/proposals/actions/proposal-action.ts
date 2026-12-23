import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';
import type { PermissionKey } from '../../../../core/auth/permission-registry.js';
import type { Viewer } from '../../../../core/context/identity.js';
import type { TenantDb } from '../../../../core/prisma/tenant-db.js';
import type { ProposalApi } from '../proposal-api.js';

// Acciones que el asistente PROPONE y solo la persona ejecuta. Cada una dice
// qué parámetros acepta, cómo se describe a la persona (calculado desde los
// datos reales, nunca desde lo que escriba el modelo) y cómo se ejecuta: con
// la clave web, como PERSONA (REQ-003, RULE-004, DEC-075).

export type ProposalRisk = 'write' | 'destructive';

export interface ProposalContext {
  /** Datos de la empresa: siempre `db.run(who.tenantId, …)`. */
  db: TenantDb;
  /**
   * Al preparar, la persona a la que se le propone; al ejecutar, quien confirma. La
   * acción solo alcanza lo que esa persona puede ver.
   */
  who: Viewer;
  // cancel_plan: la cancelación normal del plan (instantánea, RISK-024), como PERSON.
  plans?: { cancel(id: string): Promise<unknown> };
  /** Los servicios de las pantallas, con su auditoría. Falta donde no hay una petición (trabajadores). */
  api?: ProposalApi;
  /** Conversación desde la que se propone. */
  sessionId?: string;
  /** La propuesta nació en una ejecución del agente autónomo: lo que lance cuenta como del agente (AGENT). */
  fromAgentRun?: boolean;
}

export function needApi(ctx: ProposalContext): ProposalApi {
  if (!ctx.api) throw new BadRequestException('esta acción solo se propone y se confirma desde la aplicación');
  return ctx.api;
}

export interface ProposalAction<P> {
  /** Permiso que necesita quien la confirma, además de ia.aprobar: el de hacerla a mano. */
  permission: PermissionKey;
  /**
   * Permiso para proponerla. Por defecto, el mismo. Hay que decirlo si `permission` está
   * vetado al asistente (PLUGIN_DENIED_PERMISSIONS) o si la puede pedir quien no puede hacerla.
   */
  proposeWith?: PermissionKey;
  /** Con efectos de worker/externos: la parada de emergencia bloquea su confirmación (AC14). */
  effects?: boolean;
  /** También la puede sugerir un agente sin conversación (ejecución autónoma o subagente de un plan). */
  suggestedByAgent?: boolean;
  /**
   * Lo que lee, en vez del resumen, quien ve la propuesta sin haberla pedido ni tener
   * `permission`. Solo para acciones cuyo resumen lleva un dato que esa persona no puede ver.
   */
  hiddenSummary?: string;
  schema: z.ZodType<P>;
  /**
   * Valida contra los datos reales y describe la acción. `summary` es lo único que ve quien
   * aprueba, que puede no ser quien la pidió: con todo lo que hace falta para decidir y sin
   * texto libre de la conversación.
   */
  prepare(params: P, ctx: ProposalContext): Promise<{ summary: string; risk: ProposalRisk; prepared?: Record<string, unknown> }>;
  /** `prepared`: lo que `prepare` dejó guardado en la propuesta. */
  execute(params: P, ctx: ProposalContext, prepared: Record<string, unknown>): Promise<unknown>;
}

/** Lo que exporta cada <dominio>.actions.ts: nombre de la acción → acción. */
export type ProposalActions = Record<string, ProposalAction<unknown>>;
