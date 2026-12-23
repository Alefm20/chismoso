import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { visibleGoals, type Viewer, type Who } from '../../core/context/identity.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import { AccessService } from '../../core/auth/access.service.js';
import { conflict, unprocessable } from '../../core/errors/app-error.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import type { AgentGoalStatus, Prisma } from '../../generated/prisma/client.js';
import type { CreateGoalInput, GoalTransition } from './goals.schemas.js';
import { AGENT_TYPES, dayWindow, DEFAULT_AGENT_BUDGET, isScheduled, nextRun, scheduleOf, whyNot } from './scheduled-agents.js';

// REQ-054. Qué estado alcanza cada transición y desde cuáles se permite.
const TRANSITIONS: Record<GoalTransition, { from: AgentGoalStatus[]; to: AgentGoalStatus }> = {
  pause: { from: ['ACTIVE'], to: 'PAUSED' },
  resume: { from: ['PAUSED'], to: 'ACTIVE' },
  stop: { from: ['ACTIVE', 'PAUSED'], to: 'STOPPED' },
};

const LAST_RUN = { id: true, window: true, status: true, summary: true, error: true, startedAt: true, finishedAt: true } as const;
const withLastRun = { runs: { orderBy: { createdAt: 'desc' }, take: 1, select: LAST_RUN } } satisfies Prisma.AgentGoalInclude;
type GoalRow = Prisma.AgentGoalGetPayload<{ include: typeof withLastRun }>;

/** Con quién lo creó, su última ejecución y cuándo toca la siguiente (null: sin horario o parado). */
function goalView({ runs: [lastRun], ...goal }: GoalRow, names: Map<string, string | null>, now: Date) {
  const schedule = scheduleOf(goal);
  return {
    ...goal,
    createdBy: goal.userId ? { id: goal.userId, name: names.get(goal.userId) ?? null } : null,
    lastRun: lastRun ?? null,
    nextRunAt: schedule && goal.status === 'ACTIVE' ? nextRun(schedule, now, lastRun?.window === dayWindow(now)) : null,
  };
}

@Injectable()
export class GoalsService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly access: AccessService,
  ) {}

  async list(viewer: Viewer) {
    return this.db.run(viewer.tenantId, async (tx) =>
      this.views(tx, await tx.agentGoal.findMany({ where: visibleGoals(viewer), orderBy: { createdAt: 'desc' }, include: withLastRun })),
    );
  }

  async get(viewer: Viewer, id: string) {
    return this.db.run(viewer.tenantId, async (tx) => {
      const goal = await tx.agentGoal.findFirst({ where: { id, ...visibleGoals(viewer) }, include: withLastRun });
      if (!goal) throw new NotFoundException('objetivo no encontrado');
      return (await this.views(tx, [goal]))[0];
    });
  }

  private async views(tx: TenantTx, goals: GoalRow[]) {
    const people = await tx.$queryRaw<{ id: string; name: string | null }[]>`SELECT id, name FROM public.app_tenant_member_users()`;
    const names = new Map(people.map((p) => [p.id, p.name]));
    const now = new Date();
    return goals.map((g) => goalView(g, names, now));
  }

  /** El objetivo es de quien lo crea: sus ejecuciones actúan en su nombre y con sus permisos. */
  async create(viewer: Viewer, input: CreateGoalInput, client: ClientName) {
    await this.assertWeb(viewer, client, 'agent_goal.create_denied', 'new');
    const { kind, title, description, targetCount } = input;
    const why = isScheduled(kind) && whyNot(kind, viewer.permissions);
    if (why) throw unprocessable('AGENT_PERMISSION', `No se puede crear: ${why}`);
    const agent = isScheduled(kind)
      ? { schedule: input.schedule ?? AGENT_TYPES[kind].schedule, budget: { ...DEFAULT_AGENT_BUDGET, ...input.budget }, ...(input.params ? { params: input.params } : {}) }
      : {};
    const { id } = await this.db.run(viewer.tenantId, async (tx) => {
      const goal = await tx.agentGoal.create({ data: { kind, title, description, targetCount, ...agent, userId: viewer.userId } });
      await this.audit.record({
        tenantId: viewer.tenantId,
        userId: viewer.userId,
        actorType: 'PERSON',
        actorId: viewer.userId ?? client,
        action: 'agent_goal.created',
        entityType: 'AgentGoal',
        entityId: goal.id,
        after: { kind: goal.kind, targetCount: goal.targetCount, ...agent },
      }, tx);
      return goal;
    });
    return this.get(viewer, id);
  }

  async transition(viewer: Viewer, id: string, transition: GoalTransition, client: ClientName) {
    await this.assertWeb(viewer, client, `agent_goal.${transition}_denied`, id);
    const goal = await this.get(viewer, id);
    const rule = TRANSITIONS[transition];
    if (!rule.from.includes(goal.status)) {
      throw new BadRequestException(`no se puede aplicar «${transition}» a un objetivo ${goal.status}`);
    }
    // Trabaja en nombre de quien lo creó, no de quien lo reanuda.
    if (transition === 'resume') {
      const owner = goal.userId ? await this.access.load({ tenantId: viewer.tenantId, userId: goal.userId }, 'web') : null;
      const why = whyNot(goal.kind, owner?.permissions ?? null);
      if (why) throw conflict('AGENT_PERMISSION', `No se puede reanudar: ${why}. Crea uno nuevo a tu nombre`);
    }
    await this.db.run(viewer.tenantId, async (tx) => {
      // Optimista: si otro cambio llegó antes, no se pisa.
      const { count } = await tx.agentGoal.updateMany({
        where: { id, status: goal.status },
        data: { status: rule.to, pausedReason: null, stoppedAt: rule.to === 'STOPPED' ? new Date() : undefined },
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
