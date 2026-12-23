import { z } from 'zod';
import {
  DEFAULT_EMAIL_TEMPLATE,
  renderEmail,
  safeHttpUrl,
  type EmailRenderOutput,
  type EmailSignature,
} from '../email-templates/index.js';

// Datos personales (REQ-044): identidad y enlaces profesionales de la persona.
export const PERSONAL_TEXT_FIELDS = ['fullName', 'headline', 'email', 'phone', 'location'] as const;
export const PERSONAL_URL_FIELDS = ['portfolioUrl', 'linkedinUrl', 'githubUrl', 'websiteUrl', 'bookingUrl'] as const;
const MAX_URL = 300;

// Vacío (o solo espacios) = sin dato.
const blankToNull = (v: unknown) => (v === undefined ? null : typeof v === 'string' ? v.trim() || null : v);

const text = (max: number) => z.preprocess(blankToNull, z.string().max(max).nullable());

const httpUrl = z.preprocess(
  blankToNull,
  z
    .string()
    .max(MAX_URL)
    .nullable()
    .transform((v, ctx) => {
      if (v === null) return null;
      const safe = safeHttpUrl(v);
      if (!safe || safe.length > MAX_URL) {
        ctx.addIssue({ code: 'custom', message: 'must be an http(s) URL' });
        return z.NEVER;
      }
      return safe;
    }),
);

export const personalProfileSchema = z
  .object({
    fullName: text(120),
    headline: text(160),
    email: z.preprocess(blankToNull, z.string().max(254).email().nullable()),
    phone: text(40),
    location: text(120),
    portfolioUrl: httpUrl,
    linkedinUrl: httpUrl,
    githubUrl: httpUrl,
    websiteUrl: httpUrl,
    bookingUrl: httpUrl,
  })
  .strict();
export type PersonalProfileInput = z.infer<typeof personalProfileSchema>;

export interface ResumeHeaderLike {
  name?: string;
  title?: string;
  email?: string;
  phone?: string;
  links?: { label: string; url: string }[];
}

// Clasifica los enlaces de la cabecera del CV (mismo criterio que
// signatureFromHeader en communications/draft-snapshot.service.ts).
function classifyLinks(links: { label: string; url: string }[]) {
  const valid = links
    .map((l) => ({ label: l.label ?? '', url: safeHttpUrl(l.url ?? '') }))
    .filter((l): l is { label: string; url: string } => l.url !== null);
  const used = new Set<number>();
  const pick = (test: (l: { label: string; url: string }) => boolean) => {
    const i = valid.findIndex((l, idx) => !used.has(idx) && test(l));
    if (i === -1) return null;
    used.add(i);
    return valid[i].url;
  };
  const linkedinUrl = pick((l) => /linkedin/i.test(l.label) || /linkedin\./i.test(l.url));
  const githubUrl = pick((l) => /github/i.test(l.label) || /github\./i.test(l.url));
  const bookingUrl = pick((l) => /agenda|cita|booking|calendly|reuni/i.test(l.label) || /calendly\.com|cal\.com/i.test(l.url));
  const portfolioUrl = pick((l) => /portfolio|portafolio/i.test(l.label));
  const websiteUrl = pick((l) => /web|sitio|personal|blog/i.test(l.label));
  // Como en la firma actual: sin portafolio explícito, el primer enlace restante.
  return { linkedinUrl, githubUrl, bookingUrl, portfolioUrl: portfolioUrl ?? (websiteUrl ? null : pick(() => true)), websiteUrl };
}

const orNull = (s: string | undefined | null) => (typeof s === 'string' && s.trim() ? s.trim() : null);

// Propuesta para el formulario (no se guarda): cabecera del CV maestro y, si
// faltan, teléfono/correo de las preferencias.
export function prefillPersonal(
  header: ResumeHeaderLike | null | undefined,
  preferences: { phone?: string; email?: string } | null | undefined,
): PersonalPrefill {
  const links = classifyLinks(header?.links ?? []);
  const fromPrefs = {
    email: orNull(header?.email) ? null : orNull(preferences?.email),
    phone: orNull(header?.phone) ? null : orNull(preferences?.phone),
  };
  return {
    fullName: orNull(header?.name),
    headline: orNull(header?.title),
    email: orNull(header?.email) ?? orNull(preferences?.email),
    phone: orNull(header?.phone) ?? orNull(preferences?.phone),
    location: null,
    portfolioUrl: links.portfolioUrl,
    linkedinUrl: links.linkedinUrl,
    githubUrl: links.githubUrl,
    websiteUrl: links.websiteUrl,
    bookingUrl: links.bookingUrl,
    // Para el formulario: sin CV maestro, «Rellenar desde el CV» se desactiva con motivo.
    source: { resumeMaster: !!orNull(header?.name), preferences: fromPrefs.email !== null || fromPrefs.phone !== null },
  };
}

export type PersonalPrefill = PersonalProfileInput & { source: { resumeMaster: boolean; preferences: boolean } };

export type PersonalView = PersonalProfileInput & { updatedAt: Date | null };

// Contrato de GET/PUT: siempre los 10 campos y updatedAt (null si no hay registro).
export function personalView(row: (PersonalProfileInput & { updatedAt: Date }) | null): PersonalView {
  const fields = [...PERSONAL_TEXT_FIELDS, ...PERSONAL_URL_FIELDS];
  return {
    ...(Object.fromEntries(fields.map((k) => [k, row?.[k] ?? null])) as PersonalProfileInput),
    updatedAt: row?.updatedAt ?? null,
  };
}

const u = (v: string | null) => v ?? undefined;

// Mapeo ÚNICO de datos personales -> firma: lo usan el envío (DraftSnapshotService.signature)
// y la vista previa, para que lo que se ve sea lo que se envía. Sin nombre no hay firma (null).
export function signatureFromPersonal(p: PersonalProfileInput): EmailSignature | null {
  if (!p.fullName) return null;
  return {
    fullName: p.fullName,
    targetRole: u(p.headline),
    phone: u(p.phone),
    email: u(p.email),
    linkedin: u(p.linkedinUrl),
    portfolio: u(p.portfolioUrl ?? p.websiteUrl),
  };
}

export const PREVIEW_BODY = [
  'Hola,',
  'Este es un ejemplo de cómo se verá el pie de tus correos con estos datos.',
  'Un saludo,',
];

// Vista previa del pie con la plantilla por defecto: no escribe nada. El marcador
// «Tu nombre» existe solo aquí (el envío sin nombre recurre al CV).
export function renderPersonalPreview(p: PersonalProfileInput): EmailRenderOutput {
  return renderEmail(DEFAULT_EMAIL_TEMPLATE, { bodyText: PREVIEW_BODY, signature: signatureFromPersonal({ ...p, fullName: p.fullName ?? 'Tu nombre' })! });
}

// Solo documentación OpenAPI de las respuestas (el contrato que consume el dashboard).
const nullableString = z.string().nullable();
const personalFieldsDoc = Object.fromEntries(
  [...PERSONAL_TEXT_FIELDS, ...PERSONAL_URL_FIELDS].map((k) => [k, nullableString]),
) as Record<(typeof PERSONAL_TEXT_FIELDS)[number] | (typeof PERSONAL_URL_FIELDS)[number], typeof nullableString>;
export const personalViewDocSchema = z.object({ ...personalFieldsDoc, updatedAt: z.string().datetime().nullable() });
export const personalPrefillDocSchema = z.object({
  ...personalFieldsDoc,
  source: z.object({ resumeMaster: z.boolean(), preferences: z.boolean() }),
});
export const personalPreviewDocSchema = z.object({ html: z.string(), text: z.string() });
