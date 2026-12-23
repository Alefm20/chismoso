// Rúbrica de prospección (S3): seis criterios con su máximo; suman 100.
export const PROSPECT_SCORE_MAX = {
  services: 25,
  need: 25,
  economic: 15,
  contact: 10,
  external: 15,
  location: 10,
} as const;

export type ProspectCriterion = keyof typeof PROSPECT_SCORE_MAX;
export type ProspectScoreBreakdown = Record<ProspectCriterion, number>;

export const PROSPECT_CLASSIFICATIONS = [
  'Prioritario',
  'Interesante',
  'Potencial',
  'Baja',
] as const;
export type ProspectClassification = (typeof PROSPECT_CLASSIFICATIONS)[number];

export function prospectScoreTotal(breakdown: ProspectScoreBreakdown) {
  return (Object.keys(PROSPECT_SCORE_MAX) as ProspectCriterion[]).reduce(
    (sum, k) => sum + Math.min(breakdown[k], PROSPECT_SCORE_MAX[k]),
    0,
  );
}

export function classifyProspect(
  score: number | null | undefined,
): ProspectClassification | null {
  if (score === null || score === undefined) return null;
  if (score >= 85) return 'Prioritario';
  if (score >= 70) return 'Interesante';
  if (score >= 50) return 'Potencial';
  return 'Baja';
}

// ---------- R1 · Rúbrica anclada (P1) ----------
// Fuente única de los niveles: la cita el prompt del enriquecimiento y las skills.
export interface ProspectScoreLevel {
  points: number;
  description: string;
}
export type ProspectCriterionLevels =
  | { levels: readonly ProspectScoreLevel[] }
  | { computedByServer: true; description: string };

export const PROSPECT_SCORE_LEVELS: Record<ProspectCriterion, ProspectCriterionLevels> = {
  services: {
    levels: [
      { points: 0, description: 'no encaja con los servicios ofrecidos' },
      { points: 8, description: 'encaje parcial' },
      { points: 16, description: 'encaje claro' },
      { points: 25, description: 'encaje claro con un caso similar' },
    ],
  },
  need: {
    levels: [
      { points: 0, description: 'sin indicio de necesidad' },
      { points: 8, description: 'necesidad inferida por el sector' },
      { points: 16, description: 'necesidad demostrada (DEMONSTRATED) con 1 evidencia FACT' },
      { points: 25, description: 'necesidad demostrada (DEMONSTRATED) con varias evidencias FACT' },
    ],
  },
  economic: {
    levels: [
      { points: 0, description: 'sin indicios de capacidad económica' },
      { points: 5, description: 'negocio pequeño con una sede' },
      { points: 10, description: 'varias sedes o equipo visible' },
      { points: 15, description: 'varias sedes, sector con margen y actividad alta' },
    ],
  },
  external: {
    levels: [
      { points: 0, description: 'sin búsqueda de señales o sin datos' },
      { points: 5, description: 'actividad reciente en redes o reseñas' },
      { points: 10, description: 'apertura, expansión o noticias' },
      { points: 15, description: 'vacantes activas y expansión' },
    ],
  },
  contact: {
    computedByServer: true,
    description: 'lo calcula el servidor: correo con fuente 10, formulario 7, solo teléfono u otro canal 5, ninguno 0',
  },
  location: {
    computedByServer: true,
    description: 'lo calcula el servidor desde la zona (metroArea): CDMX 10, ZM 7, REMOTE 4, otra 2; sin zona, el valor propuesto acotado a 5',
  },
};

// Niveles de need con 16+ que exigen DEMONSTRATED: INFERRED se acota aquí.
export const INFERRED_NEED_MAX = 12;
export const UNKNOWN_LOCATION_MAX = 5;

// ---------- R1 · Criterios objetivos (P2) ----------

export function objectiveLocationScore(metroArea: string | null | undefined): number | null {
  const v = metroArea?.trim().toUpperCase();
  if (!v) return null;
  if (v === 'CDMX') return 10;
  if (v === 'ZM') return 7;
  if (v === 'REMOTE') return 4;
  return 2;
}

export interface ScoredContact {
  type: string;
  sourceUrl?: string | null;
}

// Solo cuentan los contactos con fuente. Teléfono/WhatsApp se guardan como OTHER.
export function objectiveContactScore(contacts: ScoredContact[]): number {
  const types = new Set(contacts.filter((c) => !!c.sourceUrl).map((c) => c.type));
  if (types.has('EMAIL')) return 10;
  if (types.has('FORM')) return 7;
  if (types.size > 0) return 5;
  return 0;
}

