import { BadRequestException, ConflictException, GoneException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PlanSignals } from './plan-signals.service.js';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AuditService } from '../../../core/audit/audit.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { SKILLS_DIR } from '../../assistant/chat-loader.js';
import { subagentTooling, subagentType } from '../subagents/subagent-types.js';
import { planHash, type PlanHashInput } from './plan-hash.js';
import { PlanEventsService } from './plan-events.service.js';
import { PlanProcesses } from './plan-processes.js';
import { MAX_STEPS_PER_WAVE, parsePlanTemplate } from './plan-template.js';

export const PLAN_TEMPLATES_DIR = Symbol('PLAN_TEMPLATES_DIR');
export const PLAN_TTL_MS = 24 * 60 * 60 * 1000;

export interface PlanStepInput {
  order: number;
  wave: number;
  subagentType: string;
  title: string;
  instructions: string;
  dependsOn: number[];
}

export interface CreatePlanInput {
  skill: string;
  title: string;
  scope: string;
  sessionId?: string;
  origin: 'CHAT' | 'USER_REQUEST' | 'AGENT';
  questions: { question: string; answer: string }[];
  contemplates: string[];
  limits: Record<string, number>;
  budget: { maxClaudeCalls: number; maxTurnsPerStep: number; maxMinutes: number };
  steps: PlanStepInput[];
}

const include = { steps: { orderBy: { order: 'asc' as const } } };

@Injectable()
export class AgentPlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: PlanEventsService,
    private readonly processes: PlanProcesses,
    @Inject(PLAN_TEMPLATES_DIR) private readonly templatesDir: string = SKILLS_DIR,
    @Optional() private readonly signals?: PlanSignals,
  ) {}

  async createProposed(input: CreatePlanInput, actorType: 'PERSON' | 'AGENT' = 'AGENT') {
    const file = join(this.templatesDir, input.skill, 'plan.md');
    if (!/^[a-z0-9-]+$/.test(input.skill) || !existsSync(file)) {
      throw new BadRequestException(`la skill «${input.skill}» no tiene plan.md: no se puede proponer un plan`);
    }
    const parsed = parsePlanTemplate(readFileSync(file, 'utf8'));
    if (!parsed.ok) throw new BadRequestException(`plan.md de ${input.skill} inválido: ${parsed.errors.join('; ')}`);
    const errors = validateAgainstTemplate(input, parsed.template);
    if (errors.length) throw new BadRequestException(`el plan se sale de la plantilla: ${errors.join('; ')}`);

    const steps = input.steps.map((s) => {
      const tooling = subagentTooling(subagentType(s.subagentType)!);
      return { ...s, tools: tooling.tools.map((t) => t.id), skills: [...tooling.skills] };
    });
    const hash = planHash({ title: input.title, skill: input.skill, scope: input.scope, contemplates: input.contemplates, limits: input.limits, budget: input.budget, steps });
    const plan = await this.prisma.agentPlan.create({
      data: {
        title: input.title,
        skill: input.skill,
        scope: input.scope,
        sessionId: input.sessionId,
        origin: input.origin,
        questions: input.questions as Prisma.InputJsonValue,
        contemplates: input.contemplates,
        limits: input.limits as Prisma.InputJsonValue,
        budget: input.budget as Prisma.InputJsonValue,
        hash,
        status: 'PROPOSED',
        expiresAt: new Date(Date.now() + PLAN_TTL_MS),
        steps: { create: steps },
      },
      include,
    });
    await this.record(plan.id, 'agent_plan.proposed', actorType, { status: 'PROPOSED', skill: plan.skill, title: plan.title, hash, steps: steps.length });
    this.events.emit({ planId: plan.id, type: 'plan.status', status: 'PROPOSED' });
    return plan;
  }

  async approve(id: string, hash: string, actorId = 'web') {
    const plan = await this.load(id);
    if (plan.status === 'EXPIRED') throw new GoneException('el plan ha caducado');
    if (plan.status !== 'PROPOSED') throw new ConflictException(`el plan está ${plan.status}, no PROPOSED`);
    if (plan.expiresAt.getTime() <= Date.now()) {
      await this.prisma.agentPlan.updateMany({ where: { id, status: 'PROPOSED' }, data: { status: 'EXPIRED' } });
      await this.record(id, 'agent_plan.expired', 'SYSTEM', { status: 'EXPIRED' });
      this.events.emit({ planId: id, type: 'plan.status', status: 'EXPIRED' });
      throw new GoneException('el plan ha caducado');
    }
    const current = planHash(plan as unknown as PlanHashInput);
    if (hash !== current || hash !== plan.hash) throw new ConflictException('el hash no coincide con el plan guardado: el plan ha cambiado');
    const res = await this.prisma.agentPlan.updateMany({ where: { id, status: 'PROPOSED' }, data: { status: 'APPROVED', approvedAt: new Date() } });
    if (res.count === 0) throw new ConflictException('el plan ya no está PROPOSED');
    await this.record(id, 'agent_plan.approved', 'PERSON', { status: 'APPROVED', hash }, actorId);
    this.events.emit({ planId: id, type: 'plan.status', status: 'APPROVED' });
    return this.load(id);
  }

  async reject(id: string, actorId = 'web') {
    const plan = await this.load(id);
    if (plan.status !== 'PROPOSED') throw new ConflictException(`el plan está ${plan.status}, no PROPOSED`);
    const res = await this.prisma.agentPlan.updateMany({ where: { id, status: 'PROPOSED' }, data: { status: 'REJECTED', rejectedAt: new Date() } });
    if (res.count === 0) throw new ConflictException('el plan ya no está PROPOSED');
    await this.record(id, 'agent_plan.rejected', 'PERSON', { status: 'REJECTED' }, actorId);
    this.events.emit({ planId: id, type: 'plan.status', status: 'REJECTED' });
    return this.load(id);
  }

  // Los procesos viven en el worker: se le avisa por NOTIFY y aborta al instante (RISK-024);
  // si no escuchaba, el orquestador los aborta al ver el paso CANCELLED en su siguiente tick.
  async cancel(id: string, actorId = 'web') {
    const plan = await this.load(id);
    if (!['PROPOSED', 'APPROVED', 'RUNNING'].includes(plan.status)) throw new ConflictException(`el plan está ${plan.status}: no se puede cancelar`);
    // Plan y pasos en una sola transacción: un launch concurrente no ve el plan a medias.
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.agentPlan.updateMany({ where: { id, status: { in: ['PROPOSED', 'APPROVED', 'RUNNING'] } }, data: { status: 'CANCELLED', finishedAt: new Date() } });
      if (res.count === 0) throw new ConflictException('el plan ya no se puede cancelar');
      await tx.agentPlanStep.updateMany({ where: { planId: id, status: { in: ['PENDING', 'QUEUED', 'RUNNING'] } }, data: { status: 'CANCELLED', finishedAt: new Date() } });
    });
    this.processes.abortPlan(id);
    await this.signals?.notify('plan_cancel', id);
    await this.record(id, 'agent_plan.cancelled', 'PERSON', { status: 'CANCELLED', from: plan.status }, actorId);
    this.events.emit({ planId: id, type: 'plan.status', status: 'CANCELLED' });
    return this.load(id);
  }

  private async load(id: string) {
    const plan = await this.prisma.agentPlan.findUnique({ where: { id }, include });
    if (!plan) throw new NotFoundException('plan no encontrado');
    return plan;
  }

  private record(id: string, action: string, actorType: 'PERSON' | 'AGENT' | 'SYSTEM', after: Prisma.InputJsonValue, personId = 'web') {
    return this.audit.record({ actorType, actorId: actorType === 'PERSON' ? personId : 'agent-plans', action, entityType: 'AgentPlan', entityId: id, after });
  }
}

