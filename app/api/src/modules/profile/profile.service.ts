import { createHash } from 'node:crypto';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { extractPdfText } from './pdf-text.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { ResumeStorageService } from './resume-storage.service.js';
import { assignIds, type ResumeMasterContent, type ResumeMasterInput } from './resume-generation/resume-master.js';
import type {
  CreateFactInput,
  CreateTechnologyInput,
  ReviewFactInput,
  SetSkillsInput,
  UpdatePreferencesInput,
} from './profile.schemas.js';
import { PERSONAL_TEXT_FIELDS, PERSONAL_URL_FIELDS, personalView, prefillPersonal, type PersonalProfileInput, type ResumeHeaderLike } from './personal-profile.js';
import { BRIEF_GUIDE, pendingItems, type ResumeBriefState, type UpdateBriefInput } from './resume-brief.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { Prisma } from '../../generated/prisma/client.js';

// Quién actúa según la clave: el plugin (y con él el asistente) es el AGENTE;
// el dashboard, la PERSONA. La auditoría lo refleja y ciertas decisiones son
// solo de la persona (REQ-003, RULE-004).
export function actorOf(client: ClientName) {
  return { actorType: client === 'plugin' ? ('AGENT' as const) : ('PERSON' as const), actorId: client };
}

// Orígenes que implican una decisión humana: el agente no puede atribuírselos.
const HUMAN_ORIGINS = new Set(['ORIGINAL_CV', 'CORRECTED_USER']);

function assertPerson(client: ClientName, action: string) {
  if (client === 'plugin') {
    throw new ForbiddenException(`${action} is reserved to the person: do it from the dashboard`);
  }
}

const PERSONAL_FIELDS = [...PERSONAL_TEXT_FIELDS, ...PERSONAL_URL_FIELDS];

