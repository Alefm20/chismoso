import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseStepReport, REF_TYPES } from './plan-report.js';
import { REPORT_FORMAT } from './plan-prompts.js';

// La lista blanca de la proyección a la memoria (no está exportada: se lee del fuente para no desincronizar).
const projector = readFileSync(new URL('../../knowledge/knowledge.projector.ts', import.meta.url), 'utf8');
const PROJECTOR_REFS = [...(/const PLAN_REF_TYPES = \[([^\]]*)\]/.exec(projector)?.[1] ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1]);
const LITERAL = ['KnowledgeNode'];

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
          refs: { KNOWLEDGENODE: ['a'], knowledgeNodes: ['b', 'a'], node: ['c'], nodes: ['d'], knowledge: ['e'], basura: ['x'], KnowledgeNode2: ['y'], node_x: 'no', constructor: ['z'] },
        }) +
        '\n```',
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.refs).toEqual({ KnowledgeNode: ['a', 'b', 'c', 'd', 'e'] });
    for (const k of Object.keys(r.report.refs)) expect(PROJECTOR_REFS).toContain(k);
  });
});
