import { Injectable } from '@nestjs/common';
import type { AuditActorType, AuditOrigin } from '../../generated/prisma/enums.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { requestScope } from '../context/request-context.js';
import type { TenantTx } from '../prisma/prisma.service.js';
import { TenantDb } from '../prisma/tenant-db.js';

type Json = Prisma.InputJsonValue | null;

export interface RecordAuditEventInput {
  /** Sin ella, la de la petición en curso. Los trabajadores la dicen siempre. */
  tenantId?: string;
  actorType: AuditActorType;
  actorId?: string;
  /** Persona responsable. Sin ella, la de la petición en curso. */
  userId?: string | null;
  origin?: AuditOrigin;
  action: string;
  entityType: string;
  entityId: string;
  /**
   * La auditoría la ve toda la empresa. De lo que es de una persona (chat, propuestas, planes,
   * objetivos, ejecuciones) van datos como estado o riesgo; nunca títulos, resúmenes ni errores.
   */
  before?: Json;
  after?: Json;
  ip?: string | null;
  /** Conversación del asistente. Sin ella, la de la petición en curso si la hace él. */
  sessionId?: string | null;
  /** Propuesta del asistente de la que sale. Sin ella, la que se está ejecutando. */
  proposalId?: string;
}

export interface AuditQuery {
  userId?: string;
  action?: string;
  entityType?: string;
  origin?: AuditOrigin;
  from?: Date;
  to?: Date;
  page: number;
  pageSize: number;
}

// Se compara sin mayúsculas, acentos ni separadores: api_key, API-Key y apiKey.
const SECRET_KEY =
  /password|passwd|contrasena|secret|credential|cookie|authorization|apikey|privatekey|accesskey|encryptionkey|clientkey|token(hash)?$|^(.*(reset|invitation))?link$/;
const isSecretKey = (key: string) =>
  SECRET_KEY.test(key.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, ''));

/** Red de seguridad: ninguna clave con un secreto llega a la auditoría. */
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, isSecretKey(k) && v !== null ? '[oculto]' : redact(v)]),
  );
}
const json = (v: Json | undefined) => (v === null || v === undefined ? undefined : (redact(v) as Prisma.InputJsonValue));

/** Eventos de una misma escritura que comparten milisegundo: bastante menos que un lote del cerebro. */
const SAME_INSTANT = 50;

// RULE-009/DEC-011: registro append-only. No se exponen métodos update/delete
// a propósito — una vez escrito, un AuditEvent no se modifica ni se borra
// (además lo impide un trigger en la base).
@Injectable()
export class AuditService {
  constructor(private readonly db: TenantDb) {}

  /** Con `tx`, en la misma transacción que la escritura auditada. */
  async record(input: RecordAuditEventInput, tx?: TenantTx) {
    const data = this.dataOf(input);
    if (tx) return tx.auditEvent.create({ data });
    return this.db.run(data.tenantId, (t) => t.auditEvent.create({ data }));
  }

  /**
   * Muchos de una vez. Sus horas se reparten en los milisegundos anteriores: el cerebro
   * lee la auditoría por lotes desde la última hora vista, y más de un lote con la misma
   * hora lo dejaría parado ahí.
   */
  async recordMany(inputs: RecordAuditEventInput[], tx: TenantTx): Promise<void> {
    if (inputs.length === 0) return;
    const now = Date.now();
    const data = inputs.map((input, i) => ({ ...this.dataOf(input), occurredAt: new Date(now - Math.floor((inputs.length - 1 - i) / SAME_INSTANT)) }));
    await tx.auditEvent.createMany({ data });
  }

  private dataOf(input: RecordAuditEventInput) {
    const ctx = requestScope.getStore();
    const tenantId = input.tenantId ?? ctx?.tenantId;
    if (!tenantId) throw new Error(`Auditoría sin empresa: ${input.action}`);
    return {
      tenantId,
      // Lo que llega con el token del asistente lo hizo él, lo declare o no el servicio.
      actorType: ctx?.agent && input.actorType === 'PERSON' ? 'AGENT' : input.actorType,
      actorId: input.actorId,
      userId: input.userId !== undefined ? input.userId : (ctx?.userId ?? null),
      origin: input.origin ?? this.originOf(input.actorType, ctx?.client),
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: json(input.before),
      after: json(input.after),
      sessionId: input.sessionId ?? ctx?.agent?.sessionId ?? ctx?.proposal?.sessionId ?? null,
      proposalId: input.proposalId ?? ctx?.proposal?.id,
      ip: input.ip !== undefined ? input.ip : (ctx?.ip ?? null),
    };
  }

  private originOf(actorType: AuditActorType, client: 'web' | 'plugin' | undefined): AuditOrigin | null {
    if (actorType === 'SYSTEM') return 'SISTEMA';
    if (actorType === 'AGENT' || client === 'plugin') return 'ASISTENTE';
    return client === 'web' ? 'WEB' : null;
  }

  async listForEntity(tenantId: string, entityType: string, entityId: string) {
    return this.db.run(tenantId, (tx) =>
      tx.auditEvent.findMany({ where: { entityType, entityId }, orderBy: { occurredAt: 'desc' } }),
    );
  }

  async list(tenantId: string, q: AuditQuery) {
    const where: Prisma.AuditEventWhereInput = {
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.action ? { action: { contains: q.action, mode: 'insensitive' } } : {}),
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.origin ? { origin: q.origin } : {}),
      ...(q.from || q.to ? { occurredAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
    };
    return this.db.run(tenantId, async (tx) => {
      const items = await tx.auditEvent.findMany({
        where, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      });
      return { items, total: await tx.auditEvent.count({ where }), page: q.page, pageSize: q.pageSize };
    });
  }
}
