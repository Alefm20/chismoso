import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional, type Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { createHash } from 'node:crypto';
import { AuditService } from '../../../core/audit/audit.service.js';
import type { ClientName } from '../../../core/auth/client-key.guard.js';
import { AccessService } from '../../../core/auth/access.service.js';
import { requirePerson, visibleProposals, type Viewer } from '../../../core/context/identity.js';
import { requestScope } from '../../../core/context/request-context.js';
import { conflict, forbidden } from '../../../core/errors/app-error.js';
import type { ActionProposal, Prisma } from '../../../generated/prisma/client.js';
import type { TenantTx } from '../../../core/prisma/prisma.service.js';
import { TenantDb } from '../../../core/prisma/tenant-db.js';
import { SystemSettingsService } from '../../../core/system-settings/system-settings.service.js';
import { proposalAction, type ProposalContext, summaryFor } from './proposal-actions.js';
import { proposalApi } from './proposal-api.js';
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

export type ProposalView = ReturnType<typeof proposalView> & {
  requestedBy: { id: string; name: string | null } | null;
  decidedBy: { id: string; name: string | null } | null;
  mine: boolean;
  canConfirm: boolean;
  canReject: boolean;
};

const APPROVE = 'ia.aprobar';

/**
 * Una propuesta la ven quien la pidió y, mientras está pendiente, quien puede aprobar
 * (ia.aprobar) en su empresa. La confirma quien tiene ia.aprobar y el permiso de la acción;
 * la rechaza también quien la pidió. La conversación sigue siendo solo de quien la pidió.
 */
