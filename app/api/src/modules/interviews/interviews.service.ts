import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { AuditActorType, ApplicationStage } from '../../generated/prisma/enums.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { buildInterviewIcs, icsFilename } from './interviews.ics.js';
import {
  interviewWarnings,
  type CreateInterviewInput,
  type ListInterviewsQuery,
  type UpdateInterviewInput,
} from './interviews.schemas.js';

const APPLICATION_INCLUDE = {
  application: {
    include: {
      jobOpportunity: { select: { title: true, company: { select: { id: true, name: true } } } },
      companyTarget: { select: { company: { select: { id: true, name: true } } } },
    },
  },
} as const;

type InterviewWithContext = Prisma.InterviewGetPayload<{ include: typeof APPLICATION_INCLUDE }>;

// Campos que salen en el .ics: solo ellos suben icsSequence.
const ICS_FIELDS = [
  'startsAt',
  'timeZone',
  'durationMin',
  'type',
  'meetingUrl',
  'address',
  'interviewerName',
  'interviewerRole',
  'round',
] as const;
const DONE_EDITABLE = ['notes', 'prepNotes'];

// Etapas desde las que la primera entrevista hace avanzar la candidatura (AC2).
const ADVANCE_FROM: ApplicationStage[] = ['PREPARING', 'SENT', 'IN_PROCESS'];

@Injectable()
export class InterviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private actor(client: ClientName): { actorType: AuditActorType; actorId: string } {
    return { actorType: client === 'plugin' ? 'AGENT' : 'PERSON', actorId: client };
  }

  private withContext(row: InterviewWithContext) {
    const { application, ...rest } = row;
    const company = application.jobOpportunity?.company ?? application.companyTarget?.company ?? null;
    return {
      ...rest,
      application: {
        id: application.id,
        stage: application.stage,
        companyId: company?.id ?? null,
        companyName: company?.name ?? null,
        jobTitle: application.jobOpportunity?.title ?? null,
      },
    };
  }

  async list(query: ListInterviewsQuery) {
    const now = new Date();
    const upcoming = { status: 'SCHEDULED' as const, startsAt: { gte: now } };
    const rows = await this.prisma.interview.findMany({
      where:
        query.scope === 'upcoming'
          ? upcoming
          : query.scope === 'past'
            ? { NOT: upcoming }
            : undefined,
      orderBy: { startsAt: query.scope === 'past' ? 'desc' : 'asc' },
      include: APPLICATION_INCLUDE,
    });
    return rows.map((r) => this.withContext(r));
  }

  async listForApplication(applicationId: string) {
    const rows = await this.prisma.interview.findMany({
      where: { applicationId },
      orderBy: { startsAt: 'asc' },
      include: APPLICATION_INCLUDE,
    });
    return rows.map((r) => this.withContext(r));
  }

  private async load(id: string) {
    const row = await this.prisma.interview.findUnique({ where: { id }, include: APPLICATION_INCLUDE });
    if (!row) throw new NotFoundException('interview not found');
    return row;
  }

  async get(id: string) {
    const row = this.withContext(await this.load(id));
    return { ...row, warnings: interviewWarnings(row) };
  }

  async create(input: CreateInterviewInput, client: ClientName) {
    const application = await this.prisma.application.findUnique({ where: { id: input.applicationId } });
    if (!application) throw new NotFoundException('application not found');

    // AC2: crear + avanzar en una transacción; updateMany condicionado a la
    // etapa, así nunca retrocede ni se audita dos veces si hay carreras.
    const { created, advanced } = await this.prisma.$transaction(async (tx) => {
      const created = await tx.interview.create({ data: { ...input, startsAt: new Date(input.startsAt) } });
      const { count } = await tx.application.updateMany({
        where: { id: application.id, stage: { in: ADVANCE_FROM } },
        data: { stage: 'INTERVIEW' },
      });
      return { created, advanced: count === 1 };
    });
    await this.audit.record({
      ...this.actor(client),
      action: 'interview.created',
      entityType: 'Interview',
      entityId: created.id,
      after: { applicationId: created.applicationId, startsAt: created.startsAt.toISOString(), type: created.type },
    });
    if (advanced) {
      await this.audit.record({
        actorType: 'SYSTEM',
        action: 'application.stage_changed',
        entityType: 'Application',
        entityId: application.id,
        before: { stage: application.stage },
        after: { stage: 'INTERVIEW', reason: 'interview.created' },
      });
    }
    return this.get(created.id);
  }

  async update(id: string, input: UpdateInterviewInput, client: ClientName) {
    const before = await this.load(id);
    if (before.status === 'CANCELLED') throw new ConflictException('interview is cancelled');
    if (before.status === 'DONE' && Object.keys(input).some((k) => !DONE_EDITABLE.includes(k))) {
      throw new ConflictException('a done interview only allows notes and prepNotes');
    }
    const { startsAt, ...rest } = input;
    const startsAtDate = startsAt ? new Date(startsAt) : undefined;
    const moved = startsAtDate !== undefined && startsAtDate.getTime() !== before.startsAt.getTime();
    const changed = ICS_FIELDS.some((k) => {
      if (k === 'startsAt') return moved;
      return k in input && (input as Record<string, unknown>)[k] !== (before as Record<string, unknown>)[k];
    });
    await this.prisma.interview.update({
      where: { id },
      data: {
        ...rest,
        ...(startsAtDate ? { startsAt: startsAtDate } : {}),
        ...(changed ? { icsSequence: { increment: 1 } } : {}),
        // AC5: si cambia la hora, los recordatorios se recalculan.
        ...(moved ? { reminder24hSentAt: null, reminder1hSentAt: null } : {}),
      },
    });
    await this.audit.record({
      ...this.actor(client),
      action: 'interview.updated',
      entityType: 'Interview',
      entityId: id,
      before: { startsAt: before.startsAt.toISOString(), type: before.type },
      after: { fields: Object.keys(input) },
    });
    return this.get(id);
  }

  async cancel(id: string, client: ClientName) {
    const before = await this.load(id);
    if (before.status === 'CANCELLED') return this.get(id);
    await this.prisma.interview.update({
      where: { id },
      data: { status: 'CANCELLED', icsSequence: { increment: 1 } },
    });
    await this.audit.record({
      ...this.actor(client),
      action: 'interview.cancelled',
      entityType: 'Interview',
      entityId: id,
      before: { status: before.status },
      after: { status: 'CANCELLED' },
    });
    return this.get(id);
  }

  async markDone(id: string, client: ClientName) {
    const before = await this.load(id);
    if (before.status === 'DONE') return this.get(id);
    if (before.status === 'CANCELLED') throw new ConflictException('interview is cancelled');
    await this.prisma.interview.update({ where: { id }, data: { status: 'DONE' } });
    await this.audit.record({
      ...this.actor(client),
      action: 'interview.done',
      entityType: 'Interview',
      entityId: id,
      before: { status: before.status },
      after: { status: 'DONE' },
    });
    return this.get(id);
  }

  // Registra la secuencia descargada para avisar «cambió desde tu última descarga».
  async ics(id: string) {
    const row = this.withContext(await this.load(id));
    const companyName = row.application.companyName ?? 'Empresa';
    const body = buildInterviewIcs(row, { companyName, jobTitle: row.application.jobTitle });
    // SQL directo: no debe tocar updatedAt (@updatedAt) con una simple descarga.
    await this.prisma.$executeRaw`UPDATE "Interview" SET "icsDownloadedSequence" = "icsSequence" WHERE id = ${id} AND "icsSequence" = ${row.icsSequence}`;
    return { filename: icsFilename(companyName, row.startsAt), body };
  }
}
