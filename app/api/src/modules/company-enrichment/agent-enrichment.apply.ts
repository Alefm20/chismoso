import { z } from 'zod';
import { httpUrlSchema } from '../companies/companies.schemas.js';
import type { AgentContact, AgentFieldKey, ParsedAgentEnrichment } from './agent-enrichment.prompt.js';
import { AGENT_FIELD_KEYS } from './agent-enrichment.prompt.js';
import { normalizeUrl } from '../company-targets/url.js';

// M1: las funciones trabajan sobre la salida ya validada (post-parse).
type AgentEnrichmentOutput = ParsedAgentEnrichment;

// Funciones puras: el servicio (S2) las aplica con Prisma y auditoría.

// Fuente única en company-targets (R1): se reexporta para los consumidores existentes.
export { normalizeUrl };

export interface Discarded {
  kind: 'field' | 'technology' | 'contact' | 'hiringSignal' | 'evidence' | 'research' | 'websiteFound';
  key: string;
  url: string;
  reason: string;
}

/**
 * Solo pasan los datos cuya fuente el agente consultó. `fetchedUrls`: páginas
 * leídas (WebFetch). `searchUrls`: resultados de WebSearch no leídos; lo que
 * solo se respalda con ellos se degrada a INFERENCE (nunca sustituye un valor
 * existente, solo rellena vacíos).
 */
export function filterByVisitedUrls(
  output: AgentEnrichmentOutput,
  fetchedUrls: string[],
  searchUrls: string[] = [],
): { output: AgentEnrichmentOutput; discarded: Discarded[] } {
  const set = (urls: string[]) => new Set(urls.map(normalizeUrl).filter((u): u is string => !!u));
  const fetched = set(fetchedUrls);
  const searched = set(searchUrls);
  const discarded: Discarded[] = [];
  const source = (url: string): 'fetched' | 'search' | null => {
    const n = normalizeUrl(url);
    if (n && fetched.has(n)) return 'fetched';
    if (n && searched.has(n)) return 'search';
    return null;
  };
  const ok = (url: string, kind: Discarded['kind'], key: string) => {
    if (source(url)) return true;
    discarded.push({ kind, key, url, reason: 'fuente no visitada por el agente' });
    return false;
  };
  const degrade = <T extends { type: 'FACT' | 'INFERENCE' }>(item: T, url: string): T =>
    source(url) === 'search' ? { ...item, type: 'INFERENCE' } : item;
  const fields: AgentEnrichmentOutput['fields'] = {};
  for (const k of AGENT_FIELD_KEYS) {
    const f = output.fields?.[k];
    if (f && ok(f.sourceUrl, 'field', k)) fields[k] = degrade(f, f.sourceUrl);
  }
  // I2: la web encontrada también tiene que haberse visitado.
  const websiteFound = output.websiteFound && ok(output.websiteFound, 'websiteFound', 'websiteFound') ? output.websiteFound : output.websiteFound === undefined ? undefined : null;
  const evidence = output.evidence?.filter((e) => ok(e.url, 'evidence', e.url)).map((e) => degrade(e, e.url));
  // I1: investigación sin evidencia visitada no se aplica; DEMONSTRATED exige alguna FACT.
  let research = output.research;
  if (research && !evidence?.length) {
    discarded.push({ kind: 'research', key: 'research', url: '', reason: 'research sin evidencia visitada que lo respalde' });
    research = undefined;
  } else if (research?.needKind === 'DEMONSTRATED' && !evidence?.some((e) => e.type === 'FACT')) {
    research = { ...research, needKind: 'INFERRED' };
  }
  // R1: cada motivo solo cita páginas visitadas.
  if (research?.scoreRationale) {
    const rationale: NonNullable<typeof research.scoreRationale> = {};
    for (const [k, entry] of Object.entries(research.scoreRationale) as [keyof typeof rationale, NonNullable<(typeof rationale)[keyof typeof rationale]>][]) {
      if (!entry) continue;
      rationale[k] = { ...entry, evidenceUrls: entry.evidenceUrls.filter((u) => ok(u, 'research', `scoreRationale.${k}`)) };
    }
    research = { ...research, scoreRationale: rationale };
  }
  return {
    output: {
      ...output,
      websiteFound,
      fields,
      technologies: output.technologies?.filter((t) => ok(t.sourceUrl, 'technology', t.name)),
      contacts: output.contacts?.filter((c) => ok(c.sourceUrl, 'contact', c.value)),
      hiringSignals: output.hiringSignals?.filter((h) => ok(h.url, 'hiringSignal', h.url)),
      evidence,
      research,
    },
    discarded,
  };
}

