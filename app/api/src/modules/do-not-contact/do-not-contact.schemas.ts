import { z } from 'zod';

export const DO_NOT_CONTACT_KINDS = ['EMAIL', 'DOMAIN'] as const;
export const DO_NOT_CONTACT_REASONS = ['MANUAL', 'UNSUBSCRIBE', 'HARD_BOUNCE', 'GDPR_REQUEST'] as const;

const EMAIL_RE = /^[^\s@<>,;:]+@[^\s@<>,;:]+\.[^\s@<>,;:]+$/;
const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

// Quita «mailto:», «Nombre <x@y>» y el punto final; lo demás lo normaliza el servicio.
export function cleanValue(value: string): string {
  let v = value.trim();
  const angle = /<([^<>]*)>\s*$/.exec(v);
  if (angle) v = angle[1].trim();
  v = v.replace(/^mailto:/i, '').trim();
  return v.replace(/\.+$/, '');
}

export function inferKind(cleaned: string): (typeof DO_NOT_CONTACT_KINDS)[number] {
  return cleaned.includes('@') && !cleaned.startsWith('@') ? 'EMAIL' : 'DOMAIN';
}

// Única normalización (schema de entrada y servicio): limpia, minúsculas y,
// en dominios, sin «@» inicial ni «www.».
export function normalizeValue(value: string, kind: (typeof DO_NOT_CONTACT_KINDS)[number]): string {
  const v = cleanValue(value).toLowerCase();
  return kind === 'EMAIL' ? v : v.replace(/^@+/, '').replace(/^www\./, '');
}

export function isEmailShape(normalized: string): boolean {
  return EMAIL_RE.test(normalized);
}

export function isDomainShape(normalized: string): boolean {
  return DOMAIN_RE.test(normalized);
}

// DEC-101 (uso personal): el valor se guarda y se muestra completo; `note` es texto libre.
export const addDoNotContactSchema = z
  .object({
    value: z.string().trim().min(1).max(320),
    kind: z.enum(DO_NOT_CONTACT_KINDS).optional(),
    reason: z.enum(DO_NOT_CONTACT_REASONS),
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((input, ctx) => {
    const kind = input.kind ?? inferKind(cleanValue(input.value));
    const normalized = normalizeValue(input.value, kind);
    const valid = kind === 'EMAIL' ? isEmailShape(normalized) : isDomainShape(normalized);
    if (!valid) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: `value is not a valid ${kind.toLowerCase()}` });
      return;
    }
  });
export type AddDoNotContactInput = z.infer<typeof addDoNotContactSchema>;