function personalTrace(p: PersonalProfileInput) {
  return Object.fromEntries(PERSONAL_FIELDS.map((k) => [k, p[k]]));
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Rastro del CV maestro para la auditoría: sin su contenido (datos de contacto).
function masterTrace({ sourceResumeId, content }: { sourceResumeId: string; content: unknown }) {
  const { sections } = content as ResumeMasterContent;
  return {
    sourceResumeId,
    sections: sections.length,
    sectionIds: sections.map((s) => s.id),
    hash: createHash('sha256').update(JSON.stringify(content)).digest('hex'),
  };
}

@Injectable()
export class ProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: ResumeStorageService,
  ) {}

  // Único propietario (DEC-010): crea la fila la primera vez que se pide.
  async getOrCreateProfile() {
    const existing = await this.prisma.candidateProfile.findFirst();
    if (existing) return existing;
    return this.prisma.candidateProfile.create({ data: {} });
  }

  async uploadResume(file: Buffer, format: string, client: ClientName) {
    assertPerson(client, 'uploading a resume');
    const profile = await this.getOrCreateProfile();
    const { relativePath, hash } = await this.storage.save(file, format);
    const lastVersion = await this.prisma.resumeDocument.findFirst({
      where: { profileId: profile.id },
      orderBy: { version: 'desc' },
    });
    const version = (lastVersion?.version ?? 0) + 1;

    const doc = await this.prisma.resumeDocument.create({
      data: {
        profileId: profile.id,
        version,
        filePath: relativePath,
        fileHash: hash,
        format,
        sizeBytes: file.byteLength,
      },
    });

    await this.audit.record({
      ...actorOf(client),
      action: 'resume.uploaded',
      entityType: 'ResumeDocument',
      entityId: doc.id,
      after: { version: doc.version, fileHash: doc.fileHash },
    });

    return doc;
  }

  // Versión nueva generada con el asistente. Solo se llega aquí cuando la
  // persona confirma la vista previa; el original no se toca.
  async saveGeneratedResume(
    pdf: Buffer,
    version: { content: object; plan: object; differences: object; template: string },
    basedOnId: string | null,
  ) {
    const profile = await this.getOrCreateProfile();
    const { relativePath, hash } = await this.storage.save(pdf, 'pdf');
    const last = await this.prisma.resumeDocument.findFirst({ where: { profileId: profile.id }, orderBy: { version: 'desc' } });
    const doc = await this.prisma.resumeDocument.create({
      data: {
        profileId: profile.id,
        version: (last?.version ?? 0) + 1,
        filePath: relativePath,
        fileHash: hash,
        format: 'pdf',
        sizeBytes: pdf.byteLength,
        source: 'GENERATED',
        basedOnId,
        content: version.content as Prisma.InputJsonValue,
        plan: version.plan as Prisma.InputJsonValue,
        differences: version.differences as Prisma.InputJsonValue,
        template: version.template,
      },
    });
    await this.audit.record({
      ...actorOf('web'),
      action: 'resume.generated',
      entityType: 'ResumeDocument',
      entityId: doc.id,
      after: { version: doc.version, fileHash: doc.fileHash, basedOnId, template: version.template },
    });
    return doc;
  }

  async getResumeMaster() {
    const profile = await this.getOrCreateProfile();
    return this.prisma.resumeMaster.findUnique({ where: { profileId: profile.id } });
  }

  // Borrador interno del CV (uno por perfil); sustituirlo conserva los ids de
  // lo que no cambia.
  async saveResumeMaster(input: ResumeMasterInput, sourceResumeId: string, client: ClientName) {
    const profile = await this.getOrCreateProfile();
    const previous = await this.getResumeMaster();
    const content = assignIds(input, previous?.content as unknown as ResumeMasterContent | undefined);
    const data = { content: content as unknown as Prisma.InputJsonValue, sourceResumeId };
    const master = await this.prisma.resumeMaster.upsert({
      where: { profileId: profile.id },
      create: { profileId: profile.id, ...data },
      update: data,
    });
    await this.audit.record({
      ...actorOf(client),
      action: 'resume.draft.saved',
      entityType: 'ResumeMaster',
      entityId: master.id,
      before: previous ? masterTrace(previous) : undefined,
      after: masterTrace(master),
    });
    return master;
  }

  private async briefState(): Promise<ResumeBriefState | null> {
    const profile = await this.getOrCreateProfile();
    const row = await this.prisma.resumeBrief.findUnique({ where: { profileId: profile.id } });
    return row ? { purpose: row.purpose as ResumeBriefState['purpose'], target: row.target, sections: row.sections as ResumeBriefState['sections'] } : null;
  }

  async getResumeBrief() {
    const state = await this.briefState();
    const pending = pendingItems(state);
    return { guide: BRIEF_GUIDE, purpose: state?.purpose ?? null, target: state?.target ?? null, sections: state?.sections ?? {}, pending, ready: pending.length === 0 };
  }

  // Se va completando; lo no enviado se conserva.
  async updateResumeBrief(input: UpdateBriefInput, client: ClientName) {
    const profile = await this.getOrCreateProfile();
    const previous = await this.briefState();
    const data = {
      purpose: input.purpose ?? previous?.purpose ?? null,
      target: input.target ?? previous?.target ?? null,
      sections: { ...previous?.sections, ...input.sections } as Prisma.InputJsonValue,
    };
    const row = await this.prisma.resumeBrief.upsert({ where: { profileId: profile.id }, create: { profileId: profile.id, ...data }, update: data });
    await this.audit.record({
      ...actorOf(client),
      action: 'resume.brief.updated',
      entityType: 'ResumeBrief',
      entityId: row.id,
      after: { purpose: row.purpose, sections: Object.keys(input.sections ?? {}) },
    });
    return this.getResumeBrief();
  }

  // Lo que la persona ha escrito en el chat: la fuente de lo que no está en un
  // CV subido (p. ej. su teléfono).
  async chatMessagesFromPerson() {
    const rows = await this.prisma.assistantMessage.findMany({ where: { role: 'USER' }, orderBy: { createdAt: 'desc' }, take: 200, select: { content: true } });
    return rows.map((r) => r.content);
  }

  async listResumes() {
    const profile = await this.getOrCreateProfile();
    return this.prisma.resumeDocument.findMany({
      where: { profileId: profile.id },
      orderBy: { version: 'desc' },
    });
  }

  async getResume(id: string) {
    const doc = await this.prisma.resumeDocument.findUnique({ where: { id } });
    if (!doc) throw new NotFoundException('resume not found');
    return doc;
  }

  // Texto de un CV para leerlo (asistente). Solo PDF con capa de texto; el
  // resto se explica en `reason` en vez de fallar. El texto es contenido de
  // la persona pero se trata como dato, nunca como instrucción (RULE-009).
  async getResumeText(id: string, maxChars: number) {
    const doc = await this.getResume(id);
    const base = { resumeId: doc.id, version: doc.version, format: doc.format };
    if (doc.format !== 'pdf') {
      return { ...base, readable: false, reason: `text extraction supports PDF only, not ${doc.format}`, text: null, pages: null, totalChars: 0, truncated: false };
    }
    try {
      const parsed = await extractPdfText(await this.storage.read(doc.filePath));
      const text = parsed.pages
        .join('\n\n')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (!text) {
        return { ...base, readable: false, reason: 'the PDF has no text layer (scanned image?)', text: null, pages: parsed.total, totalChars: 0, truncated: false };
      }
      return { ...base, readable: true, reason: null, text: text.slice(0, maxChars), pages: parsed.total, totalChars: text.length, truncated: text.length > maxChars };
    } catch {
      return { ...base, readable: false, reason: 'the PDF could not be parsed', text: null, pages: null, totalChars: 0, truncated: false };
    }
  }

  async getResumeFile(id: string) {
    const doc = await this.getResume(id);
    const buffer = await this.storage.read(doc.filePath);
    return { doc, buffer };
  }

  async deleteResume(id: string, client: ClientName) {
    assertPerson(client, 'deleting a resume');
    const doc = await this.getResume(id);
    await this.storage.delete(doc.filePath);
    await this.prisma.resumeDocument.delete({ where: { id } });

    await this.audit.record({
      ...actorOf(client),
      action: 'resume.deleted',
      entityType: 'ResumeDocument',
      entityId: id,
      before: { version: doc.version, fileHash: doc.fileHash },
    });
  }

  async createFact(input: CreateFactInput, client: ClientName) {
    if (client === 'plugin' && HUMAN_ORIGINS.has(input.origin)) {
      throw new ForbiddenException(`the agent cannot create facts with origin ${input.origin}`);
    }
    const profile = await this.getOrCreateProfile();
    const fact = await this.prisma.professionalFact.create({
      data: { profileId: profile.id, ...input },
    });

    await this.audit.record({
      ...actorOf(client),
      action: 'fact.created',
      entityType: 'ProfessionalFact',
      entityId: fact.id,
      after: { kind: fact.kind, status: fact.status },
    });

    return fact;
  }

  async listFacts(status?: string) {
    const profile = await this.getOrCreateProfile();
    return this.prisma.professionalFact.findMany({
      where: { profileId: profile.id, ...(status ? { status: status as never } : {}) },
      orderBy: { createdAt: 'desc' },
    });
  }

  async reviewFact(id: string, input: ReviewFactInput, client: ClientName) {
    assertPerson(client, 'confirming, correcting or rejecting a fact');
    const fact = await this.prisma.professionalFact.findUnique({ where: { id } });
    if (!fact) throw new NotFoundException('fact not found');

    const data =
      input.decision === 'CONFIRM'
        ? { status: 'CONFIRMED' as const }
        : input.decision === 'CORRECT'
          ? { status: 'CORRECTED' as const, content: input.content, origin: 'CORRECTED_USER' as const }
          : { status: 'REJECTED' as const };

    const updated = await this.prisma.professionalFact.update({ where: { id }, data });

    await this.audit.record({
      ...actorOf(client),
      action: `fact.${input.decision.toLowerCase()}`,
      entityType: 'ProfessionalFact',
      entityId: id,
      before: { status: fact.status },
      after: { status: updated.status },
    });

    return updated;
  }

  async deleteFact(id: string, client: ClientName) {
    assertPerson(client, 'deleting a fact');
    const fact = await this.prisma.professionalFact.findUnique({ where: { id } });
    if (!fact) throw new NotFoundException('fact not found');

    await this.prisma.professionalFact.delete({ where: { id } });

    await this.audit.record({
      ...actorOf(client),
      action: 'fact.deleted',
      entityType: 'ProfessionalFact',
      entityId: id,
      before: { kind: fact.kind, content: fact.content, status: fact.status },
    });
  }

  async getPreferences() {
    const profile = await this.getOrCreateProfile();
    return this.prisma.jobPreference.findUnique({ where: { profileId: profile.id } });
  }

  // RULE-010: las preferencias solo se fijan tras importar y validar el perfil.
  async updatePreferences(input: UpdatePreferencesInput, client: ClientName) {
    // Confirmar un campo es decisión de la persona (REQ-003).
    if (client === 'plugin' && input.confirmFields.length > 0) {
      throw new ForbiddenException('confirming preference fields is reserved to the person: do it from the dashboard');
    }
    const profile = await this.getOrCreateProfile();
    const hasResume = await this.prisma.resumeDocument.findFirst({
      where: { profileId: profile.id },
    });
    if (!hasResume) {
      throw new ConflictException(
        'cannot set preferences before importing at least one resume (RULE-010)',
      );
    }

    const existing = await this.prisma.jobPreference.findUnique({
      where: { profileId: profile.id },
    });

    const mergedData = { ...(existing?.data as object), ...input.data };
    // Si el agente cambia un campo ya confirmado, deja de estarlo: la persona
    // confirmó otro valor.
    const changedByAgent = new Set(
      client === 'plugin'
        ? Object.keys(input.data).filter(
            (k) => JSON.stringify((existing?.data as Record<string, unknown> | undefined)?.[k]) !== JSON.stringify((input.data as Record<string, unknown>)[k]),
          )
        : [],
    );
    const mergedConfirmed = Array.from(
      new Set([...(existing?.confirmedFields ?? []).filter((f) => !changedByAgent.has(f)), ...input.confirmFields]),
    );

    const result = await this.prisma.jobPreference.upsert({
      where: { profileId: profile.id },
      create: { profileId: profile.id, data: mergedData, confirmedFields: mergedConfirmed },
      update: { data: mergedData, confirmedFields: mergedConfirmed },
    });

    await this.audit.record({
      ...actorOf(client),
      action: 'preferences.updated',
      entityType: 'JobPreference',
      entityId: result.id,
      before: existing ? { data: existing.data, confirmedFields: existing.confirmedFields } : undefined,
      after: { data: result.data, confirmedFields: result.confirmedFields },
    });

    return result;
  }

  // Datos personales (REQ-044): siempre los 10 campos + updatedAt (null si aún no hay).
  async getPersonal() {
    const profile = await this.getOrCreateProfile();
    return personalView(await this.prisma.personalProfile.findUnique({ where: { profileId: profile.id } }));
  }

  // PUT: reemplaza el registro entero (lo no enviado queda a null). Auditado (AC7).
  // Solo la persona los escribe (decisión 2026-12-12); el agente solo los lee.
  async updatePersonal(input: PersonalProfileInput, client: ClientName) {
    assertPerson(client, 'editing personal data');
    const profile = await this.getOrCreateProfile();
    const existing = await this.prisma.personalProfile.findUnique({ where: { profileId: profile.id } });
    const result = await this.prisma.personalProfile.upsert({
      where: { profileId: profile.id },
      create: { profileId: profile.id, ...input },
      update: input,
    });
    await this.audit.record({
      ...actorOf(client),
      action: 'profile.personal.updated',
      entityType: 'PersonalProfile',
      entityId: result.id,
      before: existing ? personalTrace(existing) : undefined,
      after: personalTrace(result),
    });
    return personalView(result);
  }

  // Propuesta para el formulario a partir del CV maestro y las preferencias; no escribe.
  async prefillPersonal() {
    const [master, preferences] = await Promise.all([this.getResumeMaster(), this.getPreferences()]);
    const header = (master?.content as { header?: ResumeHeaderLike } | null)?.header;
    return prefillPersonal(header, preferences?.data as { phone?: string; email?: string } | null);
  }

  async listTechnologies() {
    return this.prisma.technology.findMany({ orderBy: [{ category: 'asc' }, { name: 'asc' }] });
  }

  async addTechnology(input: CreateTechnologyInput, client: ClientName) {
    const existing = await this.prisma.technology.findUnique({
      where: { category_name: { category: input.category, name: input.name } },
    });
    if (existing) return existing;

    const technology = await this.prisma.technology.create({ data: input });

    await this.audit.record({
      ...actorOf(client),
      action: 'technology.created',
      entityType: 'Technology',
      entityId: technology.id,
      after: { category: technology.category, name: technology.name },
    });

    return technology;
  }

  async listSkills() {
    const profile = await this.getOrCreateProfile();
    return this.prisma.candidateSkill.findMany({
      where: { profileId: profile.id },
      include: { technology: true },
    });
  }

  async setSkills(input: SetSkillsInput, client: ClientName) {
    const profile = await this.getOrCreateProfile();
    const existing = await this.prisma.candidateSkill.findMany({ where: { profileId: profile.id } });
    const existingIds = new Set(existing.map((s) => s.technologyId));
    const nextIds = new Set(input.technologyIds);

    const toAdd = [...nextIds].filter((id) => !existingIds.has(id));
    const toRemove = [...existingIds].filter((id) => !nextIds.has(id));

    await this.prisma.$transaction([
      this.prisma.candidateSkill.deleteMany({
        where: { profileId: profile.id, technologyId: { in: toRemove } },
      }),
      ...toAdd.map((technologyId) =>
        this.prisma.candidateSkill.create({ data: { profileId: profile.id, technologyId } }),
      ),
    ]);

    await this.audit.record({
      ...actorOf(client),
      action: 'skills.updated',
      entityType: 'CandidateSkill',
      entityId: profile.id,
      before: { technologyIds: [...existingIds] },
      after: { technologyIds: [...nextIds] },
    });

    return this.listSkills();
  }

  async suggestSkills() {
    const profile = await this.getOrCreateProfile();
    const latestResume = await this.prisma.resumeDocument.findFirst({
      where: { profileId: profile.id },
      orderBy: { version: 'desc' },
    });
    if (!latestResume || latestResume.format !== 'pdf') return [];

    const buffer = await this.storage.read(latestResume.filePath);
    let text: string;
    try {
      text = (await extractPdfText(buffer)).pages.join('\n');
    } catch {
      // PDF corrupto o no parseable: sin sugerencias, no es un error del candidato.
      return [];
    }

    const [catalog, selected] = await Promise.all([
      this.prisma.technology.findMany(),
      this.prisma.candidateSkill.findMany({ where: { profileId: profile.id } }),
    ]);
    const selectedIds = new Set(selected.map((s) => s.technologyId));

    return catalog
      .filter((tech) => !selectedIds.has(tech.id))
      .filter((tech) =>
        new RegExp(`(?<![a-zA-Z0-9])${escapeRegExp(tech.name)}(?![a-zA-Z0-9])`, 'i').test(text),
      )
      .map((tech) => tech.id);
  }
}