export type CurrentCompany = Partial<Record<AgentFieldKey, string | null>> & { technologies?: string[] };
export type AgentCompanyPatch = Partial<Record<AgentFieldKey, string>> & { technologies?: string[] };
export interface AgentChange {
  field: AgentFieldKey | 'technologies';
  before: string | string[] | null;
  after: string | string[];
  sourceUrl: string | null;
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
// Texto descriptivo: el más largo (normalizado) se considera más rico.
const RICHER_TEXT: AgentFieldKey[] = ['description', 'industry', 'address'];
// Identificadores: solo se rellenan si faltan o el actual es inválido; nunca se "mejoran".
const IDENTIFIERS: AgentFieldKey[] = ['phone', 'website', 'linkedinUrl'];

function isValidIdentifier(field: AgentFieldKey, value: string): boolean {
  if (field === 'phone') return (value.match(/\d/g) ?? []).length >= 6;
  return normalizeUrl(value) !== null && /^https?:\/\//i.test(value);
}

// I3: website y linkedinUrl siempre http(s) válidas; LinkedIn solo páginas de empresa.
function urlFieldProblem(field: AgentFieldKey, value: string): string | null {
  if (field !== 'website' && field !== 'linkedinUrl') return null;
  if (!httpUrlSchema.safeParse(value).success || !/^https?:\/\//i.test(value)) return 'URL no válida (solo http/https)';
  if (field === 'linkedinUrl') {
    const u = new URL(value);
    const host = u.hostname.toLowerCase();
    if (!(host === 'linkedin.com' || host.endsWith('.linkedin.com')) || !/^\/company\/[^/]+/i.test(u.pathname)) {
      return 'LinkedIn solo admite páginas de empresa (linkedin.com/company/…)';
    }
  }
  return null;
}

/**
 * Criterio por campo:
 * - Actual vacío -> se rellena (FACT o INFERENCE).
 * - description/industry/address: se sustituye solo con FACT, distinto tras
 *   normalizar y con longitud normalizada mayor.
 * - phone/website/linkedinUrl: se sustituye solo si el actual es inválido y el nuevo es FACT.
 * - Resto (size, city): no se sustituye un valor existente.
 * - technologies: unión sin duplicar (case-insensitive), conserva las actuales.
 */
export function planAgentCompanyPatch(
  current: CurrentCompany,
  output: AgentEnrichmentOutput,
): { patch: AgentCompanyPatch; changes: AgentChange[]; discarded: Discarded[] } {
  const patch: AgentCompanyPatch = {};
  const changes: AgentChange[] = [];
  const discarded: Discarded[] = [];
  for (const k of AGENT_FIELD_KEYS) {
    const f = output.fields?.[k];
    if (!f) continue;
    const problem = urlFieldProblem(k, f.value);
    if (problem) {
      discarded.push({ kind: 'field', key: k, url: f.sourceUrl, reason: problem });
      continue;
    }
    const before = current[k]?.trim() ? current[k]! : null;
    let take = false;
    if (!before) take = true;
    else if (f.type === 'FACT' && norm(f.value) !== norm(before)) {
      if (RICHER_TEXT.includes(k)) take = norm(f.value).length > norm(before).length;
      else if (IDENTIFIERS.includes(k)) take = !isValidIdentifier(k, before) && isValidIdentifier(k, f.value);
    }
    if (take) {
      patch[k] = f.value;
      changes.push({ field: k, before, after: f.value, sourceUrl: f.sourceUrl });
    }
  }
  const existing = current.technologies ?? [];
  const key = (t: string) => t.trim().toLowerCase();
  const seen = new Set(existing.map(key));
  const added: string[] = [];
  for (const t of output.technologies ?? []) {
    if (seen.has(key(t.name))) continue;
    seen.add(key(t.name));
    added.push(t.name);
  }
  if (added.length) {
    patch.technologies = [...existing, ...added];
    changes.push({ field: 'technologies', before: existing, after: patch.technologies, sourceUrl: null });
  }
  return { patch, changes, discarded };
}

// RULE-007: dedupe case-insensitive contra los existentes y entre sí (como apply() del servicio).
export function dedupeAgentContacts(existingValues: string[], contacts: AgentContact[]): AgentContact[] {
  const known = new Set(existingValues.map((v) => v.trim().toLowerCase()));
  const out: AgentContact[] = [];
  for (const c of contacts) {
    const key = c.value.trim().toLowerCase();
    if (known.has(key)) continue;
    known.add(key);
    out.push(c);
  }
  return out;
}

export interface ContactChannelData {
  type: 'EMAIL' | 'FORM' | 'OTHER';
  value: string;
  role?: string;
  sourceUrl: string;
}

const EMAIL = z.email();

// I4: tipo del agente -> ContactChannelType (como apply() del scraper: teléfono = OTHER 'Teléfono').
// Devuelve null si el valor no es válido para su tipo.
export function toContactChannel(c: AgentContact): ContactChannelData | null {
  const value = c.value.trim();
  const base = { value, sourceUrl: c.sourceUrl, ...(c.role ? { role: c.role } : {}) };
  switch (c.type) {
    case 'PHONE':
      return { ...base, type: 'OTHER', role: c.role || 'Teléfono' };
    case 'EMAIL':
      return EMAIL.safeParse(value).success ? { ...base, type: 'EMAIL' } : null;
    case 'FORM':
      return /^https?:\/\//i.test(value) && httpUrlSchema.safeParse(value).success ? { ...base, type: 'FORM' } : null;
    default:
      return { ...base, type: 'OTHER' };
  }
}