function validateAgainstTemplate(input: CreatePlanInput, tpl: import('./plan-template.js').PlanTemplate): string[] {
  const errors: string[] = [];
  const allowedAgents = new Set(tpl.steps.map((s) => s.subagent));
  const orders = new Set<number>();
  const waveOf = new Map(input.steps.map((s) => [s.order, s.wave]));
  const perWave = new Map<number, number>();
  if (input.steps.length === 0) errors.push('el plan no tiene pasos');
  for (const s of input.steps) {
    if (orders.has(s.order)) errors.push(`paso ${s.order} repetido`);
    orders.add(s.order);
    if (!subagentType(s.subagentType)) errors.push(`subagente desconocido: ${s.subagentType}`);
    else if (!allowedAgents.has(s.subagentType)) errors.push(`el subagente ${s.subagentType} no está en la plantilla`);
    perWave.set(s.wave, (perWave.get(s.wave) ?? 0) + 1);
    for (const d of s.dependsOn) {
      const w = waveOf.get(d);
      if (w === undefined || w >= s.wave) errors.push(`el paso ${s.order} depende de ${d}, que no está en una ola anterior`);
    }
  }
  for (const [wave, n] of perWave) if (n > MAX_STEPS_PER_WAVE) errors.push(`la ola ${wave} tiene ${n} pasos (máx. ${MAX_STEPS_PER_WAVE})`);
  for (const [tool, max] of Object.entries(input.limits)) {
    const cap = tpl.limits[tool];
    if (cap === undefined) errors.push(`limits: la tool ${tool} no está en la plantilla`);
    else if (!Number.isInteger(max) || max < 1 || max > cap) errors.push(`limits: ${tool} ${max} supera el tope de la plantilla (${cap})`);
  }
  for (const k of ['maxClaudeCalls', 'maxTurnsPerStep', 'maxMinutes'] as const) {
    const v = input.budget[k];
    if (!Number.isInteger(v) || v < 1 || v > tpl.budget[k]) errors.push(`budget: ${k} ${v} supera el de la plantilla (${tpl.budget[k]})`);
  }
  return errors;
}