@Injectable()
export class ProposalsService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    // AC14: parada de emergencia al confirmar acciones con efectos.
    private readonly settings: SystemSettingsService,
    private readonly access: AccessService,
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
    const { db, audit } = this;
    const service = <T>(type: Type<T>): T => {
      if (!this.moduleRef) throw new Error(`${type.name} no está disponible en este proceso`);
      return this.moduleRef.get(type, { strict: false });
    };
    return { db, who: viewer, api: proposalApi({ db, audit, service }, viewer), plans: { cancel: (id: string) => this.cancelPlan(viewer, id) } };
  }

  // El agente propone; nunca ejecuta. Solo la clave del plugin crea propuestas.
  // `input.sessionId` llega ya comprobada (conversationFor).
  async create(viewer: Viewer, input: Omit<CreateProposalInput, 'sessionId'> & { sessionId?: string }, client: ClientName) {
    if (client !== 'plugin') throw new ForbiddenException('solo el asistente crea propuestas');
    const action = proposalAction(input.tool);
    if (!action) throw new BadRequestException(`acción desconocida: ${input.tool}`);
    if (!viewer.permissions.has(action.proposeWith ?? action.permission)) throw forbidden();
    const parsed = action.schema.safeParse(input.params);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));

    const { sessionId } = input;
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
    const approvers = await this.access.peopleWith(viewer.tenantId, [...new Set([APPROVE, action.permission])]);
    const own = approvers.includes(requirePerson(viewer));
    if (own) await this.notifications?.notify(ids(viewer), { ...PENDING_NOTICE, severity: severityOf(row), title: 'El agente espera tu confirmación', body: row.summary, link: '/assistant', entityId: row.id, dedupeKey: `proposal:${row.id}` });
    else await this.notifyApprovers(row, approvers);
    // Para que el asistente sepa decir quién la tiene que confirmar.
    return { ...proposalView(row), waitsFor: own ? ('requester' as const) : ('approver' as const) };
  }

  // Sin el resumen: el aviso solo dice que hay algo que decidir y de quién.
  private async notifyApprovers(row: ActionProposal, approvers: string[]) {
    if (!this.notifications || !approvers.length) return;
    const names = await this.db.run(row.tenantId, (tx) => memberNames(tx));
    const who = row.userId ? names.get(row.userId) : null;
    for (const userId of approvers) {
      await this.notifications.notify({ tenantId: row.tenantId, userId }, {
        ...PENDING_NOTICE,
        severity: severityOf(row),
        title: 'Una propuesta del asistente espera tu aprobación',
        body: `${who ? `La pidió ${who}` : 'La pidió otra persona'}. Caduca a las 24 horas.`,
        link: '/agent',
        entityId: row.id,
        dedupeKey: `proposal:${row.id}:${userId}`,
      });
    }
  }

  /** A quien la pidió, si la decidió otra persona. */
  private async notifyResult(viewer: Viewer, row: ActionProposal, result: 'confirmó' | 'rechazó' | 'confirmó, pero falló') {
    if (!row.userId || row.userId === viewer.userId) return;
    await this.notifications?.notify({ tenantId: row.tenantId, userId: row.userId }, {
      ...PENDING_NOTICE,
      severity: result === 'confirmó, pero falló' ? 'WARNING' : 'INFO',
      title: RESULT_TITLE[result],
      body: 'Ábrela en tu conversación con el asistente para ver los detalles.',
      link: '/assistant',
      entityId: row.id,
      dedupeKey: `proposal:${row.id}:resultado`,
    });
  }

  /**
   * La que se va a decidir. Quien puede aprobar llega también a la que otra persona acaba
   * de decidir: recibe un 409, no un 404.
   */
  private async load(viewer: Viewer, id: string) {
    const scope = viewer.permissions.has(APPROVE) ? {} : { userId: requirePerson(viewer) };
    const row = await this.db.run(viewer.tenantId, (tx) => tx.actionProposal.findFirst({ where: { id, ...scope } }));
    if (!row) throw new NotFoundException('propuesta no encontrada');
    return row;
  }

  /** Lo que ve `viewer`: de las que no son suyas, ni siquiera de qué conversación salieron. */
  private views(tx: TenantTx, viewer: Viewer, rows: ActionProposal[]): Promise<ProposalView[]> {
    return memberNames(tx).then((names) =>
      rows.map((row) => {
        const mine = row.userId === viewer.userId;
        const open = row.status === 'PENDING' && row.expiresAt.getTime() > Date.now();
        const approves = viewer.permissions.has(APPROVE);
        const named = (id: string | null) => (id ? { id, name: names.get(id) ?? null } : null);
        const permission = proposalAction(row.tool)?.permission;
        return {
          ...proposalView(row),
          summary: summaryFor(viewer, row),
          sessionId: mine ? row.sessionId : null,
          requestedBy: named(row.userId),
          decidedBy: named(row.decidedBy),
          mine,
          canConfirm: open && approves && permission !== undefined && viewer.permissions.has(permission),
          canReject: open && (mine || approves),
        };
      }),
    );
  }

  private async view(viewer: Viewer, row: ActionProposal): Promise<ProposalView> {
    return (await this.db.run(viewer.tenantId, (tx) => this.views(tx, viewer, [row])))[0];
  }

  async get(viewer: Viewer, id: string) {
    requirePerson(viewer);
    const row = await this.db.run(viewer.tenantId, (tx) => tx.actionProposal.findFirst({ where: { id, ...visibleProposals(viewer) } }));
    if (!row) throw new NotFoundException('propuesta no encontrada');
    return this.view(viewer, row);
  }

  /** Una caducada sigue PENDING en la base hasta que alguien intenta confirmarla: no cuenta como pendiente. */
  async list(viewer: Viewer, status?: string) {
    requirePerson(viewer);
    return this.db.run(viewer.tenantId, async (tx) => {
      const rows = await tx.actionProposal.findMany({
        where: { AND: [visibleProposals(viewer), ...(status ? [{ status: status as never }] : []), ...(status === 'PENDING' ? [{ expiresAt: { gt: new Date() } }] : [])] },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      return this.views(tx, viewer, rows);
    });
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
    const needed = proposalAction(row.tool)?.permission;
    if (needed && !viewer.permissions.has(needed)) throw forbidden();
    if (row.expiresAt.getTime() <= Date.now()) {
      await this.db.run(viewer.tenantId, (tx) =>
        tx.actionProposal.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'EXPIRED', decidedAt: new Date() } }),
      );
      throw new ConflictException('la propuesta ha caducado: pídesela otra vez al asistente');
    }
    if (proposalHash(row.tool, row.params) !== row.hash) {
      await this.fail(viewer, id, 'la propuesta cambió después de crearse', 'PENDING');
      throw new ConflictException('la propuesta no coincide con la que se aprobó');
    }
    const action = proposalAction(row.tool);
    if (!action) {
      await this.fail(viewer, id, `acción desconocida: ${row.tool}`, 'PENDING');
      throw new ConflictException(`acción desconocida: ${row.tool}`);
    }

    // Se pidió en nombre de alguien: si ya no está, nadie lo confirma por esa persona.
    const requester = row.userId === viewer.userId || (row.userId && (await this.access.load({ tenantId: viewer.tenantId, userId: row.userId }, 'web')));
    if (!requester) throw conflict('REQUESTER_INACTIVE', 'Quien pidió esta propuesta ya no tiene acceso: solo se puede rechazar');

    // Un solo uso: quien gana la transición PENDING → CONFIRMED ejecuta.
    const claimed = await this.db.run(viewer.tenantId, (tx) =>
      tx.actionProposal.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'CONFIRMED', decidedAt: new Date(), decidedBy: viewer.userId },
      }),
    );
    if (claimed.count !== 1) throw new ConflictException('la propuesta ya se está atendiendo');

    const person = decision(viewer, row);
    try {
      const params = action.schema.safeParse(row.params);
      if (!params.success) throw new Error('la propuesta tiene un formato antiguo: pídesela otra vez al asistente');
      // Fuera de transacción: la acción abre las suyas y puede tardar.
      const execute = () => action.execute(params.data, { ...this.ctx(viewer), fromAgentRun: row.sessionId?.startsWith(AGENT_SESSION_PREFIX) ?? false }, (row.result ?? {}) as Record<string, unknown>);
      // Lo que cambie queda en la auditoría enlazado a esta propuesta.
      const ctx = requestScope.getStore();
      const result = await (ctx ? requestScope.run({ ...ctx, proposal: { id, sessionId: row.sessionId } }, execute) : execute());
      const done = await this.db.run(viewer.tenantId, async (tx) => {
        const updated = await tx.actionProposal.update({ where: { id }, data: { result: (result ?? null) as Prisma.InputJsonValue } });
        await this.audit.record({ ...person, action: 'assistant.proposal.confirmed' }, tx);
        return updated;
      });
      await this.notifyResult(viewer, row, 'confirmó');
      return await this.view(viewer, done);
    } catch (err) {
      // El dato pudo cambiar o desaparecer entre la propuesta y la confirmación.
      const message = err instanceof Error ? err.message : 'la acción falló';
      const failed = await this.fail(viewer, id, message);
      await this.audit.record({ ...person, action: 'assistant.proposal.failed' });
      await this.notifyResult(viewer, row, 'confirmó, pero falló');
      return this.view(viewer, failed);
    }
  }

  async reject(viewer: Viewer, id: string, client: ClientName) {
    if (client !== 'web') throw new ForbiddenException('solo la persona, desde la web, rechaza una acción');
    const row = await this.load(viewer, id);
    if (row.status !== 'PENDING') throw new ConflictException(`la propuesta ya está ${row.status}`);
    // Se comprueba al escribir: si alguien la decidió mientras tanto, vale lo suyo.
    const rejected = await this.db.run(viewer.tenantId, async (tx) => {
      const { count } = await tx.actionProposal.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'REJECTED', decidedAt: new Date(), decidedBy: viewer.userId },
      });
      if (count !== 1) throw new ConflictException('otra persona ya decidió esta propuesta');
      await this.audit.record({ ...decision(viewer, row), action: 'assistant.proposal.rejected' }, tx);
      return tx.actionProposal.findUniqueOrThrow({ where: { id } });
    });
    await this.notifyResult(viewer, row, 'rechazó');
    return this.view(viewer, rejected);
  }

  /** `from`: el estado en el que tiene que seguir para darla por fallida. */
  private async fail(viewer: Viewer, id: string, error: string, from: 'PENDING' | 'CONFIRMED' = 'CONFIRMED') {
    return this.db.run(viewer.tenantId, async (tx) => {
      await tx.actionProposal.updateMany({ where: { id, status: from }, data: { status: 'FAILED', error: error.slice(0, 500), decidedAt: new Date() } });
      return tx.actionProposal.findUniqueOrThrow({ where: { id } });
    });
  }
}

