import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { ApplicationPackageService } from '../applications/application-package.service.js';
import { ProfileService } from '../profile/profile.service.js';
import { signatureFromPersonal } from '../profile/personal-profile.js';
import { computeDraftHash } from '../drafts/draft-hash.js';
import { hasUnsubscribeLine, stripUnsubscribeLine } from './unsubscribe-line.js';
import { normalizeValue } from '../do-not-contact/do-not-contact.schemas.js';
import {
  emailTemplateHash,
  emailTemplateVersion,
  isEmailTemplateKey,
  renderEmail,
  renderedEmailHash,
  type EmailSignature,
  type EmailTemplateKey,
} from '../email-templates/index.js';
import type { MimeAttachment } from './mime.js';

// Un adjunto del borrador que apunta a un artefacto de la candidatura se escribe
// `artifact:<id>` dentro de `attachments` (así entra en el hash de siempre y el
// verificador del Gmail MCP, que rechaza cualquier adjunto, lo sigue rechazando).
export const ARTIFACT_REF_PREFIX = 'artifact:';
export const artifactRef = (id: string) => `${ARTIFACT_REF_PREFIX}${id}`;
export const artifactIdsOf = (attachments: string[]) =>
  attachments.filter((a) => a.startsWith(ARTIFACT_REF_PREFIX)).map((a) => a.slice(ARTIFACT_REF_PREFIX.length));

export interface ApprovedAttachment {
  artifactId: string;
  sha256: string;
  filename: string;
}

export interface DraftSnapshot {
  // Lo que cubre la aprobación: asunto, texto, plantilla@versión, render y sha del adjunto.
  approvalHash: string;
  // Lo que sale por el proveedor (re-renderizado ahora, no lo guardado).
  mail: { body: string; html?: string; mimeAttachments?: MimeAttachment[]; attachments: string[] };
  approvedAttachments: ApprovedAttachment[];
  // Dirección normalizada que cubre este hash (S10); la aprobación la guarda.
  recipientAddress: string;
  applicationId?: string;
}

// Cualquier fallo al rehacer lo aprobado (plantilla que ya no existe, PDF alterado,
// firma que ya no se puede construir…) bloquea el envío como `content_changed`.
export class SnapshotError extends Error {}

interface DraftLike {
  id: string;
  subject: string;
  body: string;
  recipientChannelId: string;
  // Si ya viene cargado se usa su valor; si no, se lee el canal.
  recipientChannel?: { value: string };
  attachments: string[];
  templateKey?: string | null;
  templateVersion?: number | null;
  unsubscribeLine?: string | null;
  jobOpportunityId?: string | null;
}

const clean = (s: string) => s.replace(/[\r\n\t]+/g, ' ').trim();
// Solo letras (sin tildes), números y guion bajo: el nombre va en una cabecera MIME.
const part = (s: string) =>
  clean(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);

// Palabras que no identifican a la empresa ni al puesto (formas societarias y conectores).
const FILLER = new Set([
  'a', 'al', 'con', 'de', 'del', 'el', 'en', 'la', 'las', 'lo', 'los', 'para', 'por', 'sin', 'un', 'una', 'y', 'e', 'o',
  'of', 'the', 'and', 'for', 'at', 'in', 'to', 'with',
  'sl', 'slu', 'sa', 'sas', 'srl', 'inc', 'ltd', 'llc', 'gmbh', 'corp', 'cia', 'ag', 'bv',
]);
const MAX_FILENAME = 60;

// Palabras significativas (sin tildes ni símbolos), como máximo `max`.
function significantWords(s: string, max: number): string[] {
  // «S.L.» -> «SL» para que la forma societaria se reconozca como relleno.
  const words = part(s.replace(/(?<=\b\p{L})\.(?=\p{L}\b)/gu, '')).split('_').filter(Boolean);
  const kept = words.filter((w) => !FILLER.has(w.toLowerCase()));
  return (kept.length ? kept : words).slice(0, max);
}

