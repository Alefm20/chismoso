import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { CreateEvidenceInput, ListEvidenceQuery } from './evidence.schemas.js';

// RULE-005: toda afirmación sobre empresa o vacante lleva evidencia con
// URL y fecha de obtención. Polimórfico, como AuditEvent.
@Injectable()
export class EvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListEvidenceQuery) {
    return this.prisma.evidence.findMany({
      where: { entityType: query.entityType, entityId: query.entityId },
      orderBy: { retrievedAt: 'desc' },
    });
  }

  async create(input: CreateEvidenceInput, client: ClientName) {
    const evidence = await this.prisma.evidence.create({ data: input });
    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'evidence.created',
      entityType: 'Evidence',
      entityId: evidence.id,
      after: { entityType: input.entityType, entityId: input.entityId, url: input.url },
    });
    return evidence;
  }
}
