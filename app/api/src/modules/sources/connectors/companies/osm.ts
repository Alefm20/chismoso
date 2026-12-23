import { findCategory, type CompanyCategory, type OsmTag } from './company-categories.js';
import { SearchStoppedError, type CompanyConnector, type CompanySearchParams, type DiscoveredCompany } from './types.js';

// DEC-017 / RULE-008: OpenStreetMap con su API abierta. Política de uso de
// Nominatim y Overpass: User-Agent identificado de la app (sin datos
// personales), máx. 1 petición/s a Nominatim, timeout y resultados acotados.
export const OSM_SOURCE_NAME = 'OpenStreetMap';
export const OSM_USER_AGENT = 'FindWork/0.1 (local job & company discovery app)';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
// Instancias públicas de Overpass: si una está saturada (502/503/504, 429 o
// sin respuesta), se prueba la siguiente. La principal va primero.
export const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const OVERPASS_RETRY_DELAY_MS = 1_000;
const NOMINATIM_MIN_INTERVAL_MS = 1000;
const REQUEST_TIMEOUT_MS = 30_000;
// Overpass: varias categorías en una ciudad grande no caben en 25 s. El
// servidor admite consultas largas; el cliente espera algo más que él.
const OVERPASS_QUERY_TIMEOUT_S = 90;
const OVERPASS_REQUEST_TIMEOUT_MS = 100_000;
// Tope absoluto por búsqueda, aunque se pida más.
export const OSM_MAX_RESULTS = 200;
// Una consulta por categoría (y por subzona), en secuencia y con pausa, para
// no saturar a Overpass con una consulta enorme sobre una ciudad grande.
const OVERPASS_QUERY_PAUSE_MS = 1_000;
// Un bbox de más de ~0,04 grados² (unos 20×20 km) se parte en rejilla.
export const OSM_MAX_CELL_AREA = 0.04;
const OSM_MAX_GRID_SIDE = 3;
// Tope de consultas Overpass por búsqueda (categorías × subzonas): una ciudad
// grande con muchas categorías no debe bloquear el worker de descubrimiento.
export const OSM_MAX_QUERIES_PER_RUN = positiveInt(process.env.OSM_MAX_QUERIES_PER_RUN) ?? 24;

function positiveInt(value: string | undefined): number | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

export function splitBoundingBox(bbox: BoundingBox): BoundingBox[] {
  const height = bbox.north - bbox.south;
  const width = bbox.east - bbox.west;
  const area = height * width;
  if (!(area > OSM_MAX_CELL_AREA)) return [bbox];
  const side = Math.min(OSM_MAX_GRID_SIDE, Math.ceil(Math.sqrt(area / OSM_MAX_CELL_AREA)));
  const cells: BoundingBox[] = [];
  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) {
      cells.push({
        south: bbox.south + (height * r) / side,
        north: r === side - 1 ? bbox.north : bbox.south + (height * (r + 1)) / side,
        west: bbox.west + (width * c) / side,
        east: c === side - 1 ? bbox.east : bbox.west + (width * (c + 1)) / side,
      });
    }
  }
  return cells;
}

export interface BoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

interface NominatimPlace {
  boundingbox?: [string, string, string, string];
  address?: { city?: string; town?: string; village?: string; municipality?: string; country?: string };
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export interface OsmConnectorDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

class OsmHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function buildOverpassQuery(tags: OsmTag[], bbox: BoundingBox, limit: number): string {
  const box = `(${bbox.south},${bbox.west},${bbox.north},${bbox.east})`;
  const selectors = tags
    .map((t) => (t.value ? `nwr["${t.key}"="${t.value}"]${box};` : `nwr["${t.key}"]${box};`))
    .join('');
  return `[out:json][timeout:${OVERPASS_QUERY_TIMEOUT_S}];(${selectors});out center tags ${limit};`;
}

function tagMatches(tags: Record<string, string>, t: OsmTag) {
  return t.value ? tags[t.key] === t.value : tags[t.key] !== undefined;
}

export function createOsmConnector(deps: OsmConnectorDeps = {}): CompanyConnector {
  const fetchImpl = deps.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => Date.now());
  let lastNominatimAt: number | undefined;

