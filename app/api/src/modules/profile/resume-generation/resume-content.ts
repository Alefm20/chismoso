import { z } from 'zod';

// Cabecera del CV y control de los datos de contacto.
const line = (max = 200) => z.string().trim().min(1).max(max);

// Dirección web, con o sin https://. Nada de otros esquemas (javascript:, file:…).
const webUrl = line(300).regex(/^(https?:\/\/)?[\w-]+(\.[\w-]+)+([/?#]\S*)?$/i, 'must be a web address');

export const resumeHeaderSchema = z
  .object({
    name: line(120),
    title: line(160),
    email: z.string().trim().email().max(160),
    phone: line(40).optional(),
    location: line(120).optional(),
    links: z.array(z.object({ label: line(40), url: webUrl }).strict()).max(6).default([]),
  })
  .strict();

export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bareUrl = (s: string) => fold(s).replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');

// El valor completo aparece, sin ser un trozo de otro más largo
// («Forcelled» no cuenta si el CV dice «Forcelledo»).
const appears = (haystack: string, value: string, boundary: string) =>
  new RegExp(`(?<![${boundary}])${escapeRegExp(value)}(?![${boundary}])`).test(haystack);

/**
 * Datos de contacto que no salen de ninguna fuente fiable (texto del CV o datos
 * verificados por la persona). Un dato mal copiado en un CV es irrecuperable.
 */
export function findUnverifiedContacts({ header }: { header: z.infer<typeof resumeHeaderSchema> }, sources: string[]): string[] {
  const texts = sources.map(fold);
  const urlTexts = texts.map((t) => t.replace(/https?:\/\//g, '').replace(/www\./g, ''));
  const phones = sources.flatMap((s) => s.match(/\+?\d[\d ().-]{5,}\d/g) ?? []).map((p) => p.replace(/\D/g, ''));
  const { name, email, phone, links } = header;
  const missing: string[] = [];

  if (!texts.some((t) => appears(t, fold(name), 'a-z0-9'))) missing.push(`name: ${name}`);
  if (!texts.some((t) => appears(t, fold(email), 'a-z0-9._+-'))) missing.push(`email: ${email}`);
  if (phone) {
    const digits = phone.replace(/\D/g, '');
    // Se admite omitir el prefijo del país, no recortar el número.
    if (digits.length < 7 || !phones.some((p) => p === digits || (p.endsWith(digits) && p.length - digits.length <= 3))) {
      missing.push(`phone: ${phone}`);
    }
  }
  for (const { url } of links) {
    if (!urlTexts.some((t) => appears(t, bareUrl(url), 'a-z0-9_-'))) missing.push(`link: ${url}`);
  }
  return missing;
}
