import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { AgentGoalStatus } from '../../generated/prisma/client.js';
import type { CreateGoalInput, GoalTransition } from './goals.schemas.js';

// REQ-054. Qué estado alcanza cada transición y desde cuáles se permite.
const TRANSITIONS: Record<GoalTransition, { from: AgentGoalStatus[]; to: AgentGoalStatus }> = {
  pause: { from: ['ACTIVE'], to: 'PAUSED' },
  resume: { from: ['PAUSED'], to: 'ACTIVE' },
  stop: { from: ['ACTIVE', 'PAUSED'], to: 'STOPPED' },
};

@Injectable()
export class GoalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list() {
    return this.prisma.agentGoal.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async get(id: string) {
    const goal = await this.prisma.agentGoal.findUnique({ where: { id } });
    if (!goal) throw new NotFoundException('goal not found');
    return goal;
  }

  async create(input: CreateGoalInput, client: ClientName) {
    await this.assertWeb(client, 'agent_goal.create_denied', 'new');
    const goal = await this.prisma.agentGoal.create({ data: input });
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'agent_goal.created',
      entityType: 'AgentGoal',
      entityId: goal.id,
      after: { kind: goal.kind, title: goal.title, targetCount: goal.targetCount },
    });
    return goal;
  }

  async transition(id: string, transition: GoalTransition, client: ClientName) {
    await this.assertWeb(client, `agent_goal.${transition}_denied`, id);
    const goal = await this.get(id);
    const rule = TRANSITIONS[transition];
    if (!rule.from.includes(goal.status)) {
      throw new BadRequestException(`cannot ${transition} a ${goal.status} goal`);
    }
    // Optimista: si otro cambio llegó antes, no se pisa.
    const { count } = await this.prisma.agentGoal.updateMany({
      where: { id, status: goal.status },
      data: { status: rule.to, stoppedAt: rule.to === 'STOPPED' ? new Date() : undefined },
    });
    if (count === 0) throw new BadRequestException('goal changed meanwhile, retry');
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: `agent_goal.${transition}`,
      entityType: 'AgentGoal',
      entityId: id,
      before: { status: goal.status },
      after: { status: rule.to },
    });
    return this.get(id);
  }

  private async assertWeb(client: ClientName, action: string, entityId: string) {
    if (client === 'web') return;
    await this.audit.record({ actorType: 'AGENT', actorId: client, action, entityType: 'AgentGoal', entityId });
    throw new ForbiddenException('only the person manages agent goals');
  }
}
