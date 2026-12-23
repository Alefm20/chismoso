import { describe, expect, it, vi } from 'vitest';
import { buildOverpassQuery, createOsmConnector, OSM_MAX_QUERIES_PER_RUN, splitBoundingBox } from './osm.js';
import { SearchStoppedError } from './types.js';

const nominatimBody = [
  {
    boundingbox: ['39.40', '39.50', '-0.43', '-0.30'],
    address: { city: 'València', country: 'España' },
  },
];

const overpassBody = {
  elements: [
    {
      type: 'node',
      id: 1,
      lat: 39.47,
      lon: -0.37,
      tags: {
        name: 'Casa Pepe',
        amenity: 'restaurant',
        'addr:street': 'Calle Mayor',
        'addr:housenumber': '3',
        website: 'https://casapepe.example',
        phone: '+34 600 000 000',
        'contact:email': 'hola@casapepe.example',
      },
    },
    { type: 'way', id: 2, center: { lat: 39.48, lon: -0.36 }, tags: { name: 'Bar Sin Nombre?', amenity: 'restaurant', 'addr:city': 'Mislata' } },
    { type: 'node', id: 3, lat: 39.4, lon: -0.3, tags: { amenity: 'restaurant' } },
  ],
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('OSM company connector', () => {
  it('geocodifica la zona con Nominatim, consulta Overpass y mapea los negocios', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(nominatimBody))
      .mockResolvedValueOnce(jsonResponse(overpassBody));
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });

    const result = await connector.search({ categories: ['restaurantes'], zone: 'Valencia', limit: 10 });

    const [nominatimUrl, nominatimInit] = fetchImpl.mock.calls[0];
    expect((nominatimUrl as string)).toContain('nominatim.openstreetmap.org/search');
    expect((nominatimUrl as string)).toContain('q=Valencia');
    expect((nominatimInit!.headers as Record<string, string>)['User-Agent']).toMatch(/^FindWork\//);
    const [overpassUrl, overpassInit] = fetchImpl.mock.calls[1];
    expect((overpassUrl as string)).toContain('overpass');
    expect((overpassInit?.body as string)).toContain('amenity');

    // El elemento sin nombre se descarta.
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      name: 'Casa Pepe',
      lat: 39.47,
      lng: -0.37,
      address: 'Calle Mayor 3',
      city: 'València',
      country: 'España',
      website: 'https://casapepe.example',
      phone: '+34 600 000 000',
      email: 'hola@casapepe.example',
      osmId: 'node/1',
      category: 'Restaurantes',
    });
    expect(result[1]).toMatchObject({ osmId: 'way/2', lat: 39.48, lng: -0.36, city: 'Mislata' });
  });

  it('respeta el límite de resultados', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(nominatimBody))
      .mockResolvedValueOnce(jsonResponse(overpassBody));
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    const result = await connector.search({ categories: ['restaurantes'], zone: 'Valencia', limit: 1 });
    expect(result).toHaveLength(1);
  });

  it('espera al menos 1 s entre llamadas a Nominatim', async () => {
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => {
      clock += ms;
    });
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (url) =>
      (url as string).includes('nominatim') ? jsonResponse(nominatimBody) : jsonResponse({ elements: [] }),
    );
    const connector = createOsmConnector({ fetchImpl, sleep, now: () => clock });
    await connector.search({ categories: ['restaurantes'], zone: 'A', limit: 5 });
    await connector.search({ categories: ['restaurantes'], zone: 'B', limit: 5 });
    expect(sleep).toHaveBeenCalledWith(1000);
  });

  it('un 429 se reporta como error de límite de uso', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('', { status: 429 }));
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    await expect(
      connector.search({ categories: ['restaurantes'], zone: 'Valencia', limit: 5 }),
    ).rejects.toThrow(/429/);
  });

  it('zona no encontrada y categoría desconocida son errores claros', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse([]));
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    await expect(
      connector.search({ categories: ['restaurantes'], zone: 'Nowhere', limit: 5 }),
    ).rejects.toThrow(/zona/i);
    await expect(connector.search({ categories: ['nope'], zone: 'X', limit: 5 })).rejects.toThrow(
      /categoría/i,
    );
  });

  it('construye la consulta Overpass con bbox, tags (incluido shop=*) y límite', () => {
    const q = buildOverpassQuery(
      [{ key: 'shop' }, { key: 'office', value: 'lawyer' }],
      { south: 1, west: 2, north: 3, east: 4 },
      50,
    );
    expect(q).toContain('nwr["shop"](1,2,3,4);');
    expect(q).toContain('nwr["office"="lawyer"](1,2,3,4);');
    expect(q).toContain('out center tags 50;');
  });

  it('da a Overpass 90 s: varias categorías en una ciudad grande no caben en 25 s', () => {
    const q = buildOverpassQuery([{ key: 'shop' }], { south: 1, west: 2, north: 3, east: 4 }, 50);
    expect(q.startsWith('[out:json][timeout:90];')).toBe(true);
  });

  it('si un servidor de Overpass falla (502), prueba la siguiente réplica', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(nominatimBody))
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockResolvedValueOnce(jsonResponse(overpassBody));
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });

    const result = await connector.search({ categories: ['restaurantes'], zone: 'Valencia', limit: 10 });

    expect(result).toHaveLength(2);
    const first = new URL(fetchImpl.mock.calls[1][0] as string).host;
    const second = new URL(fetchImpl.mock.calls[2][0] as string).host;
    expect(first).not.toBe(second);
  });

  it('si fallan todas las réplicas, el error dice qué respondió cada una', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(nominatimBody))
      .mockResolvedValue(new Response('bad gateway', { status: 502 }));
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });

    await expect(
      connector.search({ categories: ['restaurantes'], zone: 'Valencia', limit: 10 }),
    ).rejects.toThrow(/overpass-api\.de respondió 502.*·/);
  });

  it('un 400 (consulta mala) no se reintenta en otras réplicas', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(nominatimBody))
      .mockResolvedValue(new Response('bad query', { status: 400 }));
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });

    await expect(
      connector.search({ categories: ['restaurantes'], zone: 'Valencia', limit: 10 }),
    ).rejects.toThrow(/400/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('una respuesta XML de Overpass (runtime error) es reintentable y pasa a la siguiente réplica', async () => {
    const xml =
      '<?xml version="1.0" encoding="UTF-8"?><osm><remark> runtime error: Query run out of memory </remark></osm>';
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(nominatimBody))
      .mockResolvedValueOnce(new Response(xml, { status: 200, headers: { 'content-type': 'application/osm3s+xml' } }))
      .mockResolvedValueOnce(jsonResponse(overpassBody));
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    const result = await connector.search({ categories: ['restaurantes'], zone: 'Valencia', limit: 10 });
    expect(result).toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('si todas las réplicas devuelven XML, el error incluye el remark', async () => {
    const xml = '<?xml version="1.0"?><osm><remark>runtime error: too busy</remark></osm>';
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(nominatimBody))
      .mockImplementation(async () => new Response(xml, { status: 200 }));
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    await expect(
      connector.search({ categories: ['restaurantes'], zone: 'Valencia', limit: 10 }),
    ).rejects.toThrow(/no JSON.*too busy/);
  });

  it('con varias categorías hace una consulta por categoría, con pausa, y fusiona sin duplicados', async () => {
    const sleep = vi.fn(async () => {});
    const queries: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      if ((url as string).includes('nominatim')) return jsonResponse(nominatimBody);
      const q = new URLSearchParams(init!.body as string).get('data')!;
      queries.push(q);
      const shared = { type: 'node', id: 9, lat: 39.45, lon: -0.35, tags: { name: 'Mixto', amenity: 'cafe' } };
      if (q.includes('restaurant')) {
        return jsonResponse({ elements: [overpassBody.elements[0], shared] });
      }
      return jsonResponse({ elements: [shared, { type: 'node', id: 10, lat: 39.46, lon: -0.34, tags: { name: 'Café', amenity: 'cafe' } }] });
    });
    const connector = createOsmConnector({ fetchImpl, sleep });
    const result = await connector.search({ categories: ['restaurantes', 'cafeterias'], zone: 'Valencia', limit: 10 });
    expect(queries).toHaveLength(2);
    expect(queries[0]).toContain('restaurant');
    expect(queries[0]).not.toContain('cafe');
    expect(queries[1]).toContain('cafe');
    expect(sleep).toHaveBeenCalled();
    expect(result.map((c) => c.osmId ?? '').sort((a, b) => a.localeCompare(b))).toEqual(['node/1', 'node/10', 'node/9']);
  });

  it('respeta el límite total al fusionar varias categorías', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      if ((url as string).includes('nominatim')) return jsonResponse(nominatimBody);
      const q = new URLSearchParams(init!.body as string).get('data')!;
      const base = q.includes('restaurant') ? 100 : 200;
      return jsonResponse({
        elements: [0, 1, 2].map((i) => ({ type: 'node', id: base + i, lat: 39.4, lon: -0.3, tags: { name: `N${base + i}` } })),
      });
    });
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    const result = await connector.search({ categories: ['restaurantes', 'cafeterias'], zone: 'Valencia', limit: 4 });
    expect(result).toHaveLength(4);
    // Reparto entre categorías: no se queda solo con la primera.
    expect(result.some((c) => c.osmId!.startsWith('node/2'))).toBe(true);
  });

  it('parte un bbox grande en una rejilla de subzonas y uno pequeño no', () => {
    const small = { south: 39.4, west: -0.43, north: 39.5, east: -0.3 };
    expect(splitBoundingBox(small)).toEqual([small]);
    const big = { south: 19.0, west: -99.4, north: 19.6, east: -98.9 };
    const cells = splitBoundingBox(big);
    expect(cells.length).toBeGreaterThan(1);
    expect(Math.min(...cells.map((c) => c.south))).toBeCloseTo(19.0);
    expect(Math.max(...cells.map((c) => c.east))).toBeCloseTo(-98.9);
  });

  it('con un bbox grande consulta cada subzona', async () => {
    const queries: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      if ((url as string).includes('nominatim')) {
        return jsonResponse([{ boundingbox: ['19.0', '19.6', '-99.4', '-98.9'], address: { city: 'Ciudad de México' } }]);
      }
      queries.push(new URLSearchParams(init!.body as string).get('data')!);
      return jsonResponse({ elements: [] });
    });
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    await connector.search({ categories: ['clinicas'], zone: 'Ciudad de México', limit: 10 });
    expect(queries.length).toBeGreaterThan(1);
  });

  it('fallo parcial: devuelve lo obtenido y anota el aviso', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      if ((url as string).includes('nominatim')) return jsonResponse(nominatimBody);
      const q = new URLSearchParams(init!.body as string).get('data')!;
      if (q.includes('restaurant')) return jsonResponse(overpassBody);
      return new Response('bad gateway', { status: 502 });
    });
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    const warnings: string[] = [];
    const result = await connector.search({ categories: ['restaurantes', 'cafeterias'], zone: 'Valencia', limit: 10, onWarning: (w) => warnings.push(w) });
    expect(result).toHaveLength(2);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/Cafeterías.*502/);
  });

  it('si todas las consultas fallan, la búsqueda falla', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (url) =>
      (url as string).includes('nominatim') ? jsonResponse(nominatimBody) : new Response('x', { status: 502 }),
    );
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    await expect(
      connector.search({ categories: ['restaurantes', 'cafeterias'], zone: 'Valencia', limit: 10 }),
    ).rejects.toThrow(/Overpass/);
  });
});

