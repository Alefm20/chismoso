import { findCategory } from './company-categories.js';
import { OSM_USER_AGENT } from './osm.js';
import type { CompanyConnector, CompanySearchParams, DiscoveredCompany } from './types.js';

// Overture Maps (lugares): datos abiertos (CDLA-Permissive 2.0 / Apache 2.0)
// de Meta, Microsoft, Amazon, TomTom… con web, teléfono y email cuando se
// conocen. Se consultan directamente los Parquet públicos con DuckDB, sin
// clave ni servidor que se sature. La zona se geocodifica con Nominatim (1
// petición). Sin datos de OSM: no arrastra las obligaciones de la ODbL.
export const OVERTURE_SOURCE_NAME = 'Overture Maps';
export const OVERTURE_MAX_RESULTS = 200;
const STAC_CATALOG = 'https://stac.overturemaps.org/catalog.json';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

export interface BoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

interface OvertureRow {
  id: string;
  name: string | null;
  basic_category: string | null;
  websites?: string[] | null;
  phones?: string[] | null;
  emails?: string[] | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  lat: number;
  lng: number;
}

// Términos de búsqueda → palabras para buscar en la categoría de Overture.
// Las claves del catálogo traen las suyas; un término libre se usa tal cual,
// limpio de cualquier carácter que no sea letra, número o «_» (va en SQL).
export function categoryKeywords(terms: string[]): string[] {
  const words = terms.flatMap((term) => {
    const category = findCategory(term);
    if (category?.overture?.length) return category.overture;
    const clean = term.toLowerCase().normalize('NFD').replace(/[^a-z0-9_]/g, '');
    return clean ? [clean] : [];
  });
  return [...new Set(words)];
}

export function buildOvertureQuery(release: string, bbox: BoundingBox, keywords: string[], limit: number): string {
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release)) throw new Error(`Overture: versión no válida: ${release}`);
  const num = (n: number) => {
    if (!Number.isFinite(n)) throw new Error('Overture: zona no válida');
    return String(n);
  };
  // «=bar» es coincidencia exacta (si no, «bar» también casaría con «barber»).
  const match = keywords
    .map((k) => {
      const word = k.replace(/[^a-z0-9_=]/g, '');
      return word.startsWith('=')
        ? `basic_category = '${word.slice(1)}' OR taxonomy.primary = '${word.slice(1)}'`
        : `basic_category ILIKE '%${word}%' OR taxonomy.primary ILIKE '%${word}%'`;
    })
    .join(' OR ');
  return `
    SELECT id, names.primary AS name, basic_category, websites, phones, emails,
           addresses[1].freeform AS address, addresses[1].locality AS city, addresses[1].country AS country,
           bbox.ymin AS lat, bbox.xmin AS lng
    FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*.parquet')
    WHERE bbox.xmin BETWEEN ${num(bbox.west)} AND ${num(bbox.east)}
      AND bbox.ymin BETWEEN ${num(bbox.south)} AND ${num(bbox.north)}
      AND (operating_status IS NULL OR operating_status = 'open')
      AND (${match})
    ORDER BY (websites IS NOT NULL) DESC, confidence DESC
    LIMIT ${Math.trunc(limit)}`;
}

export interface OvertureConnectorDeps {
  query?: (sql: string) => Promise<OvertureRow[]>;
  geocode?: (zone: string) => Promise<{ bbox: BoundingBox; city?: string; country?: string }>;
  release?: () => Promise<string>;
}

let duckdb: Promise<{ runAndReadAll: (sql: string) => Promise<{ getRowObjectsJson: () => unknown[] }> }> | null = null;
function duckdbConnection() {
  // Una conexión por proceso; la extensión httpfs lee los Parquet de S3.
  duckdb ??= (async () => {
    const { DuckDBInstance } = await import('@duckdb/node-api');
    const instance = await DuckDBInstance.create(':memory:');
    const connection = await instance.connect();
    await connection.run("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';");
    return connection;
  })();
  return duckdb;
}

async function defaultQuery(sql: string): Promise<OvertureRow[]> {
  const connection = await duckdbConnection();
  return (await connection.runAndReadAll(sql)).getRowObjectsJson() as unknown as OvertureRow[];
}

let cachedRelease: { value: string; at: number } | null = null;
async function latestRelease(): Promise<string> {
  if (cachedRelease && Date.now() - cachedRelease.at < 24 * 60 * 60 * 1000) return cachedRelease.value;
  const res = await fetch(STAC_CATALOG, { headers: { 'User-Agent': OSM_USER_AGENT }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Overture: el catálogo de versiones respondió ${res.status}`);
  const { latest } = (await res.json()) as { latest?: string };
  if (!latest) throw new Error('Overture: el catálogo no indica la última versión');
  cachedRelease = { value: latest, at: Date.now() };
  return latest;
}

async function nominatimGeocode(zone: string) {
  const params = new URLSearchParams({ q: zone, format: 'jsonv2', limit: '1', addressdetails: '1' });
  const res = await fetch(`${NOMINATIM_URL}?${params}`, {
    headers: { 'User-Agent': OSM_USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Overture: Nominatim respondió ${res.status} al buscar la zona`);
  const [place] = (await res.json()) as { boundingbox?: string[]; address?: Record<string, string> }[];
  if (!place?.boundingbox) throw new Error(`Overture: zona no encontrada: "${zone}"`);
  const [south, north, west, east] = place.boundingbox.map(Number);
  const a = place.address ?? {};
  return { bbox: { south, west, north, east }, city: a.city ?? a.town ?? a.village, country: a.country };
}

export function createOvertureConnector(deps: OvertureConnectorDeps = {}): CompanyConnector {
  const query = deps.query ?? defaultQuery;
  const geocode = deps.geocode ?? nominatimGeocode;
  const release = deps.release ?? latestRelease;
  return {
    sourceName: OVERTURE_SOURCE_NAME,
    async search({ categories, zone, limit }: CompanySearchParams): Promise<DiscoveredCompany[]> {
      const keywords = categoryKeywords(categories);
      if (keywords.length === 0) throw new Error('Overture: indica al menos una categoría');
      const max = Math.min(Math.max(1, limit), OVERTURE_MAX_RESULTS);
      const [area, version] = await Promise.all([geocode(zone), release()]);
      const rows = await query(buildOvertureQuery(version, area.bbox, keywords, max));
      const label = categories.map((c) => findCategory(c)?.label ?? c).join(', ');
      return rows
        .filter((r) => r.name)
        .map((r) => ({
          name: r.name!,
          lat: r.lat,
          lng: r.lng,
          address: r.address ?? undefined,
          city: r.city ?? area.city,
          country: r.country ?? area.country,
          website: r.websites?.[0],
          phone: r.phones?.[0],
          email: r.emails?.[0],
          category: label,
        }));
    },
  };
}

export const overtureCompanyConnector = createOvertureConnector();
