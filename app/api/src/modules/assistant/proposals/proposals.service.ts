import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { createHash } from 'node:crypto';
import { AuditService } from '../../../core/audit/audit.service.js';
import type { ClientName } from '../../../core/auth/client-key.guard.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { SystemSettingsService } from '../../../core/system-settings/system-settings.service.js';
import { proposalAction, type ProposalContext } from './proposal-actions.js';
import { AGENT_SESSION_PREFIX } from './agent-session.js';
import type { CreateProposalInput } from './proposals.schemas.js';

// Una propuesta pendiente caduca a las 24 h: pasado ese tiempo lo que ve la
// persona podría no corresponder ya con los datos.
export const PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;

// JSON con claves ordenadas: el mismo contenido da siempre el mismo hash.
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export const proposalHash = (tool: string, params: unknown) => createHash('sha256').update(stable({ tool, params })).digest('hex');

type ProposalRow = Awaited<ReturnType<PrismaService['actionProposal']['findUniqueOrThrow']>>;

// Lo que se enseña fuera: nada de hash ni parámetros internos.
export function proposalView(p: ProposalRow) {
  return {
    id: p.id,
    tool: p.tool,
    summary: p.summary,
    risk: p.risk,
    status: p.status,
    error: p.error,
    sessionId: p.sessionId,
    createdAt: p.createdAt,
    expiresAt: p.expiresAt,
    decidedAt: p.decidedAt,
  };
}

