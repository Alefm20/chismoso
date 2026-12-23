import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseStepReport, REF_TYPES } from './plan-report.js';
import { REPORT_FORMAT } from './plan-prompts.js';

// La lista blanca de la proyección a la memoria (no está exportada: se lee del fuente para no desincronizar).
const projector = readFileSync(new URL('../../knowledge/knowledge.projector.ts', import.meta.url), 'utf8');
const PROJECTOR_REFS = [...(/const PLAN_REF_TYPES = \[([^\]]*)\]/.exec(projector)?.[1] ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1]);
const LITERAL = ['CompanyTarget', 'Company', 'JobOpportunity', 'Application', 'SearchDefinition'];

describe('refs del informe', () => {
  it('la lista del proyector es la esperada y la del prompt/normalizador coincide', () => {
    expect(PROJECTOR_REFS).toEqual(LITERAL);
    expect([...REF_TYPES]).toEqual(LITERAL);
    for (const k of LITERAL) expect(REPORT_FORMAT).toContain(k);
  });

  it('normaliza variantes sin distinguir mayúsculas y descarta el resto', () => {
    const r = parseStepReport(
      '```json\n' +
        JSON.stringify({
          status: 'DONE',
          summary: 's',
          refs: { companies: ['a'], COMPANY: ['b', 'a'], target: ['t'], Opportunity: ['o'], jobs: ['j'], application: ['p'], search: ['s'], searchDefinition: ['s2'], basura: ['x'], Company2: ['y'], company_x: 'no' },
        }) +
        '\n```',
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.refs).toEqual({ Company: ['a', 'b'], CompanyTarget: ['t'], JobOpportunity: ['o', 'j'], Application: ['p'], SearchDefinition: ['s', 's2'] });
    for (const k of Object.keys(r.report.refs)) expect(PROJECTOR_REFS).toContain(k);
  });
});
