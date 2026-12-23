import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { KnowledgeOrigin, KnowledgeStatus } from '../../generated/prisma/enums.js';
import type { Who } from '../../core/context/identity.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { LAYER_BY_TYPE, NODE_TYPES, PERSON_KEY, RELATIONS, ROOT_TYPES, normalizeKey, type NodeType, type Relation } from './knowledge.catalog.js';
import type { ProposeKnowledgeInput } from './knowledge.schemas.js';
import { publicNodes } from './visibility.js';

const PROPOSAL_RELATION: Record<ProposeKnowledgeInput['items'][number]['type'], Relation> = {
  Preference: 'PREFERS',
  Exclusion: 'EXCLUDES',
  Goal: 'PURSUES',
  Technology: 'USES_TECHNOLOGY',
  Skill: 'HAS_SKILL',
  Language: 'SPEAKS',
  Learning: 'LEARNED_FROM',
};

// Quién escribe en el cerebro. RULE-016: AGENT nunca confirma; SYSTEM refleja
// el estado de la fuente que proyecta (p. ej. un plan terminado).
// El cerebro es de la empresa; `userId` es la persona por la que se escribe.
export type KnowledgeActor = Who & { kind: 'PERSON' | 'AGENT' | 'SYSTEM'; id?: string };

export interface UpsertNodeInput {
  type: NodeType;
  key: string;
  label: string;
  value?: Prisma.InputJsonValue;
  status: KnowledgeStatus;
  origin: KnowledgeOrigin;
  confidence?: number | null;
  refEntityType?: string | null;
  refEntityId?: string | null;
}

export interface UpsertEdgeInput {
  fromId: string;
  toId: string;
  relation: Relation;
  status: KnowledgeStatus;
  origin: KnowledgeOrigin;
  evidenceId?: string | null;
}

export type CurationDecision =
  | { decision: 'CONFIRM' }
  | { decision: 'CORRECT'; label?: string; value?: Prisma.InputJsonValue }
  | { decision: 'REJECT' }
  | { decision: 'OBSOLETE' };

// Decisiones de la persona que una escritura automática no puede pisar.
const PERSON_DECIDED: KnowledgeStatus[] = ['CONFIRMED', 'REJECTED', 'OBSOLETE'];

