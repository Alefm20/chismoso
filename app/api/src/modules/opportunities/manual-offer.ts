import { createHash } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client.js';

// Fuente de las ofertas pegadas o adjuntas por la persona (B3a, DEC-105).
// La siembra la migración b3a_offers_research; el servicio la recrea si falta.
export const MANUAL_SOURCE_NAME = 'Añadida a mano';

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

// Definición de la fuente: la usa el upsert del servicio (la migración
// b3a_offers_research la siembra con los mismos valores).
export const MANUAL_SOURCE_DEFINITION = {
  name: MANUAL_SOURCE_NAME,
  path: 'PORTAL',
  access: 'MANUAL',
  executor: 'AGENT',
  allowedTriggers: ['MANUAL', 'AGENT'],
  purposes: [],
  termsNotes: 'Ofertas que la persona pega o adjunta en el asistente. No se consulta ningún sitio.',
} as const satisfies Prisma.JobSourceCreateInput;

// Hash sha256 del texto normalizado (minúsculas, espacios colapsados) de
// título + descripción (sin la empresa: «Acme» y «Acme S.L.» son el mismo
// anuncio): dos pegados del mismo anuncio coinciden.
export function manualOfferHash(o: { title: string; description: string }): string {
  const text = [o.title, o.description].map(normalize).join('\n');
  return createHash('sha256').update(text).digest('hex');
}

// JobOpportunity.originalUrl es NOT NULL y forma parte de la clave única
// (companyId, originalUrl). Una oferta sin URL guarda esta URL sintética
// estable: así el dedupe por contenido es una búsqueda por originalUrl.
export function manualOfferUrl(hash: string): string {
  return `manual:${hash}`;
}
