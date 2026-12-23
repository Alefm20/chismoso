import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { ApplicationsService } from '../applications/applications.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { CreateFollowUpInput, UpdateFollowUpInput } from './follow-ups.schemas.js';

@Injectable()
export class FollowUpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly applications: ApplicationsService,
  ) {}

  async listForApplication(applicationId: string) {
    await this.applications.get(applicationId);
    return this.prisma.followUpAction.findMany({
      where: { applicationId },
      orderBy: { dueDate: 'asc' },
    });
  }

  // REQ-018: vencidas (dueDate en el pasado) y pendientes, para que el
  // dashboard/CLI las muestre al retomar el trabajo.
  async listDue() {
    return this.prisma.followUpAction.findMany({
      where: { status: 'PENDING', dueDate: { lte: new Date() } },
      orderBy: { dueDate: 'asc' },
    });
  }

  async create(applicationId: string, input: CreateFollowUpInput, client: ClientName) {
    await this.applications.get(applicationId);
    const followUp = await this.prisma.followUpAction.create({
      data: { applicationId, dueDate: input.dueDate, note: input.note },
    });

    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'follow_up.created',
      entityType: 'FollowUpAction',
      entityId: followUp.id,
      after: { applicationId, dueDate: followUp.dueDate.toISOString() },
    });

    return followUp;
  }

  async updateStatus(id: string, input: UpdateFollowUpInput, client: ClientName) {
    const followUp = await this.prisma.followUpAction.findUnique({ where: { id } });
    if (!followUp) throw new NotFoundException('follow-up not found');

    const updated = await this.prisma.followUpAction.update({
      where: { id },
      data: { status: input.status },
    });

    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'follow_up.status_changed',
      entityType: 'FollowUpAction',
      entityId: id,
      before: { status: followUp.status },
      after: { status: updated.status },
    });

    return updated;
  }
}