// S9: `CV_<Nombre>_<Apellido>_<Empresa>_<Puesto>.pdf`, corto y ASCII (máx. 60 caracteres).
// Apellido: el último token del nombre (con 4 o más, el penúltimo: «Ana María Pérez García»
// -> Pérez). Empresa: hasta 2 palabras significativas; puesto: hasta 3. Si aún se pasa,
// se recorta primero el puesto, luego la empresa y, como último recurso, el texto.
export function attachmentFilename(name: string, company: string, role: string): string {
  const tokens = clean(name).split(/\s+/).filter(Boolean);
  const person = tokens.length <= 1 ? tokens : [tokens[0], tokens.length >= 4 ? tokens[tokens.length - 2] : tokens[tokens.length - 1]];
  // S13: nombre propio. Si el perfil lo guarda todo en mayúsculas (o minúsculas) se normaliza a
  // «Alejandro»; los nombres con mayúsculas mixtas («McDonald») se respetan.
  const properCase = (w: string) => (w === w.toUpperCase() || w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w);
  const who = person.flatMap((t) => part(t).split('_')).filter(Boolean).map(properCase);
  const org = significantWords(company, 2);
  const job = significantWords(role, 3);
  const build = () => `CV_${[...who, ...org, ...job].join('_')}.pdf`;
  while (build().length > MAX_FILENAME && job.length > 1) job.pop();
  while (build().length > MAX_FILENAME && org.length > 1) org.pop();
  if (who.length + org.length + job.length === 0) return 'CV_Candidatura.pdf';
  const full = build();
  if (full.length <= MAX_FILENAME) return full;
  return `${full.slice(0, MAX_FILENAME - '.pdf'.length).replace(/_+$/, '')}.pdf`;
}

// Firma = SOLO datos verificados: la cabecera del CV maestro (sus contactos se
// comprueban contra el CV subido y los datos confirmados al guardarlo). Nada inventado.
export function signatureFromHeader(header: {
  name: string;
  title?: string;
  email?: string;
  phone?: string;
  links?: { label: string; url: string }[];
}): EmailSignature {
  const links = header.links ?? [];
  const linkedin = links.find((l) => /linkedin/i.test(l.label) || /linkedin\./i.test(l.url));
  const portfolio = links.find((l) => l !== linkedin && /portfolio|portafolio|web|sitio|personal/i.test(l.label)) ?? links.find((l) => l !== linkedin);
  return {
    fullName: header.name,
    targetRole: header.title,
    phone: header.phone,
    email: header.email,
    linkedin: linkedin?.url,
    portfolio: portfolio?.url,
  };
}