  async function request(url: string, init: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    const res = await fetchImpl(url, {
      ...init,
      headers: { 'User-Agent': OSM_USER_AGENT, Accept: 'application/json', ...(init.headers as object) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 429) {
      throw new OsmHttpError(res.status, `OSM: límite de uso alcanzado (429) en ${new URL(url).host}; reintenta más tarde`);
    }
    if (!res.ok) throw new OsmHttpError(res.status, `OSM: ${new URL(url).host} respondió ${res.status}`);
    const text = await res.text();
    try {
      return JSON.parse(text) as unknown;
    } catch {
      // Overpass saturado o con error de ejecución responde 200 con XML/HTML
      // («runtime error», «rate_limited», «too busy»): reintentable.
      const remark = /<remark>([\s\S]*?)<\/remark>/i.exec(text)?.[1] ?? text.replace(/<[^>]*>/g, ' ');
      const excerpt = remark.replace(/\s+/g, ' ').trim().slice(0, 160);
      throw new Error(`OSM: ${new URL(url).host}: respuesta no JSON${excerpt ? ` (${excerpt})` : ''}`);
    }
  }

  // Consulta Overpass probando las réplicas en orden. Un error de la consulta
  // (4xx distinto de 429) no se reintenta: fallaría igual en todas.
  async function overpass(query: string) {
    const failures: string[] = [];
    for (const [i, url] of OVERPASS_URLS.entries()) {
      if (i > 0) await sleep(OVERPASS_RETRY_DELAY_MS);
      try {
        return await request(
          url,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ data: query }).toString(),
          },
          OVERPASS_REQUEST_TIMEOUT_MS,
        );
      } catch (err) {
        if (err instanceof OsmHttpError && !RETRYABLE_STATUS.has(err.status)) throw err;
        const message = (err as Error).message.replace(/^OSM: /, '');
        const host = new URL(url).host;
        failures.push(message.startsWith(host) ? message : `${host}: ${message}`);
      }
    }
    throw new Error(`OSM: ningún servidor de Overpass respondió (${failures.join(' · ')})`);
  }

  async function geocode(zone: string) {
    if (lastNominatimAt !== undefined) {
      const wait = NOMINATIM_MIN_INTERVAL_MS - (now() - lastNominatimAt);
      if (wait > 0) await sleep(wait);
    }
    lastNominatimAt = now();
    const params = new URLSearchParams({ q: zone, format: 'jsonv2', limit: '1', addressdetails: '1' });
    const places = (await request(`${NOMINATIM_URL}?${params}`)) as NominatimPlace[];
    const place = places[0];
    if (!place?.boundingbox) throw new Error(`OSM: zona no encontrada: "${zone}"`);
    const [south, north, west, east] = place.boundingbox.map(Number);
    const a = place.address ?? {};
    return {
      bbox: { south, west, north, east },
      city: a.city ?? a.town ?? a.village ?? a.municipality,
      country: a.country,
    };
  }

  return {
    sourceName: OSM_SOURCE_NAME,
    async search({ categories, zone, limit, shouldStop, onWarning }: CompanySearchParams): Promise<DiscoveredCompany[]> {
      const resolved = categories.map((key) => {
        const category = findCategory(key);
        if (!category) throw new Error(`OSM: categoría desconocida: "${key}"`);
        return category;
      });
      const max = Math.min(Math.max(1, limit), OSM_MAX_RESULTS);
      const area = await geocode(zone);
      const cells = splitBoundingBox(area.bbox);
      // Orden subzona × categoría: si se corta por el tope o por llegar a
      // `max`, todas las categorías ya tienen al menos sus primeras subzonas.
      const planned = cells.flatMap((bbox, cell) => resolved.map((category) => ({ category, bbox, cell })));
      const queries = planned.slice(0, OSM_MAX_QUERIES_PER_RUN);
      // Se pide algo más que el reparto: los elementos sin nombre se descartan.
      const perQuery = Math.min(OSM_MAX_RESULTS * 2, Math.max(20, Math.ceil((max * 2) / cells.length)));

      const byCategory = new Map<CompanyCategory, DiscoveredCompany[]>(resolved.map((c) => [c, []]));
      const seen = new Set<string>();
      const warnings: string[] = [];
      let lastError: Error | undefined;
      let succeeded = 0;
      if (planned.length > queries.length) {
        const warning = `${planned.length - queries.length} de ${planned.length} consultas (categoría × subzona) sin consultar: tope de ${OSM_MAX_QUERIES_PER_RUN} por búsqueda; acota la zona o las categorías`;
        warnings.push(warning);
        onWarning?.(warning);
      }
      for (const [i, { category, bbox, cell }] of queries.entries()) {
        if (seen.size >= max) break;
        if (i > 0) await sleep(OVERPASS_QUERY_PAUSE_MS);
        if (shouldStop && (await shouldStop())) throw new SearchStoppedError();
        let body: { elements?: OverpassElement[] };
        try {
          body = (await overpass(buildOverpassQuery(category.tags, bbox, perQuery))) as typeof body;
          succeeded += 1;
        } catch (err) {
          if (err instanceof OsmHttpError && !RETRYABLE_STATUS.has(err.status)) throw err;
          lastError = err as Error;
          const where = cells.length > 1 ? ` (subzona ${cell + 1}/${cells.length})` : '';
          const warning = `${category.label}${where}: ${(err as Error).message.replace(/^OSM: /, '')}`;
          warnings.push(warning);
          onWarning?.(warning);
          continue;
        }
        for (const el of body.elements ?? []) {
          const company = toCompany(el, resolved, area);
          if (!company || seen.has(company.osmId!)) continue;
          seen.add(company.osmId!);
          byCategory.get(category)!.push(company);
        }
      }
      if (succeeded === 0 && lastError) {
        throw queries.length === 1 ? lastError : new Error(`OSM: fallaron todas las consultas a Overpass (${warnings.join(' · ')})`);
      }

      // Reparto entre categorías hasta el límite total.
      const companies: DiscoveredCompany[] = [];
      const lists = [...byCategory.values()];
      for (let i = 0; companies.length < max && lists.some((l) => i < l.length); i++) {
        for (const list of lists) {
          if (i < list.length && companies.length < max) companies.push(list[i]);
        }
      }
      return companies;
    },
  };
}

function toCompany(
  el: OverpassElement,
  resolved: CompanyCategory[],
  area: { city?: string; country?: string },
): DiscoveredCompany | undefined {
  const t = el.tags ?? {};
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (!t.name || lat === undefined || lng === undefined) return undefined;
  const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
  const category = resolved.find((c) => c.tags.some((tag) => tagMatches(t, tag)));
  return stripUndefined({
    name: t.name,
    lat,
    lng,
    address: street || undefined,
    city: t['addr:city'] ?? area.city,
    country: area.country ?? t['addr:country'],
    website: t.website ?? t['contact:website'],
    phone: t.phone ?? t['contact:phone'],
    email: t.email ?? t['contact:email'],
    osmId: `${el.type}/${el.id}`,
    category: category?.label,
  });
}

function stripUndefined<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

export const osmCompanyConnector = createOsmConnector();
