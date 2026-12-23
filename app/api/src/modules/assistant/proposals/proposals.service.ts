import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { createHash } from 'node:crypto';
import { AuditService } from '../../../core/audit/audit.service.js';
import type { ClientName } from '../../../core/auth/client-key.guard.js';
import { requirePerson, type Viewer } from '../../../core/context/identity.js';
import type { ActionProposal, Prisma } from '../../../generated/prisma/client.js';
import { TenantDb } from '../../../core/prisma/tenant-db.js';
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

// Lo que se enseña fuera: nada de hash ni parámetros internos.
export function proposalView(p: ActionProposal) {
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

/** Una propuesta es de la persona a la que se le hace: nadie más la ve ni la decide. */
@Injectable()
export class ProposalsService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    // AC14: parada de emergencia al confirmar acciones con efectos.
    private readonly settings: SystemSettingsService,
    // REQ-060: opcional para no acoplar el flujo de propuestas al aviso.
    @Optional() private readonly notifications?: NotificationsService,
    // Cancelar un plan (cancel_plan): AgentRunsModule importa AssistantModule, así que el
    // servicio de planes se resuelve en tiempo de ejecución para no crear un ciclo de módulos.
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private async cancelPlan(viewer: Viewer, id: string) {
    if (!this.moduleRef) throw new Error('cancelar planes no está disponible en este proceso');
    const { AgentPlansService } = await import('../../agent-runs/plans/agent-plans.service.js');
    return this.moduleRef.get(AgentPlansService, { strict: false }).cancel(viewer, id);
  }

  private ctx(viewer: Viewer): ProposalContext {
    return { db: this.db, who: viewer, plans: { cancel: (id: string) => this.cancelPlan(viewer, id) } };
  }

  // El agente propone; nunca ejecuta. Solo la clave del plugin crea propuestas.
  async create(viewer: Viewer, input: CreateProposalInput, client: ClientName) {
    if (client !== 'plugin') throw new ForbiddenException('solo el asistente crea propuestas');
    const action = proposalAction(input.tool);
    if (!action) throw new BadRequestException(`acción desconocida: ${input.tool}`);
    const parsed = action.schema.safeParse(input.params);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));

    const sessionId = await this.ownSession(viewer, input.sessionId);
    const { summary, risk, prepared } = await action.prepare(parsed.data, { ...this.ctx(viewer), sessionId });
    const row = await this.db.run(viewer.tenantId, async (tx) => {
      const created = await tx.actionProposal.create({
        data: {
          userId: viewer.userId,
          sessionId: sessionId ?? null,
          tool: input.tool,
          params: parsed.data as Prisma.InputJsonValue,
          summary,
          risk,
          ...(prepared ? { result: prepared as Prisma.InputJsonValue } : {}),
          hash: proposalHash(input.tool, parsed.data),
          expiresAt: new Date(Date.now() + PROPOSAL_TTL_MS),
        },
      });
      // Sin el resumen: la auditoría la ve más gente que la propuesta.
      await this.audit.record({ ...entity(viewer, created.id), actorType: 'AGENT', actorId: client, action: 'assistant.proposal.created', after: { tool: created.tool, risk: created.risk } }, tx);
      return created;
    });
    await this.notifications?.notify(ids(viewer), {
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

  /** La conversación indicada, solo si es de esta persona. */
  private async ownSession(viewer: Viewer, sessionId?: string): Promise<string | undefined> {
    if (!sessionId) return undefined;
    const row = await this.db.run(viewer.tenantId, (tx) =>
      tx.assistantSession.findFirst({ where: { id: sessionId, userId: requirePerson(viewer) }, select: { id: true } }),
    );
    return row?.id;
  }

  private async load(viewer: Viewer, id: string) {
    const row = await this.db.run(viewer.tenantId, (tx) => tx.actionProposal.findFirst({ where: { id, userId: requirePerson(viewer) } }));
    if (!row) throw new NotFoundException('propuesta no encontrada');
    return row;
  }

  async get(viewer: Viewer, id: string) {
    return proposalView(await this.load(viewer, id));
  }

  async list(viewer: Viewer, status?: string) {
    const rows = await this.db.run(viewer.tenantId, (tx) =>
      tx.actionProposal.findMany({
        where: { userId: requirePerson(viewer), ...(status ? { status: status as never } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    );
    return rows.map(proposalView);
  }

  // Estados vigentes de varias propuestas (para repintar tarjetas guardadas).
  async statuses(viewer: Viewer, proposalIds: string[]) {
    if (proposalIds.length === 0) return new Map<string, ReturnType<typeof proposalView>>();
    const rows = await this.db.run(viewer.tenantId, (tx) =>
      tx.actionProposal.findMany({ where: { id: { in: proposalIds }, userId: requirePerson(viewer) } }),
    );
    return new Map(rows.map((r) => [r.id, proposalView(r)]));
  }

  // Solo la persona (clave web). Se revalida todo en el momento de ejecutar.
  async confirm(viewer: Viewer, id: string, client: ClientName) {
    if (client !== 'web') throw new ForbiddenException('solo la persona, desde la web, confirma una acción');
    const row = await this.load(viewer, id);
    // AC14: solo las acciones con efectos de worker/externos se frenan con la parada (fresco, antes de
    // cambiar nada: la propuesta sigue PENDING). Las acciones internas de la persona no se bloquean,
    // igual que sus acciones manuales en la web.
    if (proposalAction(row.tool)?.effects) {
      await this.settings.assertEffectsAllowed(ids(viewer), 'assistant.proposal.confirm', { type: 'PERSON', id: requirePerson(viewer) });
    }
    if (row.status !== 'PENDING') throw new ConflictException(`la propuesta ya está ${row.status}`);
    if (row.expiresAt.getTime() <= Date.now()) {
      await this.db.run(viewer.tenantId, (tx) =>
        tx.actionProposal.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'EXPIRED', decidedAt: new Date() } }),
      );
      throw new ConflictException('la propuesta ha caducado: pídesela otra vez al asistente');
    }
    if (proposalHash(row.tool, row.params) !== row.hash) {
      await this.fail(viewer, id, 'la propuesta cambió después de crearse');
      throw new ConflictException('la propuesta no coincide con la que se aprobó');
    }
    const action = proposalAction(row.tool);
    if (!action) {
      await this.fail(viewer, id, `acción desconocida: ${row.tool}`);
      throw new ConflictException(`acción desconocida: ${row.tool}`);
    }

    // Un solo uso: quien gana la transición PENDING → CONFIRMED ejecuta.
    const claimed = await this.db.run(viewer.tenantId, (tx) =>
      tx.actionProposal.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'CONFIRMED', decidedAt: new Date(), decidedBy: viewer.userId },
      }),
    );
    if (claimed.count !== 1) throw new ConflictException('la propuesta ya se está atendiendo');

    const person = { ...entity(viewer, id), actorType: 'PERSON' as const, actorId: requirePerson(viewer) };
    try {
      const params = action.schema.safeParse(row.params);
      if (!params.success) throw new Error('la propuesta tiene un formato antiguo: pídesela otra vez al asistente');
      // Fuera de transacción: la acción abre las suyas y puede tardar.
      const result = await action.execute(params.data, { ...this.ctx(viewer), fromAgentRun: row.sessionId?.startsWith(AGENT_SESSION_PREFIX) ?? false }, (row.result ?? {}) as Record<string, unknown>);
      return await this.db.run(viewer.tenantId, async (tx) => {
        const done = await tx.actionProposal.update({ where: { id }, data: { result: (result ?? null) as Prisma.InputJsonValue } });
        await this.audit.record({ ...person, action: 'assistant.proposal.confirmed', after: { tool: row.tool } }, tx);
        return proposalView(done);
      });
    } catch (err) {
      // El dato pudo cambiar o desaparecer entre la propuesta y la confirmación.
      const message = err instanceof Error ? err.message : 'la acción falló';
      const failed = await this.fail(viewer, id, message);
      await this.audit.record({ ...person, action: 'assistant.proposal.failed', after: { tool: row.tool, error: message } });
      return proposalView(failed);
    }
  }

  async reject(viewer: Viewer, id: string, client: ClientName) {
    if (client !== 'web') throw new ForbiddenException('solo la persona, desde la web, rechaza una acción');
    const row = await this.load(viewer, id);
    if (row.status !== 'PENDING') throw new ConflictException(`la propuesta ya está ${row.status}`);
    return this.db.run(viewer.tenantId, async (tx) => {
      const updated = await tx.actionProposal.update({ where: { id }, data: { status: 'REJECTED', decidedAt: new Date(), decidedBy: viewer.userId } });
      await this.audit.record({ ...entity(viewer, id), actorType: 'PERSON', actorId: requirePerson(viewer), action: 'assistant.proposal.rejected', after: { tool: row.tool } }, tx);
      return proposalView(updated);
    });
  }

  private fail(viewer: Viewer, id: string, error: string) {
    return this.db.run(viewer.tenantId, (tx) =>
      tx.actionProposal.update({ where: { id }, data: { status: 'FAILED', error: error.slice(0, 500), decidedAt: new Date() } }),
    );
  }
}

const ids = (v: Viewer) => ({ tenantId: v.tenantId, userId: v.userId });
const entity = (v: Viewer, entityId: string) => ({ ...ids(v), entityType: 'ActionProposal', entityId });