@Injectable()
export class DraftSnapshotService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly packages: ApplicationPackageService,
    private readonly profile: ProfileService,
  ) {}

  // AC5: datos personales si tienen nombre; si no, cabecera del CV maestro; si no, error.
  async signature(): Promise<EmailSignature> {
    const personal = signatureFromPersonal(await this.profile.getPersonal());
    if (personal) return personal;
    const master = await this.profile.getResumeMaster();
    const header = (master?.content as { header?: Parameters<typeof signatureFromHeader>[0] } | null)?.header;
    if (!header?.name) throw new SnapshotError('no verified profile data for the signature');
    return signatureFromHeader(header);
  }

  // null = borrador clásico (sin plantilla ni artefacto): rige el hash de siempre.
  async build(draft: DraftLike, db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<DraftSnapshot | null> {
    const refs = artifactIdsOf(draft.attachments);
    if (!draft.templateKey && refs.length === 0) return null;
    if (refs.length > 1) throw new SnapshotError('only one attached artifact is supported');
    // S10: la aprobación cubre la DIRECCIÓN actual del canal, no solo su id.
    const channel = draft.recipientChannel ?? (await db.contactChannel.findUnique({ where: { id: draft.recipientChannelId } }));
    if (!channel) throw new SnapshotError('recipient channel not found');
    const recipientAddress = normalizeValue(channel.value, 'EMAIL');
    const baseHash = computeDraftHash({ body: draft.body, recipientChannelId: draft.recipientChannelId, attachments: draft.attachments, recipientAddress });
    const otherAttachments = draft.attachments.filter((a) => !a.startsWith(ARTIFACT_REF_PREFIX));
    const signature = await this.signature();

    let attachment: ApprovedAttachment | undefined;
    let mimeAttachments: MimeAttachment[] | undefined;
    let applicationId: string | undefined;
    if (refs.length === 1) {
      const art = await db.applicationArtifact.findUnique({ where: { id: refs[0] }, include: { application: true } });
      if (!art) throw new SnapshotError('attached artifact not found');
      if (art.kind !== 'CV_PDF' && art.kind !== 'CV_ATS_PDF') throw new SnapshotError('only a CV PDF can be attached');
      if (!draft.jobOpportunityId || art.application.jobOpportunityId !== draft.jobOpportunityId) {
        throw new SnapshotError('the attached artifact belongs to another application');
      }
      let bytes: Buffer;
      try {
        ({ bytes } = await this.packages.readArtifactBytes(art.applicationId, art.id));
      } catch (err) {
        throw new SnapshotError(`attached artifact unreadable: ${(err as Error).message}`);
      }
      const offer = await db.jobOpportunity.findUnique({ where: { id: draft.jobOpportunityId }, include: { company: true } });
      const filename = attachmentFilename(signature.fullName, offer?.company?.name ?? '', offer?.title ?? '');
      attachment = { artifactId: art.id, sha256: createHash('sha256').update(bytes).digest('hex'), filename };
      mimeAttachments = [{ filename, contentType: 'application/pdf', content: bytes }];
      applicationId = art.applicationId;
    }

    let html: string | undefined;
    let body = draft.body;
    let template: { key: string; version: number; hash: string; rendered: string } | null = null;
    if (draft.templateKey) {
      if (!isEmailTemplateKey(draft.templateKey)) throw new SnapshotError('unknown email template');
      const key: EmailTemplateKey = draft.templateKey;
      if (draft.templateVersion !== emailTemplateVersion(key)) throw new SnapshotError('email template version changed');
      // S8: la línea de baja sale del cuerpo y va al pie pequeño del render (y al final del texto).
      const baja = draft.unsubscribeLine && hasUnsubscribeLine(draft.body, draft.unsubscribeLine) ? draft.unsubscribeLine.trim() : undefined;
      const offer = draft.jobOpportunityId
        ? await db.jobOpportunity.findUnique({ where: { id: draft.jobOpportunityId }, include: { company: true } })
        : null;
      const rendered = renderEmail(key, {
        bodyText: (baja ? stripUnsubscribeLine(draft.body, baja) : draft.body).replace(/\r\n?/g, '\n').split(/\n{2,}/),
        signature,
        attachmentName: attachment?.filename,
        unsubscribeLine: baja,
        context: offer ? { label: 'Candidatura', jobTitle: offer.title, companyName: offer.company?.name, subject: draft.subject } : { subject: draft.subject },
      });
      html = rendered.html;
      body = rendered.text;
      template = { key, version: emailTemplateVersion(key), hash: emailTemplateHash(key), rendered: renderedEmailHash(rendered.html, rendered.text) };
    }

    const approvalHash = createHash('sha256')
      .update(JSON.stringify({ v: 2, base: baseHash, subject: draft.subject, template, attachment: attachment ?? null }))
      .digest('hex');
    return {
      approvalHash,
      mail: { body, html, mimeAttachments, attachments: otherAttachments },
      approvedAttachments: attachment ? [attachment] : [],
      recipientAddress,
      applicationId,
    };
  }
}
