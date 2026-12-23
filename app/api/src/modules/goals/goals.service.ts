import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { visibleGoals, type Viewer, type Who } from '../../core/context/identity.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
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
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  async list(viewer: Viewer) {
    return this.db.run(viewer.tenantId, (tx) =>
      tx.agentGoal.findMany({ where: visibleGoals(viewer), orderBy: { createdAt: 'desc' } }),
    );
  }

  async get(viewer: Viewer, id: string) {
    const goal = await this.db.run(viewer.tenantId, (tx) => tx.agentGoal.findFirst({ where: { id, ...visibleGoals(viewer) } }));
    if (!goal) throw new NotFoundException('objetivo no encontrado');
    return goal;
  }

  /** El objetivo es de quien lo crea: sus ejecuciones actúan en su nombre. */
  async create(viewer: Viewer, input: CreateGoalInput, client: ClientName) {
    await this.assertWeb(viewer, client, 'agent_goal.create_denied', 'new');
    return this.db.run(viewer.tenantId, async (tx) => {
      const goal = await tx.agentGoal.create({ data: { ...input, userId: viewer.userId } });
      await this.audit.record({
        tenantId: viewer.tenantId,
        userId: viewer.userId,
        actorType: 'PERSON',
        actorId: viewer.userId ?? client,
        action: 'agent_goal.created',
        entityType: 'AgentGoal',
        entityId: goal.id,
        after: { kind: goal.kind, title: goal.title, targetCount: goal.targetCount },
      }, tx);
      return goal;
    });
  }

  async transition(viewer: Viewer, id: string, transition: GoalTransition, client: ClientName) {
    await this.assertWeb(viewer, client, `agent_goal.${transition}_denied`, id);
    const goal = await this.get(viewer, id);
    const rule = TRANSITIONS[transition];
    if (!rule.from.includes(goal.status)) {
      throw new BadRequestException(`no se puede aplicar «${transition}» a un objetivo ${goal.status}`);
    }
    await this.db.run(viewer.tenantId, async (tx) => {
      // Optimista: si otro cambio llegó antes, no se pisa.
      const { count } = await tx.agentGoal.updateMany({
        where: { id, status: goal.status },
        data: { status: rule.to, stoppedAt: rule.to === 'STOPPED' ? new Date() : undefined },
      });
      if (count === 0) throw new BadRequestException('el objetivo cambió mientras tanto: vuelve a intentarlo');
      await this.audit.record({
        tenantId: viewer.tenantId,
        userId: viewer.userId,
        actorType: 'PERSON',
        actorId: viewer.userId ?? client,
        action: `agent_goal.${transition}`,
        entityType: 'AgentGoal',
        entityId: id,
        before: { status: goal.status },
        after: { status: rule.to },
      }, tx);
    });
    return this.get(viewer, id);
  }

  private async assertWeb(who: Who, client: ClientName, action: string, entityId: string) {
    if (client === 'web') return;
    await this.audit.record({ tenantId: who.tenantId, userId: who.userId, actorType: 'AGENT', actorId: client, action, entityType: 'AgentGoal', entityId });
    throw new ForbiddenException('solo la persona, desde la web, gestiona los objetivos');
  }
}