describe('OSM · parada entre consultas', () => {
  it('si shouldStop se activa a mitad, no lanza más consultas y corta con SearchStoppedError', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (url) =>
      (url as string).includes('nominatim') ? jsonResponse(nominatimBody) : jsonResponse(overpassBody),
    );
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    const stops = [false, true];
    await expect(
      connector.search({ categories: ['restaurantes', 'cafeterias', 'bares'], zone: 'Valencia', limit: 10, shouldStop: async () => stops.shift() ?? true }),
    ).rejects.toBeInstanceOf(SearchStoppedError);
    const overpassCalls = fetchImpl.mock.calls.filter(([u]) => !(u as string).includes('nominatim'));
    expect(overpassCalls).toHaveLength(1);
  });
});

describe('OSM · tope de consultas por búsqueda', () => {
  const cdmx = [{ boundingbox: ['19.0', '19.6', '-99.4', '-98.9'], address: { city: 'Ciudad de México' } }];
  const tenCategories = ['restaurantes', 'cafeterias', 'bares', 'clinicas', 'dentistas', 'farmacias', 'hoteles', 'peluquerias', 'gimnasios', 'tiendas'];

  it('zona grande × muchas categorías no pasa del tope de consultas y deja aviso', async () => {
    let overpassCalls = 0;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      if ((url as string).includes('nominatim')) return jsonResponse(cdmx);
      overpassCalls += 1;
      return jsonResponse({ elements: [] });
    });
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    const warnings: string[] = [];
    await connector.search({ categories: tenCategories, zone: 'Ciudad de México', limit: 50, onWarning: (w) => warnings.push(w) });
    expect(overpassCalls).toBe(OSM_MAX_QUERIES_PER_RUN);
    expect(warnings.some((w) => /sin consultar/.test(w))).toBe(true);
  });

  it('deja de consultar al llegar a max resultados únicos', async () => {
    let overpassCalls = 0;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      if ((url as string).includes('nominatim')) return jsonResponse(cdmx);
      overpassCalls += 1;
      return jsonResponse({
        elements: [0, 1, 2, 3, 4].map((i) => ({ type: 'node', id: overpassCalls * 10 + i, lat: 19.3, lon: -99.1, tags: { name: `N${overpassCalls}-${i}` } })),
      });
    });
    const connector = createOsmConnector({ fetchImpl, sleep: async () => {} });
    const result = await connector.search({ categories: ['restaurantes', 'cafeterias'], zone: 'Ciudad de México', limit: 10 });
    expect(result).toHaveLength(10);
    expect(overpassCalls).toBe(2);
  });
});
