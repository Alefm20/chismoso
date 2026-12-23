import { describe, expect, it } from 'vitest';
import { matchesFilters } from './filter.js';
import type { ConnectorOpportunity } from './types.js';

function job(overrides: Partial<ConnectorOpportunity>): ConnectorOpportunity {
  return {
    company: { name: 'Acme' },
    title: 'Backend Engineer',
    technologies: ['node', 'typescript'],
    originalUrl: 'https://example.com/job/1',
    ...overrides,
  };
}

describe('matchesFilters', () => {
  it('sin filtros, acepta cualquier oferta (compatibilidad con DiscoveryRun sin paramsSnapshot)', () => {
    expect(matchesFilters(job({}), undefined)).toBe(true);
    expect(matchesFilters(job({}), { terms: [], zones: [], technologies: [] })).toBe(true);
  });

  it('technologies: exige solape con las tecnologías de la oferta, sin distinguir mayúsculas', () => {
    expect(matchesFilters(job({ technologies: ['React', 'Vue'] }), { technologies: ['react'] })).toBe(
      true,
    );
    expect(matchesFilters(job({ technologies: ['Go'] }), { technologies: ['react', 'vue'] })).toBe(
      false,
    );
  });

  it('terms: exige que el título o la descripción contenga alguno de los términos', () => {
    expect(
      matchesFilters(job({ title: 'Senior Frontend Developer' }), { terms: ['frontend'] }),
    ).toBe(true);
    expect(
      matchesFilters(job({ title: 'Senior Backend Developer', description: 'Node y Postgres' }), {
        terms: ['frontend'],
      }),
    ).toBe(false);
  });

  it('zones: "remoto"/"remote" matchea por modality=remote; otras zonas matchean por location', () => {
    expect(matchesFilters(job({ modality: 'remote' }), { zones: ['Remoto'] })).toBe(true);
    expect(matchesFilters(job({ modality: 'onsite' }), { zones: ['Remoto'] })).toBe(false);
    expect(matchesFilters(job({ location: 'Buenos Aires, Argentina' }), { zones: ['LATAM', 'Argentina'] })).toBe(
      true,
    );
    expect(matchesFilters(job({ location: 'Berlin' }), { zones: ['LATAM'] })).toBe(false);
  });

  it('combina criterios con AND: todos los filtros presentes deben cumplirse', () => {
    const candidate = job({
      title: 'React Developer',
      technologies: ['react'],
      modality: 'remote',
    });
    expect(
      matchesFilters(candidate, { terms: ['react'], technologies: ['react'], zones: ['remoto'] }),
    ).toBe(true);
    expect(
      matchesFilters(candidate, { terms: ['react'], technologies: ['vue'], zones: ['remoto'] }),
    ).toBe(false);
  });
});