const ids = (v: Viewer) => ({ tenantId: v.tenantId, userId: v.userId });
const entity = (v: Viewer, entityId: string) => ({ ...ids(v), entityType: 'ActionProposal', entityId });
/** Quién la decide, quién la pidió y que la propuso el asistente, sin su resumen. */
const decision = (v: Viewer, row: ActionProposal) => ({
  ...entity(v, row.id),
  actorType: 'PERSON' as const,
  actorId: requirePerson(v),
  sessionId: row.sessionId,
  proposalId: row.id,
  after: { tool: row.tool, requestedBy: row.userId, decidedBy: v.userId, proposedBy: 'ASISTENTE' },
});

const PENDING_NOTICE = { kind: 'PROPOSAL_PENDING' as const, entityType: 'ActionProposal' };
const severityOf = (row: ActionProposal) => (row.risk === 'destructive' ? ('WARNING' as const) : ('INFO' as const));
const RESULT_TITLE = {
  confirmó: 'Se aprobó y se hizo lo que pediste al asistente',
  rechazó: 'Se rechazó lo que pediste al asistente',
  'confirmó, pero falló': 'Se aprobó lo que pediste al asistente, pero falló al hacerlo',
};

async function memberNames(tx: TenantTx): Promise<Map<string, string | null>> {
  const rows = await tx.$queryRaw<{ id: string; name: string | null }[]>`SELECT id, name FROM public.app_tenant_member_users()`;
  return new Map(rows.map((r) => [r.id, r.name]));
}
