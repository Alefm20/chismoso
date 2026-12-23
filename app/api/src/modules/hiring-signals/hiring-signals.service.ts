import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { CreateHiringSignalInput } from './hiring-signals.schemas.js';

@Injectable()
export class HiringSignalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listForCompany(companyId: string) {
    return this.prisma.companyHiringSignal.findMany({
      where: { companyId },
      orderBy: { date: 'desc' },
    });
  }

  async create(input: CreateHiringSignalInput, client: ClientName) {
    const signal = await this.prisma.companyHiringSignal.create({ data: input });
    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'hiring_signal.created',
      entityType: 'CompanyHiringSignal',
      entityId: signal.id,
      after: { companyId: input.companyId, type: input.type, confidence: input.confidence },
    });
    return signal;
  }
}