export function capNeed(need: number, needKind: string | null | undefined): number {
  return needKind === 'INFERRED' ? Math.min(need, INFERRED_NEED_MAX) : need;
}

export interface NormalizeContext {
  metroArea?: string | null;
  needKind?: string | null;
  contacts: ScoredContact[];
}

function contactLabel(contacts: ScoredContact[]) {
  const score = objectiveContactScore(contacts);
  return score === 10
    ? 'correo con fuente'
    : score === 7
      ? 'formulario con fuente'
      : score === 5
        ? 'solo teléfono u otro canal con fuente'
        : 'sin contactos con fuente';
}

/**
 * Prevalece el cálculo del servidor para contact y location, y need INFERRED
 * se acota a 12. Devuelve el desglose normalizado, el original del modelo y,
 * por criterio cambiado, el motivo del servidor (con el valor del modelo).
 */
export function normalizeBreakdown(
  breakdown: ProspectScoreBreakdown,
  ctx: NormalizeContext,
): {
  breakdown: ProspectScoreBreakdown;
  model: ProspectScoreBreakdown;
  serverReasons: Partial<Record<ProspectCriterion, string>>;
} {
  const out = { ...breakdown };
  const serverReasons: Partial<Record<ProspectCriterion, string>> = {};
  const set = (k: ProspectCriterion, value: number, why: string) => {
    out[k] = value;
    if (value !== breakdown[k]) serverReasons[k] = `${why} (el modelo dio ${breakdown[k]})`;
  };
  set('contact', objectiveContactScore(ctx.contacts), `calculado por el servidor: ${contactLabel(ctx.contacts)}`);
  const loc = objectiveLocationScore(ctx.metroArea);
  if (loc === null)
    set('location', Math.min(breakdown.location, UNKNOWN_LOCATION_MAX), `sin zona: el servidor acota la ubicación a ${UNKNOWN_LOCATION_MAX}`);
  else set('location', loc, `calculado por el servidor: zona ${ctx.metroArea!.trim()}`);
  set('need', capNeed(breakdown.need, ctx.needKind), `necesidad inferida: el servidor la acota a ${INFERRED_NEED_MAX}`);
  return { breakdown: out, model: { ...breakdown }, serverReasons };
}

// ---------- R1 · Certeza derivada (P5) ----------

export type TargetCertainty = 'COMPANY_WITH_SIGNALS' | 'RELEVANT_NOT_CONFIRMED' | 'INSUFFICIENT_INFO';

// Solo sube desde INSUFFICIENT_INFO: nunca baja ni pisa lo que fijó la persona.
export function nextCertainty(
  current: TargetCertainty,
  ctx: { factEvidenceCount: number; needKind?: string | null; hasHiringSignals: boolean },
): TargetCertainty {
  if (current !== 'INSUFFICIENT_INFO' || ctx.factEvidenceCount < 2) return current;
  return ctx.needKind === 'DEMONSTRATED' || ctx.hasHiringSignals ? 'COMPANY_WITH_SIGNALS' : 'RELEVANT_NOT_CONFIRMED';
}

// ---------- R1 · Motivo por criterio (P3) ----------

export interface ScoreRationaleEntry {
  reason: string;
  evidenceUrls: string[];
  /** Solo si el servidor cambió el valor del modelo (contact, location, need). */
  serverReason?: string;
  modelValue?: number;
}
export type ScoreRationale = Partial<Record<ProspectCriterion, ScoreRationaleEntry>>;

export function buildScoreRationale(
  model: Partial<Record<ProspectCriterion, { reason: string; evidenceUrls?: string[] }>> | undefined,
  normalized: ReturnType<typeof normalizeBreakdown>,
): ScoreRationale | null {
  const out: ScoreRationale = {};
  for (const k of Object.keys(PROSPECT_SCORE_MAX) as ProspectCriterion[]) {
    const m = model?.[k];
    const server = normalized.serverReasons[k];
    if (!m && !server) continue;
    out[k] = {
      reason: m?.reason ?? server!,
      evidenceUrls: m?.evidenceUrls ?? [],
      ...(server ? { serverReason: server, modelValue: normalized.model[k] } : {}),
    };
  }
  return Object.keys(out).length ? out : null;
}
