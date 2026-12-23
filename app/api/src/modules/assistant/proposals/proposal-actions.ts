import { BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { blockingApplicationSend } from '../../communications/application-sent.js';
import type { CompanyTargetsService } from '../../company-targets/company-targets.service.js';
import type { CompanyEnrichmentService } from '../../company-enrichment/company-enrichment.service.js';
import type { SearchDefinitionsService } from '../../search-definitions/search-definitions.service.js';
import type { CompanySearchesService } from '../../company-searches/company-searches.service.js';
import { launchCompanySearchSchema } from '../../company-searches/company-searches.schemas.js';
import { companyRelationshipSchema } from '../../company-targets/company-targets.schemas.js';
import { findCategory } from '../../sources/connectors/companies/company-categories.js';
import type { AttachmentsService } from '../attachments/attachments.service.js';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { ProfileService } from '../../profile/profile.service.js';
import type { DraftSnapshotService } from '../../communications/draft-snapshot.service.js';
import type { CommunicationsService } from '../../communications/communications.service.js';
import type { ApprovalsService } from '../../approvals/approvals.service.js';
import type { DoNotContactService } from '../../do-not-contact/do-not-contact.service.js';
import { computeDraftHash } from '../../drafts/draft-hash.js';
import { DELIVERED } from '../../communications/first-contact.js';
import { normalizeValue } from '../../do-not-contact/do-not-contact.schemas.js';
import { blockingOutreachSend, oneLine } from '../../company-targets/outreach-sent.js';
import type { ResumeGenerationService } from '../../profile/resume-generation/resume-generation.service.js';
import { type ResumeMasterContent } from '../../profile/resume-generation/resume-master.js';
import {
  composeVersion,
  resumeVersionSchema,
  unbackedTerms,
  VERSION_TEMPLATE,
  type ResumeVersionParams,
  type VersionDifferences,
} from '../../profile/resume-generation/resume-version.js';

// Acciones que el asistente PROPONE y solo la persona ejecuta. Cada una dice
// qué parámetros acepta, cómo se describe a la persona (calculado desde los
// datos reales, nunca desde lo que escriba el modelo) y cómo se ejecuta: con
// la clave web, como PERSONA (REQ-003, RULE-004, DEC-075).

export type ProposalRisk = 'write' | 'destructive';

export interface ProposalContext {
  prisma: PrismaService;
  // cancel_plan: la cancelación normal del plan (instantánea, RISK-024), como PERSON.
  plans?: { cancel(id: string): Promise<unknown> };
  profile: ProfileService;
  resumes: ResumeGenerationService;
  attachments: AttachmentsService;
  // Acciones internas que el agente puede sugerir (AC11 · DEC-103): se ejecutan por el servicio normal.
  targets?: CompanyTargetsService;
  enrichment?: CompanyEnrichmentService;
  definitions?: SearchDefinitionsService;
  companySearches?: CompanySearchesService;
  // B2: correo de candidatura. Confirmar solo ENVÍA lo que la persona ya aprobó en la vista previa.
  snapshots?: DraftSnapshotService;
  communications?: CommunicationsService;
  // S4: correo a un prospecto. Confirmar la tarjeta ES la aprobación de la persona (como PERSON, clave web).
  approvals?: ApprovalsService;
  doNotContact?: DoNotContactService;
  /** Conversación desde la que se propone. */
  sessionId?: string;
  /** La propuesta nació en una ejecución del agente autónomo: lo que lance cuenta como del agente (AGENT). */
  fromAgentRun?: boolean;
}

export interface ProposalAction<P> {
  /** Con efectos de worker/externos: la parada de emergencia bloquea su confirmación (AC14). */
  effects?: boolean;
  schema: z.ZodType<P>;
  /** Valida contra los datos reales y describe la acción a la persona. */
  prepare(params: P, ctx: ProposalContext): Promise<{ summary: string; risk: ProposalRisk; prepared?: Record<string, unknown> }>;
  /** `prepared`: lo que `prepare` dejó guardado en la propuesta. */
  execute(params: P, ctx: ProposalContext, prepared: Record<string, unknown>): Promise<unknown>;
}

const clip = (s: string, max = 200) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

const FACT_KIND_LABEL: Record<string, string> = {
  EXPERIENCE: 'Experiencia',
  SKILL: 'Habilidad',
  TECHNOLOGY: 'Tecnología',
  PROJECT: 'Proyecto',
  ACHIEVEMENT: 'Logro',
  EDUCATION: 'Estudios',
  LANGUAGE: 'Idioma',
  LINK: 'Enlace',
};

async function factOrThrow(ctx: ProposalContext, id: string) {
  const fact = await ctx.prisma.professionalFact.findUnique({ where: { id } });
  if (!fact) throw new NotFoundException('fact not found');
  return fact;
}

const reviewFactSchema = z.discriminatedUnion('decision', [
  z.object({ factId: z.string().uuid(), decision: z.literal('CONFIRM') }),
  z.object({ factId: z.string().uuid(), decision: z.literal('REJECT') }),
  z.object({ factId: z.string().uuid(), decision: z.literal('CORRECT'), content: z.string().trim().min(1).max(2000) }),
]);
type ReviewFactParams = z.infer<typeof reviewFactSchema>;

const reviewFact: ProposalAction<ReviewFactParams> = {
  schema: reviewFactSchema,
  async prepare(params, ctx) {
    const fact = await factOrThrow(ctx, params.factId);
    const label = `${FACT_KIND_LABEL[fact.kind] ?? fact.kind}: «${clip(fact.content, 160)}»`;
    const summary =
      params.decision === 'CONFIRM'
        ? `Confirmar el hecho — ${label}`
        : params.decision === 'REJECT'
          ? `Rechazar el hecho — ${label}`
          : `Corregir el hecho — ${label} → «${clip(params.content, 160)}»`;
    return { summary, risk: 'write' };
  },
  execute(params, ctx) {
    const input =
      params.decision === 'CORRECT'
        ? ({ decision: 'CORRECT', content: params.content } as const)
        : ({ decision: params.decision } as const);
    return ctx.profile.reviewFact(params.factId, input, 'web');
  },
};

const deleteFactSchema = z.object({ factId: z.string().uuid() });
type DeleteFactParams = z.infer<typeof deleteFactSchema>;

const deleteFact: ProposalAction<DeleteFactParams> = {
  schema: deleteFactSchema,
  async prepare(params, ctx) {
    const fact = await factOrThrow(ctx, params.factId);
    return {
      summary: `Borrar el hecho — ${FACT_KIND_LABEL[fact.kind] ?? fact.kind}: «${clip(fact.content, 160)}» (no se puede deshacer)`,
      risk: 'destructive',
    };
  },
  async execute(params, ctx) {
    await ctx.profile.deleteFact(params.factId, 'web');
    return { deleted: true };
  },
};

const deleteResumeSchema = z.object({ resumeId: z.string().uuid() });
type DeleteResumeParams = z.infer<typeof deleteResumeSchema>;

const deleteResume: ProposalAction<DeleteResumeParams> = {
  schema: deleteResumeSchema,
  async prepare(params, ctx) {
    const doc = await ctx.prisma.resumeDocument.findUnique({ where: { id: params.resumeId } });
    if (!doc) throw new NotFoundException('resume not found');
    return {
      summary: `Borrar la versión ${doc.version} del CV (${doc.format.toUpperCase()}, ${Math.round(doc.sizeBytes / 1024)} KB) y su archivo (no se puede deshacer)`,
      risk: 'destructive',
    };
  },
  async execute(params, ctx) {
    await ctx.profile.deleteResume(params.resumeId, 'web');
    return { deleted: true };
  },
};

/** Lo que `prepare` de resume_version deja guardado: lo que la persona revisa. */
export interface PreparedVersion {
  previewHash: string;
  basedOnId: string | null;
  template: typeof VERSION_TEMPLATE;
  pages: number;
  content: ResumeMasterContent;
  plan: ResumeVersionParams['plan'];
  differences: VersionDifferences;
  warnings: string[];
  /** Diferencias del borrador con el CV subido. */
  coverage: { missing: string[]; added: string[] };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const resumeVersion: ProposalAction<ResumeVersionParams> = {
  schema: resumeVersionSchema,
  async prepare(params, ctx) {
    // No se genera hasta tener claro para qué es el CV y los 9 apartados.
    const { ready, pending } = await ctx.profile.getResumeBrief();
    if (!ready) {
      throw new BadRequestException(`not enough information yet; ask the person one question at a time and record it with update_resume_brief. Pending: ${pending.join(', ')}`);
    }
    const master = await ctx.profile.getResumeMaster();
    if (!master) throw new BadRequestException('there is no resume draft yet: save it first with save_resume_draft');
    const source = master.content as unknown as ResumeMasterContent;
    let version: ReturnType<typeof composeVersion>;
    try {
      version = composeVersion(source, params);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    const written = [...(params.title ? [params.title] : []), ...(params.rewrite?.paragraphs ?? [])];
    const warnings = unbackedTerms(written, source, await ctx.resumes.reviewedFacts());
    let photo = null;
    if (params.photoAttachmentId) {
      if (!ctx.sessionId) throw new BadRequestException('the photo must be attached in this conversation');
      const [file] = await ctx.attachments.load(ctx.sessionId, [params.photoAttachmentId]);
      if (file.mime !== 'image/jpeg' && file.mime !== 'image/png') throw new BadRequestException('the photo must be a JPEG or PNG image');
      photo = { mime: file.mime, data: file.data };
    }
    const { previewHash, pages } = await ctx.resumes.previewVersion(version.content, photo);
    const base = (await ctx.profile.listResumes()).find((v) => v.id === master.sourceResumeId);
    const coverage = await ctx.resumes.draftCoverage(master);
    const { removed, moved, rewritten } = version.differences;
    const prepared: PreparedVersion = {
      previewHash,
      basedOnId: base?.id ?? null,
      template: VERSION_TEMPLATE,
      pages,
      ...version,
      plan: params.plan,
      warnings,
      coverage,
    };
    return {
      summary: `Guardar una versión nueva del CV (${count(pages, 'página', 'páginas')}) · enfoque: ${clip(params.focus, 80)} · ${count(removed.length, 'quitado', 'quitados')}, ${count(moved.length, 'movido', 'movidos')}, ${count(rewritten.length, 'reescrito', 'reescritos')} · ${count(warnings.length, 'aviso', 'avisos')} · ${count(coverage.missing.length, 'línea', 'líneas')} de tu CV original sin usar. Las versiones anteriores no cambian.`,
      risk: 'write',
      prepared: { ...prepared },
    };
  },
  async execute(_params, ctx, prepared) {
    const version = prepared as unknown as PreparedVersion;
    const doc = await ctx.resumes.save(version, version.previewHash, version.basedOnId);
    // La revisión se conserva: la tarjeta la sigue enseñando.
    return { ...prepared, resumeId: doc.id, version: doc.version };
  },
};

function need<T>(service: T | undefined, name: string): T {
  if (!service) throw new Error(`${name} is not available in this context`);
  return service;
}

const createCompanyTargetSchema = z.object({
  companyId: z.string().uuid(),
  reason: z.string().trim().max(2000).optional(),
  relationship: companyRelationshipSchema.optional(),
});
type CreateCompanyTargetParams = z.infer<typeof createCompanyTargetSchema>;

async function companyOrThrow(ctx: ProposalContext, id: string) {
  const company = await ctx.prisma.company.findUnique({ where: { id } });
  if (!company) throw new NotFoundException('company not found');
  return company;
}

const createCompanyTarget: ProposalAction<CreateCompanyTargetParams> = {
  effects: true,
  schema: createCompanyTargetSchema,
  async prepare(params, ctx) {
    const company = await companyOrThrow(ctx, params.companyId);
    return { summary: `Guardar «${clip(company.name, 120)}» como empresa objetivo${params.reason ? ` — ${clip(params.reason, 160)}` : ''}`, risk: 'write' };
  },
  execute(params, ctx) {
    // La persona confirma: se ejecuta como ella, por el servicio normal.
    return need(ctx.targets, 'company targets').create({ ...params, priority: 0 }, 'web');
  },
};

const enrichCompanySchema = z.object({ companyId: z.string().uuid() });
type EnrichCompanyParams = z.infer<typeof enrichCompanySchema>;

const enrichCompany: ProposalAction<EnrichCompanyParams> = {
  effects: true,
  schema: enrichCompanySchema,
  async prepare(params, ctx) {
    const company = await companyOrThrow(ctx, params.companyId);
    return { summary: `Investigar la web pública de «${clip(company.name, 120)}» y completar sus datos`, risk: 'write' };
  },
  execute(params, ctx) {
    return need(ctx.enrichment, 'company enrichment').enqueue(params.companyId, 'web');
  },
};

const triggerSearchSchema = z.object({ searchDefinitionId: z.string().uuid() });
type TriggerSearchParams = z.infer<typeof triggerSearchSchema>;

const triggerSearch: ProposalAction<TriggerSearchParams> = {
  effects: true,
  schema: triggerSearchSchema,
  async prepare(params, ctx) {
    const def = await ctx.prisma.searchDefinition.findUnique({ where: { id: params.searchDefinitionId } });
    if (!def) throw new NotFoundException('search definition not found');
    return { summary: `Lanzar la búsqueda «${clip(def.name, 120)}» del Centro de búsqueda`, risk: 'write' };
  },
  execute(params, ctx) {
    return need(ctx.definitions, 'search definitions').triggerRuns(params.searchDefinitionId, 'web', ctx.fromAgentRun ? 'AGENT' : 'MANUAL');
  },
};

type RunOsmSearchParams = z.infer<typeof launchCompanySearchSchema>;

const runOsmSearch: ProposalAction<RunOsmSearchParams> = {
  effects: true,
  schema: launchCompanySearchSchema,
  async prepare(params) {
    const labels = params.categories.map((k) => findCategory(k)?.label ?? k).join(', ');
    return { summary: `Buscar negocios (${clip(labels, 120)}) en ${clip(params.zone, 80)} en el mapa, hasta ${params.limit}`, risk: 'write' };
  },
  execute(params, ctx) {
    return need(ctx.companySearches, 'company searches').launch(params, 'web', ctx.fromAgentRun ? 'AGENT' : 'MANUAL');
  },
};

// Registro: nombre de la acción → definición. El plugin solo puede pedir estas.

// B2-S5 · El agente PROPONE enviar el correo de una candidatura. Confirmar la tarjeta NO aprueba:
// la persona primero ve la vista previa (HTML y PDF) en /applications/[id] y la aprueba allí; al
// confirmar solo se envía si existe esa aprobación vigente para el hash actual (si no, falla con
// `needs_preview_approval` sin efectos). El envío pasa por SendGuard (límites, lista de no contactar,
// hash de texto + plantilla@versión + PDF). El agente nunca aprueba ni envía.
const applicationEmailSchema = z.object({ draftId: z.string().uuid() }).strict();

async function emailDraftOrThrow(ctx: ProposalContext, draftId: string) {
  const draft = await ctx.prisma.outreachDraft.findUnique({ where: { id: draftId }, include: { recipientChannel: true } });
  if (!draft) throw new BadRequestException('draft not found');
  if (draft.status === 'SUPERSEDED' || draft.status === 'REJECTED') throw new BadRequestException('this draft version is no longer current: prepare the email again');
  if (!draft.jobOpportunityId || !draft.templateKey) throw new BadRequestException('only an application email with a template can be proposed');
  if (draft.recipientChannel.type !== 'EMAIL') throw new BadRequestException('the draft recipient is not an email');
  // S12: la candidatura ya se envió por correo: no se propone ni se ejecuta otro envío (sin gastar la aprobación).
  if (await blockingApplicationSend(ctx.prisma, draft, { forceApplication: true })) {
    throw new BadRequestException('application_already_sent: this application was already sent by email; further messages go as follow-ups');
  }
  if (!ctx.snapshots) throw new BadRequestException('email rendering is not available');
  const snapshot = await ctx.snapshots.build(draft);
  if (!snapshot) throw new BadRequestException('the draft has no template to render');
  return { draft, snapshot };
}

const applicationEmail: ProposalAction<{ draftId: string }> = {
  effects: true,
  schema: applicationEmailSchema,
  async prepare(params, ctx) {
    let found;
    try {
      found = await emailDraftOrThrow(ctx, params.draftId);
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(`the email cannot be rendered: ${(err as Error).message}`);
    }
    const { draft, snapshot } = found;
    const cv = snapshot.approvedAttachments[0];
    const application = await ctx.prisma.application.findUnique({ where: { jobOpportunityId: draft.jobOpportunityId as string } });
    const reviewPath = application ? `/applications/${application.id}` : null;
    return {
      summary: `Enviar el correo «${clip(draft.subject, 80)}» a ${draft.recipientChannel.value} con la plantilla ${draft.templateKey} v${draft.templateVersion}${cv ? ` y el CV adjunto ${cv.filename}` : ' (sin adjunto)'}. ${reviewPath ? `Revisa la vista previa y apruébala en ${reviewPath}; ` : 'Apruébalo desde la vista previa; '}confirmar aquí solo lo envía si ya está aprobado y nada ha cambiado.`,
      risk: 'write',
      prepared: { approvalHash: snapshot.approvalHash, reviewPath },
    };
  },
  async execute(params, ctx, prepared) {
    if (!ctx.communications) throw new BadRequestException('sending is not available');
    let current;
    try {
      current = await emailDraftOrThrow(ctx, params.draftId);
    } catch (err) {
      throw err instanceof BadRequestException ? err : new BadRequestException(`the email cannot be rendered: ${(err as Error).message}`);
    }
    if (current.snapshot.approvalHash !== prepared.approvalHash) {
      throw new BadRequestException('the email changed after it was proposed (text, template or CV): prepare it again');
    }
    // Nunca se aprueba aquí: debe existir la aprobación de la persona, hecha desde la vista previa, para este hash.
    const approval = await ctx.prisma.outreachApproval.findFirst({
      where: {
        draftId: params.draftId,
        approvedHash: current.snapshot.approvalHash,
        approvedRecipient: current.draft.recipientChannelId,
        approvedAddress: current.snapshot.recipientAddress,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    if (!approval) {
      throw new BadRequestException(`needs_preview_approval: open ${(prepared.reviewPath as string | null) ?? 'the application page'}, review the email and the CV, and approve it first`);
    }
    // communications.send pasa por SendGuard: si bloquea lanza el motivo (la propuesta queda FAILED con él) y,
    // si un límite o un fallo transitorio lo aplaza, devuelve QUEUED (la propuesta queda confirmada y el envío en la cola).
    return ctx.communications.send(params.draftId, 'web');
  },
};

// S4 (D) · El agente PROPONE enviar el correo a un prospecto (borrador COMPANY_TARGET de
// prepare_outreach_email). La tarjeta enseña destinatario, asunto y cuerpo exactos; confirmarla
// es la aprobación de la persona de ESE hash: se crea la OutreachApproval (ApprovalsService, como
// PERSON) y se envía por SendGuard (communications.send, que encola en QueuedSend si un límite lo
// aplaza). Si el borrador cambió o el destinatario está en la lista de no contactar, falla sin
// aprobar ni enviar. El agente nunca aprueba ni envía, y el agente autónomo no puede sugerirlo.
const outreachEmailSchema = z.object({ draftId: z.string().uuid() }).strict();

async function outreachDraftOrThrow(ctx: ProposalContext, draftId: string) {
  const draft = await ctx.prisma.outreachDraft.findUnique({
    where: { id: draftId },
    include: { recipientChannel: true, companyTarget: { include: { company: true } } },
  });
  if (!draft) throw new BadRequestException('draft not found');
  if (draft.status === 'SUPERSEDED' || draft.status === 'REJECTED') throw new BadRequestException('this draft version is no longer current: prepare the email again');
  if (draft.targetType !== 'COMPANY_TARGET' || !draft.companyTarget) throw new BadRequestException('only an email to a company target (prospect) can be proposed here');
  if (draft.recipientChannel.type !== 'EMAIL') throw new BadRequestException('the draft recipient is not an email');
  if (draft.recipientChannel.companyId !== draft.companyTarget.companyId) throw new BadRequestException('the recipient does not belong to this company');
  // Solo texto plano: con plantilla o adjunto el hash cubre un render que la tarjeta no enseña.
  if (draft.templateKey || draft.attachments.length > 0) throw new BadRequestException('a prospect email must be plain text without template or attachments: prepare it again');
  if (draft.status === 'APPROVED') throw new BadRequestException('already_approved: this draft was already approved');
  if (await blockingOutreachSend(ctx.prisma, draft.companyTarget.id, draft.recipientChannelId)) {
    throw new BadRequestException('already_sent: an email to this contact of this prospect was already sent or is queued');
  }
  if (await need(ctx.doNotContact, 'do-not-contact list').isBlocked(draft.recipientChannel.value)) {
    throw new BadRequestException('do_not_contact: this address or its domain is on the do-not-contact list');
  }
  // Mismo hash que aprobará ApprovalsService: el render exacto si hay plantilla, si no el del contenido y la dirección.
  let snapshot;
  try {
    snapshot = ctx.snapshots ? await ctx.snapshots.build(draft) : null;
  } catch (err) {
    throw new BadRequestException(`the email cannot be rendered: ${(err as Error).message}`);
  }
  const approvalHash =
    snapshot?.approvalHash ??
    computeDraftHash({
      body: draft.body,
      recipientChannelId: draft.recipientChannelId,
      attachments: draft.attachments,
      recipientAddress: normalizeValue(draft.recipientChannel.value, 'EMAIL'),
    });
  return { draft, approvalHash };
}

/** Texto de la tarjeta: la web lo parte en «Para», «Asunto» y cuerpo. */
export function outreachEmailSummary(company: string, to: string, subject: string, body: string) {
  return `Enviar este correo a «${clip(oneLine(company).replace(/[«»]/g, "'"), 120)}». Al confirmar lo apruebas tal cual y sale por la cola segura.\nPara: ${oneLine(to)}\nAsunto: ${oneLine(subject)}\n\n${body}`;
}

const outreachEmail: ProposalAction<{ draftId: string }> = {
  effects: true,
  schema: outreachEmailSchema,
  async prepare(params, ctx) {
    const { draft, approvalHash } = await outreachDraftOrThrow(ctx, params.draftId);
    const company = draft.companyTarget!.company.name;
    return {
      summary: outreachEmailSummary(company, draft.recipientChannel.value, draft.subject, draft.body),
      risk: 'write',
      // Campos estructurados: lo que pinta la tarjeta (sin parsear el resumen).
      prepared: { approvalHash, email: { company: oneLine(company), to: draft.recipientChannel.value, subject: draft.subject, body: draft.body } },
    };
  },
  async execute(params, ctx, prepared) {
    const approvals = need(ctx.approvals, 'approvals');
    const communications = need(ctx.communications, 'sending');
    const { approvalHash } = await outreachDraftOrThrow(ctx, params.draftId);
    if (approvalHash !== prepared.approvalHash) {
      throw new BadRequestException('the email changed after it was proposed (text or recipient): prepare it again');
    }
    // La persona confirma = aprueba ESTE contenido (RULE-001: como PERSON, clave web).
    const approval = await approvals.create({ draftId: params.draftId, channel: 'DASHBOARD' }, 'web');
    if (approval.approvedHash !== prepared.approvalHash) {
      // Cambió entre la comprobación y la aprobación: se invalida y no sale nada.
      await ctx.prisma.outreachApproval.update({ where: { id: approval.id }, data: { usedAt: new Date() } });
      throw new BadRequestException('the email changed after it was proposed (text or recipient): prepare it again');
    }
    // SendGuard revalida todo (hash, lista de no contactar, límites) y, si un límite lo aplaza, lo deja en la cola.
    let send;
    try {
      send = await communications.send(params.draftId, 'web');
    } catch (err) {
      // Pudo salir (resultado desconocido): no se toca nada, lo resuelve la persona.
      const unknown = err instanceof HttpException && (err.getResponse() as { reason?: string })?.reason === 'send_outcome_unknown';
      if (!unknown) {
        // Bloqueado o fallido sin cola: la aprobación no puede quedar viva para otro envío (POST /communications/send).
        await ctx.prisma.outreachApproval.updateMany({ where: { id: approval.id, usedAt: null }, data: { usedAt: new Date() } });
        await ctx.prisma.outreachDraft.update({ where: { id: params.draftId }, data: { status: 'DRAFT' } });
      }
      throw err;
    }
    return { ...prepared, approvalId: approval.id, send };
  },
};

// Paquete correo · descartar un borrador. Confirmar la tarjeta lo deja REJECTED y anula sus
// aprobaciones vivas (RULE-011: no puede quedar una aprobación que lo envíe luego). Nunca se borra
// de la base ni se descarta lo que ya salió, se está enviando o espera en la cola: eso se ve o se
// cancela en Comunicaciones.
const discardEmailDraftSchema = z.object({ draftId: z.string().uuid() });
const NOT_DISCARDABLE = ['SUPERSEDED', 'REJECTED'] as const;

type DiscardDb = Pick<PrismaService, 'outreachDraft' | 'communicationEvent' | 'queuedSend'>;

async function discardableDraftOrThrow(db: DiscardDb, draftId: string) {
  const draft = await db.outreachDraft.findUnique({
    where: { id: draftId },
    include: { recipientChannel: true, companyTarget: { include: { company: true } }, jobOpportunity: { include: { company: true } } },
  });
  if (!draft) throw new NotFoundException('draft not found');
  if ((NOT_DISCARDABLE as readonly string[]).includes(draft.status)) {
    throw new BadRequestException(`this draft is ${draft.status}: there is nothing to discard (use the current version from list_communications)`);
  }
  if ((await db.communicationEvent.count({ where: { draftId, OR: DELIVERED } })) > 0) {
    throw new ConflictException('this email was already sent (or is being sent): it cannot be discarded');
  }
  const queued = await db.queuedSend.findUnique({ where: { draftId } });
  if (queued && (queued.status === 'QUEUED' || queued.status === 'UNKNOWN_OUTCOME')) {
    throw new ConflictException('this email is in the send queue: only the person can cancel it, in Communications');
  }
  return draft;
}

const discardEmailDraft: ProposalAction<z.infer<typeof discardEmailDraftSchema>> = {
  schema: discardEmailDraftSchema,
  async prepare(params, ctx) {
    const d = await discardableDraftOrThrow(ctx.prisma, params.draftId);
    const company = d.companyTarget?.company.name ?? d.jobOpportunity?.company.name ?? 'sin empresa';
    return {
      summary: `Descartar el borrador a «${clip(oneLine(company), 120)}» (${oneLine(d.recipientChannel.value)}) · Asunto: ${clip(oneLine(d.subject), 160)}. No se enviará; queda en el historial como descartado.`,
      risk: 'destructive',
    };
  },
  async execute(params, ctx) {
    // La comprobación va DENTRO de la transacción: no queda ventana entre «no se ha enviado ni está en cola» y el descarte.
    await ctx.prisma.$transaction(async (tx) => {
      await discardableDraftOrThrow(tx, params.draftId);
      const { count } = await tx.outreachDraft.updateMany({
        where: { id: params.draftId, status: { notIn: [...NOT_DISCARDABLE] } },
        data: { status: 'REJECTED' },
      });
      if (count === 0) throw new ConflictException('the draft changed meanwhile: list the emails again');
      await tx.outreachApproval.updateMany({ where: { draftId: params.draftId, usedAt: null }, data: { usedAt: new Date() } });
    });
    return { discarded: true, draftId: params.draftId };
  },
};

const cancelPlanSchema = z.object({ planId: z.string().uuid() });
type CancelPlanParams = z.infer<typeof cancelPlanSchema>;
const LIVE_PLAN = ['PROPOSED', 'APPROVED', 'RUNNING'];

// El asistente propone cancelar un plan; solo la persona lo confirma en la tarjeta.
const cancelPlan: ProposalAction<CancelPlanParams> = {
  schema: cancelPlanSchema,
  async prepare(params, ctx) {
    const plan = await ctx.prisma.agentPlan.findUnique({ where: { id: params.planId }, include: { steps: { select: { status: true } } } });
    if (!plan) throw new NotFoundException('plan no encontrado');
    if (!LIVE_PLAN.includes(plan.status)) throw new BadRequestException(`el plan está ${plan.status}: ya no se puede cancelar`);
    const running = plan.steps.filter((s) => s.status === 'RUNNING').length;
    const pending = plan.steps.filter((s) => ['PENDING', 'QUEUED'].includes(s.status)).length;
    return {
      summary: `Cancelar el plan «${clip(plan.title, 120)}»: ${running} ${running === 1 ? 'paso en marcha se detiene' : 'pasos en marcha se detienen'} al instante y ${pending} pendientes no se harán (no se deshace lo ya hecho)`,
      // 'write': la tarjeta de la web reserva «destructive» para borrados irreversibles.
      risk: 'write',
    };
  },
  async execute(params, ctx) {
    if (!ctx.plans) throw new BadRequestException('cancelar planes no está disponible');
    await ctx.plans.cancel(params.planId);
    return { cancelled: true };
  },
};

export const PROPOSAL_ACTIONS = {
  // Planes con subagentes: cancelar uno en curso (solo lo propone el chat/plugin).
  cancel_plan: cancelPlan,
  review_fact: reviewFact,
  delete_fact: deleteFact,
  delete_resume: deleteResume,
  resume_version: resumeVersion,
  // B2: correo de candidatura (solo lo propone el chat/plugin; el agente autónomo no lo sugiere).
  application_email: applicationEmail,
  // S4: correo a un prospecto (solo lo propone el chat/plugin; el agente autónomo no lo sugiere).
  outreach_email: outreachEmail,
  // Paquete correo: descartar un borrador que no ha salido (solo lo propone el chat/plugin).
  discard_email_draft: discardEmailDraft,
  // Solo lo que el agente autónomo puede sugerir hoy.
  create_company_target: createCompanyTarget,
  enrich_company: enrichCompany,
  trigger_search: triggerSearch,
  run_osm_search: runOsmSearch,
} as const;

export type ProposalActionName = keyof typeof PROPOSAL_ACTIONS;

export const PROPOSAL_ACTION_NAMES = Object.keys(PROPOSAL_ACTIONS) as [ProposalActionName, ...ProposalActionName[]];

export function proposalAction(name: string): ProposalAction<unknown> | undefined {
  return (PROPOSAL_ACTIONS as Record<string, ProposalAction<unknown>>)[name];
}
