import { BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { visiblePlans } from '../../../../core/context/identity.js';
import type { ProposalAction, ProposalActions } from './proposal-action.js';

const clip = (s: string, max = 200) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

const cancelPlanSchema = z.object({ planId: z.string().uuid() });
type CancelPlanParams = z.infer<typeof cancelPlanSchema>;
const LIVE_PLAN = ['PROPOSED', 'APPROVED', 'RUNNING'];

// El asistente propone cancelar un plan; solo la persona lo confirma en la tarjeta.
const cancelPlan: ProposalAction<CancelPlanParams> = {
  permission: 'ia.usar',
  schema: cancelPlanSchema,
  async prepare(params, ctx) {
    const plan = await ctx.db.run(ctx.who.tenantId, (tx) =>
      tx.agentPlan.findFirst({ where: { id: params.planId, ...visiblePlans(ctx.who) }, include: { steps: { select: { status: true } } } }),
    );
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

export const GENERAL_ACTIONS = {
  // Planes con subagentes: cancelar uno en curso (solo lo propone el chat/plugin).
  cancel_plan: cancelPlan,
} satisfies ProposalActions;