@Injectable()
export class ProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    // AC14: parada de emergencia al confirmar acciones con efectos.
    private readonly settings: SystemSettingsService,
    // REQ-060: opcional para no acoplar el flujo de propuestas al aviso.
    @Optional() private readonly notifications?: NotificationsService,
    // Cancelar un plan (cancel_plan): AgentRunsModule importa AssistantModule, así que el
    // servicio de planes se resuelve en tiempo de ejecución para no crear un ciclo de módulos.
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private async cancelPlan(id: string) {
    if (!this.moduleRef) throw new Error('cancelar planes no está disponible en este proceso');
    const { AgentPlansService } = await import('../../agent-runs/plans/agent-plans.service.js');
    return this.moduleRef.get(AgentPlansService, { strict: false }).cancel(id, 'web');
  }

  private get ctx(): ProposalContext {
    return { prisma: this.prisma, plans: { cancel: (id: string) => this.cancelPlan(id) } };
  }

  // El agente propone; nunca ejecuta. Solo la clave del plugin crea propuestas.
  async create(input: CreateProposalInput, client: ClientName) {
    if (client !== 'plugin') throw new ForbiddenException('only the agent creates proposals');
    const action = proposalAction(input.tool);
    if (!action) throw new BadRequestException(`unknown action ${input.tool}`);
    const parsed = action.schema.safeParse(input.params);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));

    const { summary, risk, prepared } = await action.prepare(parsed.data, { ...this.ctx, sessionId: input.sessionId });
    const row = await this.prisma.actionProposal.create({
      data: {
        sessionId: input.sessionId ?? null,
        tool: input.tool,
        params: parsed.data as Prisma.InputJsonValue,
        summary,
        risk,
        ...(prepared ? { result: prepared as Prisma.InputJsonValue } : {}),
        hash: proposalHash(input.tool, parsed.data),
        expiresAt: new Date(Date.now() + PROPOSAL_TTL_MS),
      },
    });
    await this.audit.record({
      actorType: 'AGENT',
      actorId: client,
      action: 'assistant.proposal.created',
      entityType: 'ActionProposal',
      entityId: row.id,
      after: { tool: row.tool, summary: row.summary, risk: row.risk },
    });
    await this.notifications?.notify({
      kind: 'PROPOSAL_PENDING',
      severity: row.risk === 'destructive' ? 'WARNING' : 'INFO',
      title: 'El agente espera tu confirmación',
      body: row.summary,
      link: '/assistant',
      entityType: 'ActionProposal',
      entityId: row.id,
      dedupeKey: `proposal:${row.id}`,
    });
    return proposalView(row);
  }

  async get(id: string) {
    const row = await this.prisma.actionProposal.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('proposal not found');
    return proposalView(row);
  }

  async list(status?: string) {
    const rows = await this.prisma.actionProposal.findMany({
      where: status ? { status: status as never } : {},
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map(proposalView);
  }

  // Estados vigentes de varias propuestas (para repintar tarjetas guardadas).
  async statuses(ids: string[]) {
    if (ids.length === 0) return new Map<string, ReturnType<typeof proposalView>>();
    const rows = await this.prisma.actionProposal.findMany({ where: { id: { in: ids } } });
    return new Map(rows.map((r) => [r.id, proposalView(r)]));
  }

  // Solo la persona (clave web). Se revalida todo en el momento de ejecutar.
  async confirm(id: string, client: ClientName) {
    if (client !== 'web') throw new ForbiddenException('only the person confirms an action');
    const row = await this.prisma.actionProposal.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('proposal not found');
    // AC14: solo las acciones con efectos de worker/externos se frenan con la parada (fresco, antes de
    // cambiar nada: la propuesta sigue PENDING). Las acciones internas de la persona no se bloquean,
    // igual que sus acciones manuales en la web.
    if (proposalAction(row.tool)?.effects) await this.settings.assertEffectsAllowed('assistant.proposal.confirm', { type: 'PERSON', id: client });
    if (row.status !== 'PENDING') throw new ConflictException(`proposal is already ${row.status}`);
    if (row.expiresAt.getTime() <= Date.now()) {
      await this.prisma.actionProposal.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'EXPIRED', decidedAt: new Date() } });
      throw new ConflictException('proposal has expired: ask the assistant again');
    }
    if (proposalHash(row.tool, row.params) !== row.hash) {
      await this.fail(row.id, 'the proposal was altered after it was created');
      throw new ConflictException('the proposal does not match what was approved');
    }
    const action = proposalAction(row.tool);
    if (!action) {
      await this.fail(row.id, `unknown action ${row.tool}`);
      throw new ConflictException(`unknown action ${row.tool}`);
    }

    // Un solo uso: quien gana la transición PENDING → CONFIRMED ejecuta.
    const claimed = await this.prisma.actionProposal.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'CONFIRMED', decidedAt: new Date() },
    });
    if (claimed.count !== 1) throw new ConflictException('proposal is already being handled');

    try {
      const params = action.schema.safeParse(row.params);
      if (!params.success) throw new Error('this proposal has an older format: ask the assistant again');
      const result = await action.execute(params.data, { ...this.ctx, fromAgentRun: row.sessionId?.startsWith(AGENT_SESSION_PREFIX) ?? false }, (row.result ?? {}) as Record<string, unknown>);
      const done = await this.prisma.actionProposal.update({
        where: { id },
        data: { result: (result ?? null) as Prisma.InputJsonValue },
      });
      await this.audit.record({
        actorType: 'PERSON',
        actorId: client,
        action: 'assistant.proposal.confirmed',
        entityType: 'ActionProposal',
        entityId: id,
        after: { tool: row.tool, summary: row.summary },
      });
      return proposalView(done);
    } catch (err) {
      // El dato pudo cambiar o desaparecer entre la propuesta y la confirmación.
      const message = err instanceof Error ? err.message : 'the action failed';
      const failed = await this.fail(id, message);
      await this.audit.record({
        actorType: 'PERSON',
        actorId: client,
        action: 'assistant.proposal.failed',
        entityType: 'ActionProposal',
        entityId: id,
        after: { tool: row.tool, error: message },
      });
      return proposalView(failed);
    }
  }

  async reject(id: string, client: ClientName) {
    if (client !== 'web') throw new ForbiddenException('only the person rejects an action');
    const row = await this.prisma.actionProposal.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('proposal not found');
    if (row.status !== 'PENDING') throw new ConflictException(`proposal is already ${row.status}`);
    const updated = await this.prisma.actionProposal.update({ where: { id }, data: { status: 'REJECTED', decidedAt: new Date() } });
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'assistant.proposal.rejected',
      entityType: 'ActionProposal',
      entityId: id,
      after: { tool: row.tool, summary: row.summary },
    });
    return proposalView(updated);
  }

  private fail(id: string, error: string) {
    return this.prisma.actionProposal.update({ where: { id }, data: { status: 'FAILED', error: error.slice(0, 500), decidedAt: new Date() } });
  }
}