@Injectable()
export class KnowledgeService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  private assertAllowed(actor: KnowledgeActor, status: KnowledgeStatus) {
    if (actor.kind === 'AGENT' && status !== 'INFERRED' && status !== 'PENDING') {
      throw new ForbiddenException('el agente solo puede proponer conocimiento (INFERRED o PENDING)');
    }
  }

  /**
   * Crea o actualiza un nodo por (type, key) en su empresa. Idempotente. Si la persona ya
   * decidió sobre el nodo (confirmó, rechazó, marcó obsoleto), una escritura
   * del agente no cambia su estado; la del sistema solo si refleja la fuente.
   */
  async upsertNode(input: UpsertNodeInput, actor: KnowledgeActor) {
    if (!NODE_TYPES.includes(input.type)) throw new BadRequestException(`tipo de nodo desconocido: ${input.type}`);
    this.assertAllowed(actor, input.status);
    const { tenantId } = actor;
    return this.db.run(tenantId, async (tx) => {
      const existing = await tx.knowledgeNode.findUnique({
        where: { tenantId_type_key: { tenantId, type: input.type, key: input.key } },
      });
      const base = {
        label: input.label.slice(0, 300),
        value: input.value ?? {},
        confidence: input.confidence ?? null,
        refEntityType: input.refEntityType ?? null,
        refEntityId: input.refEntityId ?? null,
      };

      if (!existing) {
        const node = await tx.knowledgeNode.create({
          data: {
            ...base,
            type: input.type,
            key: input.key,
            layer: LAYER_BY_TYPE[input.type],
            status: input.status,
            origin: input.origin,
            userId: actor.userId,
          },
        });
        if (actor.kind !== 'SYSTEM') {
          await this.audit.record({
            tenantId,
            userId: actor.userId,
            actorType: actor.kind,
            actorId: actor.id,
            action: 'knowledge.node.created',
            entityType: 'KnowledgeNode',
            entityId: node.id,
            // Sin el texto de lo que propone el asistente: la auditoría la ve más gente y se consulta desde el chat.
            after: { type: node.type, status: node.status, origin: node.origin, ...(actor.kind === 'AGENT' ? {} : { label: node.label }) },
          }, tx);
        }
        return node;
      }

      // Obsoleto sin que la persona lo decidiera (su fuente desapareció): se puede
      // volver a proponer, y pasa a ser una propuesta del agente.
      const retired = existing.status === 'OBSOLETE' && existing.curatedAt === null;

      // El agente no reabre ni pisa lo que la persona decidió, ni reescribe un
      // nodo que no propuso él (los datos del sistema conservan su procedencia).
      if (actor.kind === 'AGENT' && !retired && (PERSON_DECIDED.includes(existing.status) || existing.origin !== 'AGENT')) {
        return existing;
      }
      // Ni reescribe lo que propuso el asistente de otra persona y sigue sin decidir.
      if (actor.kind === 'AGENT' && !retired && existing.userId !== actor.userId) return existing;

      // Un nodo curado a mano en el Cerebro es de la persona: la proyección ya
      // no cambia ni su estado ni su etiqueta ni su valor (RULE-016).
      if (actor.kind === 'SYSTEM' && existing.curatedAt !== null) {
        return tx.knowledgeNode.update({
          where: { id: existing.id },
          data: { refEntityType: base.refEntityType ?? existing.refEntityType, refEntityId: base.refEntityId ?? existing.refEntityId },
        });
      }

      const keepStatus = actor.kind === 'AGENT' && existing.status === 'INFERRED' && input.status === 'PENDING';
      const updated = await tx.knowledgeNode.update({
        where: { id: existing.id },
        data: {
          ...(actor.kind === 'AGENT' && !retired ? { label: base.label, value: base.value } : base),
          status: keepStatus ? existing.status : input.status,
          ...(actor.kind === 'AGENT' && !retired ? {} : { origin: input.origin }),
          ...(actor.kind === 'AGENT' && retired ? { userId: actor.userId } : {}),
          validTo: input.status === 'OBSOLETE' ? (existing.validTo ?? new Date()) : null,
        },
      });
      if (actor.kind === 'AGENT' && (updated.label !== existing.label || updated.status !== existing.status)) {
        await this.audit.record({
          tenantId,
          userId: actor.userId,
          actorType: 'AGENT',
          actorId: actor.id,
          action: 'knowledge.node.reproposed',
          entityType: 'KnowledgeNode',
          entityId: existing.id,
          before: { status: existing.status },
          after: { status: updated.status },
        }, tx);
      }
      return updated;
    });
  }

  /**
   * Devuelve el nodo si ya existe sin tocarlo; si no, lo crea. Para nodos
   * referenciados de paso (proponer algo no debe pisar el nodo raíz de la
   * persona).
   */
  async ensureNode(input: UpsertNodeInput, actor: KnowledgeActor) {
    const { tenantId } = actor;
    const existing = await this.db.run(tenantId, (tx) =>
      tx.knowledgeNode.findUnique({ where: { tenantId_type_key: { tenantId, type: input.type, key: input.key } } }),
    );
    return existing ?? this.upsertNode(input, actor);
  }

  /** Una entidad fuente desapareció: sus nodos quedan obsoletos, no se borran. */
  async obsoleteByRef(tenantId: string, refEntityType: string, refEntityId: string) {
    const res = await this.db.run(tenantId, (tx) =>
      tx.knowledgeNode.updateMany({
        where: { refEntityType, refEntityId, status: { notIn: ['OBSOLETE', 'REJECTED'] } },
        data: { status: 'OBSOLETE', validTo: new Date() },
      }),
    );
    return res.count;
  }

  async upsertEdge(input: UpsertEdgeInput, actor: KnowledgeActor) {
    if (!RELATIONS.includes(input.relation)) throw new BadRequestException(`relación desconocida: ${input.relation}`);
    if (input.fromId === input.toId) throw new BadRequestException('una relación no puede apuntar a su propio nodo');
    this.assertAllowed(actor, input.status);
    return this.db.run(actor.tenantId, async (tx) => {
      const where = { fromId_relation_toId: { fromId: input.fromId, relation: input.relation, toId: input.toId } };
      const existing = await tx.knowledgeEdge.findUnique({ where });
      if (existing && actor.kind === 'AGENT' && PERSON_DECIDED.includes(existing.status)) {
        // Si el nodo se acaba de volver a proponer, su relación también queda por confirmar.
        const target = await tx.knowledgeNode.findUnique({ where: { id: input.toId }, select: { status: true, curatedAt: true } });
        const reproposed = existing.status !== 'REJECTED' && target?.status === 'PENDING' && target.curatedAt === null;
        if (!reproposed) return existing;
      }
      // La relación persona→nodo de un nodo curado sigue a la decisión de la
      // persona, no a la fuente proyectada.
      if (existing && actor.kind === 'SYSTEM') {
        const target = await tx.knowledgeNode.findUnique({ where: { id: input.toId }, select: { curatedAt: true } });
        if (target?.curatedAt) return existing;
      }
      return tx.knowledgeEdge.upsert({
        where,
        create: { ...input, evidenceId: input.evidenceId ?? null },
        update: { status: input.status, origin: input.origin, evidenceId: input.evidenceId ?? existing?.evidenceId ?? null },
      });
    });
  }

  /**
   * Curación desde el Cerebro: solo la persona, y solo de lo que ve (`visible`). Queda en
   * AuditEvent, con el texto únicamente si lo puede ver cualquiera, antes y después.
   */
  async curate(id: string, input: CurationDecision, actor: KnowledgeActor, visible: Prisma.KnowledgeNodeWhereInput = {}) {
    if (actor.kind !== 'PERSON') throw new ForbiddenException('solo la persona cura el conocimiento');
    return this.db.run(actor.tenantId, async (tx) => {
      const node = await tx.knowledgeNode.findFirst({ where: { id, ...visible } });
      if (!node) throw new NotFoundException('nodo no encontrado');
      if (ROOT_TYPES.includes(node.type)) throw new BadRequestException('el nodo raíz (la empresa) no se cura');

      const data: Prisma.KnowledgeNodeUpdateInput =
        input.decision === 'CONFIRM'
          ? { status: 'CONFIRMED', validTo: null }
          : input.decision === 'CORRECT'
            ? {
                status: 'CONFIRMED',
                origin: 'USER',
                validTo: null,
                ...(input.label !== undefined ? { label: input.label.slice(0, 300) } : {}),
                ...(input.value !== undefined ? { value: input.value } : {}),
              }
            : input.decision === 'REJECT'
              ? { status: 'REJECTED' }
              : { status: 'OBSOLETE', validTo: new Date() };

      // La relación de la persona con este nodo sigue la misma decisión: lo
      // confirmado entra en la memoria y lo rechazado sale.
      const edgeStatus = input.decision === 'CORRECT' || input.decision === 'CONFIRM' ? 'CONFIRMED' : input.decision === 'REJECT' ? 'REJECTED' : 'OBSOLETE';
      await tx.knowledgeEdge.updateMany({
        where: { toId: id, from: { type: 'Person' } },
        data: { status: edgeStatus },
      });
      const isPublic = async () => (await tx.knowledgeNode.count({ where: { id, ...publicNodes(actor.tenantId) } })) === 1;
      const wasPublic = await isPublic();
      const updated = await tx.knowledgeNode.update({ where: { id }, data: { ...data, curatedAt: new Date() } });
      const nowPublic = await isPublic();
      const audited = (n: typeof node, text: boolean) => ({ status: n.status, ...(text ? { label: n.label, value: n.value as Prisma.InputJsonValue } : {}) });
      await this.audit.record({
        tenantId: actor.tenantId,
        userId: actor.userId,
        actorType: 'PERSON',
        actorId: actor.userId ?? actor.id,
        action: `knowledge.node.${input.decision.toLowerCase()}`,
        entityType: 'KnowledgeNode',
        entityId: id,
        before: audited(node, wasPublic && nowPublic),
        after: audited(updated, nowPublic),
      }, tx);
      return updated;
    });
  }

  /**
   * propose_knowledge (S6): el agente propone; todo queda PENDING. Si ya se
   * sabía (confirmado o rechazado por la persona), se devuelve tal cual y el
   * agente lo ve en `known`.
   */
  async propose(input: ProposeKnowledgeInput, actor: KnowledgeActor) {
    if (actor.kind !== 'AGENT') throw new ForbiddenException('solo el agente propone conocimiento');
    const me = await this.ensureNode(
      { type: 'Person', key: PERSON_KEY, label: 'Yo', status: 'CONFIRMED', origin: 'SYSTEM' },
      // La raíz es de la empresa, no de quien propone primero.
      { kind: 'SYSTEM', tenantId: actor.tenantId, userId: null },
    );
    const { tenantId } = actor;
    const results = [];
    for (const item of input.items) {
      const norm = normalizeKey(item.label);
      const key = item.type === 'Technology' ? norm : `${item.type.toLowerCase()}:${norm}`;
      const before = await this.db.run(tenantId, (tx) =>
        tx.knowledgeNode.findUnique({ where: { tenantId_type_key: { tenantId, type: item.type, key } } }),
      );
      const node = await this.upsertNode(
        {
          type: item.type,
          key,
          label: item.label,
          value: { reason: item.reason ?? null, proposedBy: actor.id ?? 'agent' },
          status: 'PENDING',
          origin: 'AGENT',
          confidence: item.confidence ?? null,
        },
        actor,
      );
      await this.upsertEdge(
        { fromId: me.id, toId: node.id, relation: PROPOSAL_RELATION[item.type], status: 'PENDING', origin: 'AGENT' },
        actor,
      );
      // Ya lo propuso el asistente de otra persona y no está confirmado: a esta no se le dice.
      if (node.origin === 'AGENT' && node.userId !== actor.userId && node.status !== 'CONFIRMED') {
        results.push({ id: node.id, type: node.type, label: item.label, status: 'PENDING' as const, known: false });
        continue;
      }
      results.push({
        id: node.id,
        type: node.type,
        label: node.label,
        status: node.status,
        known: before !== null && node.status !== 'PENDING' && node.status !== 'INFERRED',
      });
    }
    return results;
  }
}
