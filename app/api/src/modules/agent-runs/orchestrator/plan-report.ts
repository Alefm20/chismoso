import { z } from 'zod';

// Informe que devuelve cada subagente y decisión del coordinador (JSON en el texto final).
export const STEP_REPORT_STATUSES = ['DONE', 'DONE_WITH_CONCERNS', 'NEEDS_CONTEXT', 'BLOCKED'] as const;

// Claves de refs que entiende la proyección a la memoria (knowledge.projector PLAN_REF_TYPES).
export const REF_TYPES = ['CompanyTarget', 'Company', 'JobOpportunity', 'Application', 'SearchDefinition'] as const;
const REF_ALIASES: Record<string, (typeof REF_TYPES)[number]> = {
  company: 'Company', companies: 'Company',
  companytarget: 'CompanyTarget', companytargets: 'CompanyTarget', target: 'CompanyTarget', targets: 'CompanyTarget',
  opportunity: 'JobOpportunity', opportunities: 'JobOpportunity', job: 'JobOpportunity', jobs: 'JobOpportunity', jobopportunity: 'JobOpportunity', jobopportunities: 'JobOpportunity',
  application: 'Application', applications: 'Application',
  search: 'SearchDefinition', searches: 'SearchDefinition', searchdefinition: 'SearchDefinition', searchdefinitions: 'SearchDefinition',
};

// Variantes habituales → clave canónica (sin distinguir mayúsculas); el resto se descarta.
export function normalizeRefs(refs: Record<string, unknown>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(refs)) {
    const type = REF_ALIASES[key.toLowerCase()];
    if (!type || !Array.isArray(value)) continue;
    const ids = value.filter((v): v is string => typeof v === 'string');
    out[type] = [...new Set([...(out[type] ?? []), ...ids])];
  }
  return out;
}

export const stepReportSchema = z.object({
  status: z.enum(STEP_REPORT_STATUSES),
  summary: z.string().min(1).max(8000),
  findings: z.array(z.union([z.string(), z.record(z.string(), z.unknown())])).max(200).default([]),
  refs: z.record(z.string(), z.unknown()).default({}).transform(normalizeRefs),
  outOfScope: z.array(z.object({ tool: z.string().min(1), params: z.record(z.string(), z.unknown()).default({}), reason: z.string().default('') })).max(50).default([]),
});
export type StepReport = z.infer<typeof stepReportSchema>;

export const coordinatorSchema = z.object({
  decision: z.enum(['CONTINUE', 'RETRY_STEP', 'STOP']),
  stepOrder: z.number().int().positive().optional(),
  reason: z.string().max(8000).default(''),
  summary: z.string().max(8000).optional(),
});
export type CoordinatorDecision = z.infer<typeof coordinatorSchema>;

// Último JSON del texto: bloque ```json … ``` o, si no, el último objeto {...} equilibrado.
export function extractJson(text: string): unknown {
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1]);
  for (const body of fences.reverse()) {
    try {
      return JSON.parse(body);
    } catch {
      /* siguiente */
    }
  }
  for (let end = text.lastIndexOf('}'); end >= 0; end = text.lastIndexOf('}', end - 1)) {
    let depth = 0;
    for (let i = end; i >= 0; i--) {
      if (text[i] === '}') depth++;
      else if (text[i] === '{' && --depth === 0) {
        try {
          return JSON.parse(text.slice(i, end + 1));
        } catch {
          break;
        }
      }
    }
  }
  return undefined;
}

export function parseStepReport(text: string): { ok: true; report: StepReport } | { ok: false; error: string } {
  const json = extractJson(text);
  if (json === undefined) return { ok: false, error: 'informe ausente: el subagente no devolvió un bloque JSON' };
  const r = stepReportSchema.safeParse(json);
  return r.success ? { ok: true, report: r.data } : { ok: false, error: `informe inválido: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ').slice(0, 500)}` };
}

export function parseCoordinatorDecision(text: string): CoordinatorDecision | null {
  const r = coordinatorSchema.safeParse(extractJson(text));
  return r.success ? r.data : null;
}
