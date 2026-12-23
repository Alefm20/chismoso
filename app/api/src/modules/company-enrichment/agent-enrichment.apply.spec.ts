import { describe, expect, it } from 'vitest';
import { dedupeAgentContacts, filterByVisitedUrls, planAgentCompanyPatch, toContactChannel } from './agent-enrichment.apply.js';
import type { ParsedAgentEnrichment as AgentEnrichmentOutput } from './agent-enrichment.prompt.js';

const f = (value: string, type: 'FACT' | 'INFERENCE' = 'FACT', sourceUrl = 'https://acme.es/a') => ({ value, sourceUrl, excerpt: 'x', type });

describe('filterByVisitedUrls', () => {
  it('descarta datos con URL no visitada y acepta normalizadas', () => {
    const out: AgentEnrichmentOutput = {
      summary: 's',
      fields: { phone: f('1', 'FACT', 'https://ACME.es/a/#top'), city: f('Madrid', 'FACT', 'https://otra.com/x') },
      contacts: [{ type: 'EMAIL', value: 'a@acme.es', sourceUrl: 'https://inventada.com' }],
      technologies: [{ name: 'React', sourceUrl: 'https://acme.es/a' }],
    };
    const { output, discarded } = filterByVisitedUrls(out, ['https://acme.es/a']);
    expect(output.fields?.phone).toBeDefined();
    expect(output.fields?.city).toBeUndefined();
    expect(output.contacts).toEqual([]);
    expect(output.technologies).toHaveLength(1);
    expect(discarded).toHaveLength(2);
    expect(discarded[0].reason).toMatch(/no visitada/);
  });
});

describe('filterByVisitedUrls · scoreRationale (R1)', () => {
  it('quita de cada motivo las evidenceUrls no visitadas', () => {
    const out: AgentEnrichmentOutput = {
      summary: 's',
      fields: {},
      evidence: [{ url: 'https://acme.es/a', excerpt: 'x', type: 'FACT' }],
      research: {
        scoreRationale: {
          services: { reason: 'Cursos', evidenceUrls: ['https://acme.es/a', 'https://inventada.com/z'] },
        },
      },
    };
    const { output, discarded } = filterByVisitedUrls(out, ['https://acme.es/a']);
    expect(output.research?.scoreRationale?.services).toEqual({ reason: 'Cursos', evidenceUrls: ['https://acme.es/a'] });
    expect(discarded).toContainEqual(expect.objectContaining({ kind: 'research', key: 'scoreRationale.services', url: 'https://inventada.com/z' }));
  });
});

describe('planAgentCompanyPatch', () => {
  it('rellena campo vacío', () => {
    const r = planAgentCompanyPatch({ city: null }, { summary: 's', fields: { city: f('Madrid', 'INFERENCE') } });
    expect(r.patch.city).toBe('Madrid');
    expect(r.changes[0]).toMatchObject({ field: 'city', before: null, after: 'Madrid' });
  });
  it('sustituye con FACT más rico', () => {
    const r = planAgentCompanyPatch({ description: 'Software' }, { summary: 's', fields: { description: f('Software a medida para pymes') } });
    expect(r.patch.description).toBe('Software a medida para pymes');
  });
  it('no sustituye con INFERENCE', () => {
    const r = planAgentCompanyPatch({ description: 'Software' }, { summary: 's', fields: { description: f('Software a medida para pymes', 'INFERENCE') } });
    expect(r.patch).toEqual({});
  });
  it('no pisa phone existente válido', () => {
    const r = planAgentCompanyPatch({ phone: '+34 911 222 333' }, { summary: 's', fields: { phone: f('+34 911 222 333 ext 4 centralita') } });
    expect(r.patch.phone).toBeUndefined();
  });
  it('une tecnologías sin duplicar', () => {
    const r = planAgentCompanyPatch({ technologies: ['react'] }, { summary: 's', fields: {}, technologies: [{ name: 'React', sourceUrl: 'https://a.es' }, { name: 'Vue', sourceUrl: 'https://a.es' }] });
    expect(r.patch.technologies).toEqual(['react', 'Vue']);
  });
});

describe('dedupeAgentContacts', () => {
  it('descarta contactos existentes case-insensitive y repetidos', () => {
    const r = dedupeAgentContacts(['Info@Acme.es'], [
      { type: 'EMAIL', value: 'info@acme.es', sourceUrl: 'https://acme.es' },
      { type: 'EMAIL', value: 'ventas@acme.es', sourceUrl: 'https://acme.es' },
      { type: 'EMAIL', value: 'VENTAS@acme.es', sourceUrl: 'https://acme.es' },
    ]);
    expect(r.map((c) => c.value)).toEqual(['ventas@acme.es']);
  });
});

