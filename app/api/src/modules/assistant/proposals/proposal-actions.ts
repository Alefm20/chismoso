import { BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { PrismaService } from '../../../core/prisma/prisma.service.js';

// Acciones que el asistente PROPONE y solo la persona ejecuta. Cada una dice
// qué parámetros acepta, cómo se describe a la persona (calculado desde los
// datos reales, nunca desde lo que escriba el modelo) y cómo se ejecuta: con
// la clave web, como PERSONA (REQ-003, RULE-004, DEC-075).

export type ProposalRisk = 'write' | 'destructive';

export interface ProposalContext {
  prisma: PrismaService;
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

const clip = (s: string, max = 200) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

const cancelPlanSchema = z.object({ planId: z.string().uuid() });
type CancelPlanParams = z.infer<typeof cancelPlanSchema>;
const LIVE_PLAN = ['PROPOSED', 'APPROVED', 'RUNNING'];

// El asistente propone cancelar un plan; solo la persona lo confirma en la tarjeta.
const cancelPlan: ProposalAction<CancelPlanParams> = {
  schema: cancelPlanSchema,
  async prepare(params, ctx) {
    const plan = await ctx.prisma.agentPlan.findUnique({ where: { id: params.planId }, include: { steps: { select: { status: true } } } });
    if (!plan) throw new NotFoundException('plan no encontrado');
    if (!LIVE_PLAN.includes(plan.status)) throw new BadRequestException(`el plan está ${plan.status}: ya no se puede cancelar`);
    const running = plan.steps.filter((s) => s.status === 'RUNNING').length;
    const pending = plan.steps.filter((s) => ['PENDING', 'QUEUED'].includes(s.status)).length;
    return {
      summary: `Cancelar el plan «${clip(plan.title, 120)}»: ${running} ${running === 1 ? 'paso en marcha se detiene' : 'pasos en marcha se detienen'} al instante y ${pending} pendientes no se harán (no se deshace lo ya hecho)`,
      // 'write': la tarjeta de la web reserva «destructive» para borrados irreversibles.
      risk: 'write',
    };
  },
  async execute(params, ctx) {
    if (!ctx.plans) throw new BadRequestException('cancelar planes no está disponible');
    await ctx.plans.cancel(params.planId);
    return { cancelled: true };
  },
};

export const PROPOSAL_ACTIONS = {
  // Planes con subagentes: cancelar uno en curso (solo lo propone el chat/plugin).
  cancel_plan: cancelPlan,
} as const;

export type ProposalActionName = keyof typeof PROPOSAL_ACTIONS;

export const PROPOSAL_ACTION_NAMES = Object.keys(PROPOSAL_ACTIONS) as [ProposalActionName, ...ProposalActionName[]];

export function proposalAction(name: string): ProposalAction<unknown> | undefined {
  return Object.hasOwn(PROPOSAL_ACTIONS, name) ? (PROPOSAL_ACTIONS as Record<string, ProposalAction<unknown>>)[name] : undefined;
}
