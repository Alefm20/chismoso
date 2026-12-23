import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuditActorType } from '../../generated/prisma/enums.js';
import type { Prisma } from '../../generated/prisma/client.js';

export interface RecordAuditEventInput {
  actorType: AuditActorType;
  actorId?: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
}

// RULE-009/DEC-011: registro append-only. No se exponen métodos update/delete
// a propósito — una vez escrito, un AuditEvent no se modifica ni se borra.
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: RecordAuditEventInput) {
    return this.prisma.auditEvent.create({ data: input });
  }

  async listForEntity(entityType: string, entityId: string) {
    return this.prisma.auditEvent.findMany({
      where: { entityType, entityId },
      orderBy: { occurredAt: 'desc' },
    });
  }

  // Vista global para el "Centro del agente" del dashboard; listForEntity
  // sigue usándose donde ya se conoce la entidad exacta.
  async list(entityType?: string) {
    return this.prisma.auditEvent.findMany({
      where: entityType ? { entityType } : undefined,
      orderBy: { occurredAt: 'desc' },
      take: 200,
    });
  }
}