describe('correcciones de revisión S1', () => {
  const ev = (type: 'FACT' | 'INFERENCE', url = 'https://acme.es/a') => ({ url, excerpt: 'x', type });

  it('I1: research sin evidencia visitada se descarta entero', () => {
    const { output, discarded } = filterByVisitedUrls(
      { summary: 's', fields: {}, research: { need: 'n' }, evidence: [ev('FACT', 'https://otra.com')] },
      ['https://acme.es/a'],
    );
    expect(output.research).toBeUndefined();
    expect(discarded.some((d) => d.kind === 'research' && /sin evidencia/.test(d.reason))).toBe(true);
  });

  it('I1: DEMONSTRATED sin evidencia FACT pasa a INFERRED', () => {
    const { output } = filterByVisitedUrls(
      { summary: 's', fields: {}, research: { needKind: 'DEMONSTRATED' }, evidence: [ev('INFERENCE')] },
      ['https://acme.es/a'],
    );
    expect(output.research?.needKind).toBe('INFERRED');
    const kept = filterByVisitedUrls({ summary: 's', fields: {}, research: { needKind: 'DEMONSTRATED' }, evidence: [ev('FACT')] }, ['https://acme.es/a']);
    expect(kept.output.research?.needKind).toBe('DEMONSTRATED');
  });

  it('I2: websiteFound no visitada se descarta', () => {
    const { output, discarded } = filterByVisitedUrls({ summary: 's', fields: {}, websiteFound: 'https://falsa.com' }, ['https://acme.es/a']);
    expect(output.websiteFound).toBeNull();
    expect(discarded[0]).toMatchObject({ kind: 'websiteFound', url: 'https://falsa.com' });
    expect(filterByVisitedUrls({ summary: 's', fields: {}, websiteFound: 'https://acme.es/a' }, ['https://acme.es/a']).output.websiteFound).toBe('https://acme.es/a');
  });

  it('I3: linkedinUrl solo linkedin.com/company y website http(s), también al rellenar vacío', () => {
    const r = planAgentCompanyPatch(
      { linkedinUrl: null, website: null },
      { summary: 's', fields: { linkedinUrl: f('https://www.linkedin.com/in/pepe'), website: f('javascript:alert(1)') } },
    );
    expect(r.patch).toEqual({});
    expect(r.discarded.map((d) => d.key).sort()).toEqual(['linkedinUrl', 'website']);
    const ok = planAgentCompanyPatch({ linkedinUrl: null }, { summary: 's', fields: { linkedinUrl: f('https://es.linkedin.com/company/acme') } });
    expect(ok.patch.linkedinUrl).toBe('https://es.linkedin.com/company/acme');
    const fake = planAgentCompanyPatch({ linkedinUrl: null }, { summary: 's', fields: { linkedinUrl: f('https://linkedin.com.evil.io/company/acme') } });
    expect(fake.patch).toEqual({});
  });

  it('I4: toContactChannel mapea y valida', () => {
    const src = 'https://acme.es/c';
    expect(toContactChannel({ type: 'PHONE', value: '+34 911', sourceUrl: src })).toEqual({ type: 'OTHER', value: '+34 911', role: 'Teléfono', sourceUrl: src });
    expect(toContactChannel({ type: 'EMAIL', value: 'info@acme.es', role: 'Ventas', sourceUrl: src })).toEqual({ type: 'EMAIL', value: 'info@acme.es', role: 'Ventas', sourceUrl: src });
    expect(toContactChannel({ type: 'EMAIL', value: 'no-es-email', sourceUrl: src })).toBeNull();
    expect(toContactChannel({ type: 'FORM', value: 'https://acme.es/contacto', sourceUrl: src })?.type).toBe('FORM');
    expect(toContactChannel({ type: 'FORM', value: 'javascript:x', sourceUrl: src })).toBeNull();
    expect(toContactChannel({ type: 'OTHER', value: '@acme', sourceUrl: src })?.type).toBe('OTHER');
  });

  it('M3: tecnologías existentes con espacios/mayúsculas no se duplican', () => {
    const r = planAgentCompanyPatch({ technologies: [' React '] }, { summary: 's', fields: {}, technologies: [{ name: 'react', sourceUrl: 'https://a.es' }] });
    expect(r.patch.technologies).toBeUndefined();
  });
});

describe('I-A: URLs solo vistas en resultados de búsqueda', () => {
  it('se aceptan pero degradadas a INFERENCE (campos y evidencia)', () => {
    const SEARCH = 'https://buscador.example/r';
    const { output, discarded } = filterByVisitedUrls(
      {
        summary: 's',
        fields: { description: f('Desc', 'FACT', SEARCH), city: f('Madrid', 'FACT', 'https://acme.es/a') },
        evidence: [{ url: SEARCH, excerpt: 'x', type: 'FACT' }],
        research: { needKind: 'DEMONSTRATED' },
      },
      ['https://acme.es/a'],
      [SEARCH],
    );
    expect(discarded).toEqual([]);
    expect(output.fields.description?.type).toBe('INFERENCE');
    expect(output.fields.city?.type).toBe('FACT');
    expect(output.evidence?.[0].type).toBe('INFERENCE');
    // research se conserva (hay evidencia de búsqueda) pero sin FACT -> INFERRED.
    expect(output.research?.needKind).toBe('INFERRED');
    // Degradado: no sustituye un valor existente.
    expect(planAgentCompanyPatch({ description: 'X' }, output).patch.description).toBeUndefined();
  });
});
