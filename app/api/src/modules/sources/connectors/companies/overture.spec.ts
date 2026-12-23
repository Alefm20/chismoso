import { describe, expect, it, vi } from 'vitest';
import { buildOvertureQuery, categoryKeywords, createOvertureConnector, OVERTURE_SOURCE_NAME } from './overture.js';
import { findCompanyConnectorBySourceName } from './index.js';

const bbox = { south: 39.43, west: -0.42, north: 39.51, east: -0.33 };

describe('categoryKeywords', () => {
  it('usa las palabras de Overture del catálogo y acepta términos libres', () => {
    expect(categoryKeywords(['dentistas'])).toEqual(['dent']);
    expect(categoryKeywords(['coworking'])).toEqual(['coworking']);
  });

  it('admite coincidencia exacta con «=»', () => {
    const sql = buildOvertureQuery('2026-11-18.0', bbox, categoryKeywords(['bares']), 10);
    expect(sql).toContain("basic_category = 'bar'");
    expect(sql).not.toContain("ILIKE '%bar%'");
  });

  it('descarta caracteres peligrosos en términos libres (se meten en SQL)', () => {
    expect(categoryKeywords(["bar'; DROP TABLE x;--"])).toEqual(['bardroptablex']);
  });
});

describe('buildOvertureQuery', () => {
  it('filtra por bbox y categoría, prioriza los que tienen web y limita', () => {
    const sql = buildOvertureQuery('2026-11-18.0', bbox, ['dent'], 50);
    expect(sql).toContain("release/2026-11-18.0/theme=places/type=place");
    expect(sql).toContain('bbox.xmin BETWEEN -0.42 AND -0.33');
    expect(sql).toContain("basic_category ILIKE '%dent%'");
    expect(sql).toContain('LIMIT 50');
  });
});

describe('Overture connector', () => {
  it('geocodifica la zona, consulta y mapea a empresas', async () => {
    const query = vi.fn().mockResolvedValue([
      {
        id: 'ov-1',
        name: 'Clínicas Dentales Muñoz',
        basic_category: 'dental_clinic',
        websites: ['https://clinicasdentalesmunoz.com/clinica-valencia/'],
        phones: ['+34963788922'],
        emails: null,
        city: 'València',
        country: 'ES',
        address: 'Calle Mayor 3',
        lng: -0.4033,
        lat: 39.4631,
      },
      { id: 'ov-2', name: null, basic_category: 'dental_clinic', lng: 0, lat: 0 },
    ]);
    const geocode = vi.fn().mockResolvedValue({ bbox, city: 'València', country: 'España' });
    const connector = createOvertureConnector({ query, geocode, release: async () => '2026-11-18.0' });

    const result = await connector.search({ categories: ['dentistas'], zone: 'Valencia', limit: 50 });

    expect(geocode).toHaveBeenCalledWith('Valencia');
    expect(result).toEqual([
      {
        name: 'Clínicas Dentales Muñoz',
        lat: 39.4631,
        lng: -0.4033,
        address: 'Calle Mayor 3',
        city: 'València',
        country: 'ES',
        website: 'https://clinicasdentalesmunoz.com/clinica-valencia/',
        phone: '+34963788922',
        email: undefined,
        category: 'Dentistas',
      },
    ]);
  });

  it('está registrado como conector de empresas', () => {
    expect(findCompanyConnectorBySourceName(OVERTURE_SOURCE_NAME)).toBeDefined();
  });
});
