import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { ResumeStorageService } from '../profile/resume-storage.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { CreateArtifactInput, CreateAttemptInput, MarkPresentedInput } from './applications.schemas.js';

const isUnique = (err: unknown) => (err as { code?: string }).code === 'P2002';
const actor = (client: ClientName) => (client === 'plugin' ? 'AGENT' : 'PERSON') as 'AGENT' | 'PERSON';

// B2: paquete de una candidatura = artefactos versionados + intentos de presentación.
@Injectable()
export class ApplicationPackageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: ResumeStorageService,
  ) {}

  private async ensureApplication(id: string) {
    const application = await this.prisma.application.findUnique({ where: { id } });
    if (!application) throw new NotFoundException('application not found');
    return application;
  }

  async listArtifacts(applicationId: string) {
    await this.ensureApplication(applicationId);
    return this.prisma.applicationArtifact.findMany({
      where: { applicationId },
      orderBy: [{ kind: 'asc' }, { version: 'desc' }],
    });
  }

  // Versión = última del tipo + 1; si otra petición la ocupó (unique) se reintenta.
  async createArtifact(applicationId: string, input: CreateArtifactInput, client: ClientName) {
    await this.ensureApplication(applicationId);
    // Los bytes se guardan en el almacenamiento de documentos; la clave la genera
    // el servidor y el sha256 sale de lo guardado (nunca del cliente).
    let sha256: string;
    let storageKey: string | undefined;
    if (input.contentBase64 !== undefined) {
      const bytes = Buffer.from(input.contentBase64, 'base64');
      if (input.kind.endsWith('_PDF') && bytes.subarray(0, 4).toString('latin1') !== '%PDF') {
        throw new BadRequestException('PDF artifacts must contain a PDF document');
      }
      const saved = await this.storage.save(bytes, 'pdf');
      storageKey = saved.relativePath;
      sha256 = createHash('sha256').update(bytes).digest('hex');
    } else {
      sha256 = createHash('sha256').update(Buffer.from(input.content as string, 'utf8')).digest('hex');
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const last = await this.prisma.applicationArtifact.findFirst({
        where: { applicationId, kind: input.kind },
        orderBy: { version: 'desc' },
      });
      const version = (last?.version ?? 0) + 1;
      try {
        const artifact = await this.prisma.applicationArtifact.create({
          data: {
            applicationId,
            kind: input.kind,
            version,
            sha256,
            content: input.content,
            storageKey,
            filename: input.filename,
            provenance: input.provenance as Prisma.InputJsonValue | undefined,
          },
        });
        await this.audit.record({
          actorType: actor(client),
          actorId: client,
          action: 'application.artifact_created',
          entityType: 'Application',
          entityId: applicationId,
          after: { artifactId: artifact.id, kind: artifact.kind, version, sha256 },
        });
        return artifact;
      } catch (err) {
        if (!isUnique(err) || attempt === 2) throw err;
      }
    }
    throw new Error('unreachable');
  }

  async listAttempts(applicationId: string) {
    await this.ensureApplication(applicationId);
    return this.prisma.submissionAttempt.findMany({ where: { applicationId }, orderBy: { createdAt: 'desc' } });
  }

  async createAttempt(applicationId: string, input: CreateAttemptInput, client: ClientName) {
    await this.ensureApplication(applicationId);
    const attempt = await this.prisma.submissionAttempt.create({
      data: {
        applicationId,
        channel: input.channel,
        outreachDraftId: input.outreachDraftId,
      },
    });
    await this.audit.record({
      actorType: actor(client),
      actorId: client,
      action: 'application.attempt_created',
      entityType: 'Application',
      entityId: applicationId,
      after: { attemptId: attempt.id, channel: attempt.channel },
    });
    return attempt;
  }

  // Bytes de un artefacto con verificación de integridad (lo usará el envío, S4).
  async readArtifactBytes(applicationId: string, artifactId: string) {
    const artifact = await this.prisma.applicationArtifact.findFirst({ where: { id: artifactId, applicationId } });
    if (!artifact) throw new NotFoundException('artifact not found');
    let bytes: Buffer;
    if (artifact.storageKey) bytes = await this.storage.read(artifact.storageKey);
    else if (artifact.content !== null && artifact.content !== undefined) bytes = Buffer.from(artifact.content, 'utf8');
    else throw new NotFoundException('artifact has no stored content');
    if (createHash('sha256').update(bytes).digest('hex') !== artifact.sha256) {
      throw new ConflictException('artifact sha256 mismatch: stored content was modified');
    }
    return { artifact, bytes };
  }

  // Interno (sin endpoint): solo el envío del backend fija la evidencia de envío.
  async recordSent(
    applicationId: string,
    attemptId: string,
    evidence: { gmailMessageId: string; outreachDraftId?: string },
  ) {
    const { count } = await this.prisma.submissionAttempt.updateMany({
      where: { id: attemptId, applicationId, channel: 'EMAIL', status: 'PREPARED' },
      data: { status: 'SENT', gmailMessageId: evidence.gmailMessageId, outreachDraftId: evidence.outreachDraftId },
    });
    if (count === 0) throw new ConflictException('attempt is not a PREPARED EMAIL attempt');
    const attempt = await this.prisma.submissionAttempt.findFirst({ where: { id: attemptId } });
    await this.audit.record({
      actorType: 'SYSTEM',
      action: 'application.attempt_sent',
      entityType: 'Application',
      entityId: applicationId,
      after: { attemptId, gmailMessageId: evidence.gmailMessageId },
    });
    return attempt;
  }

  // Tras un envío real del backend: cierra como SENT el intento EMAIL preparado de la
  // candidatura de la oferta del borrador (o de una versión anterior suya, o aún sin borrador asignado). Sin intento
  // preparado no hace nada: los correos sueltos no tienen candidatura.
  async recordEmailSentForDraft(draftId: string, gmailMessageId: string) {
    const draft = await this.prisma.outreachDraft.findUnique({ where: { id: draftId } });
    if (!draft?.jobOpportunityId) return null;
    const application = await this.prisma.application.findUnique({ where: { jobOpportunityId: draft.jobOpportunityId } });
    if (!application) return null;
    const chain: string[] = [];
    for (let cur: typeof draft | null = draft; cur && chain.length < 50; ) {
      chain.push(cur.id);
      cur = cur.previousVersionId ? await this.prisma.outreachDraft.findUnique({ where: { id: cur.previousVersionId } }) : null;
    }
    const attempt = await this.prisma.submissionAttempt.findFirst({
      where: { applicationId: application.id, channel: 'EMAIL', status: 'PREPARED', OR: [{ outreachDraftId: { in: chain } }, { outreachDraftId: null }] },
      orderBy: { createdAt: 'desc' },
    });
    if (!attempt) return null;
    return this.recordSent(application.id, attempt.id, { gmailMessageId, outreachDraftId: draftId });
  }

  // Solo FORM y solo la persona: presentar el formulario es un acto suyo. Con confirmación
  // ATS es PRESENTED; sin ella, PRESENTED_UNVERIFIED (nunca se da por confirmado sin evidencia).
  async markPresented(applicationId: string, attemptId: string, input: MarkPresentedInput, client: ClientName) {
    if (client !== 'web') throw new ForbiddenException('only the person can mark an attempt as presented');
    await this.ensureApplication(applicationId);
    const attempt = await this.prisma.submissionAttempt.findFirst({ where: { id: attemptId, applicationId } });
    if (!attempt) throw new NotFoundException('attempt not found');
    if (attempt.channel !== 'FORM') throw new BadRequestException('only FORM attempts can be marked as presented');
    if (attempt.status !== 'PREPARED' && attempt.status !== 'PRESENTED_UNVERIFIED') {
      throw new BadRequestException(`attempt in status ${attempt.status} cannot be marked as presented`);
    }
    const status = input.atsConfirmationMessageId ? 'PRESENTED' : 'PRESENTED_UNVERIFIED';
    const keepEvidence = attempt.status === 'PRESENTED_UNVERIFIED' && !input.atsConfirmationMessageId && attempt.evidence != null;
    // Condicionado al estado leído: dos peticiones a la vez no se pisan.
    const { count } = await this.prisma.submissionAttempt.updateMany({
      where: { id: attemptId, applicationId, status: attempt.status },
      data: {
        status,
        atsConfirmationMessageId: input.atsConfirmationMessageId,
        ...(input.evidence !== undefined && !keepEvidence ? { evidence: input.evidence as Prisma.InputJsonValue } : {}),
      },
    });
    if (count === 0) throw new ConflictException('attempt changed concurrently; retry');
    const updated = await this.prisma.submissionAttempt.findFirst({ where: { id: attemptId } });
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'application.attempt_presented',
      entityType: 'Application',
      entityId: applicationId,
      before: { status: attempt.status },
      after: { attemptId, status },
    });
    return updated;
  }
}
