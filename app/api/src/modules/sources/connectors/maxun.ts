import { matchesFilters, type ConnectorFilters } from './filter.js';
import type { ConnectorOpportunity, SourceConnector } from './types.js';

// Scraping con Maxun (RULE-008): solo portales cuyo robots.txt y términos lo
// permiten, solo listados públicos y a ritmo bajo (una ejecución del robot por
// búsqueda). El robot se graba en Maxun con columnas título, empresa,
// ubicación y enlace; aquí se ejecuta por su API y se normaliza.
const TIMEOUT_MS = 180_000;

const FIELD_ALIASES: Record<'title' | 'company' | 'location' | 'url' | 'description', string[]> = {
  title: ['title', 'titulo', 'título', 'puesto', 'oferta'],
  company: ['company', 'empresa'],
  location: ['location', 'ubicacion', 'ubicación', 'lugar', 'provincia'],
  url: ['url', 'link', 'enlace', 'href'],
  description: ['description', 'descripcion', 'descripción', 'resumen'],
};

function pick(row: Record<string, unknown>, field: keyof typeof FIELD_ALIASES): string | undefined {
  for (const [key, value] of Object.entries(row)) {
    if (FIELD_ALIASES[field].includes(key.trim().toLowerCase()) && typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

export function rowToOpportunity(row: Record<string, unknown>, baseUrl: string): ConnectorOpportunity | null {
  const title = pick(row, 'title');
  const company = pick(row, 'company');
  const link = pick(row, 'url');
  if (!title || !company || !link) return null;
  let originalUrl: string;
  try {
    originalUrl = new URL(link, baseUrl).toString();
  } catch {
    return null;
  }
  const location = pick(row, 'location');
  return {
    company: { name: company },
    title,
    description: pick(row, 'description'),
    technologies: [],
    modality: /teletrabajo|remoto|remote/i.test(location ?? '') ? 'remote' : /h[ií]brido|hybrid/i.test(location ?? '') ? 'hybrid' : undefined,
    location,
    originalUrl,
  };
}

export interface MaxunConnectorOptions {
  sourceName: string;
  robotIdEnv: string;
  baseUrl: string;
  env?: Record<string, string | undefined>;
}

export function createMaxunConnector(options: MaxunConnectorOptions): SourceConnector {
  const env = options.env ?? process.env;
  return {
    sourceName: options.sourceName,
    requiredEnv: ['MAXUN_API_URL', 'MAXUN_API_KEY', options.robotIdEnv],
    async fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]> {
      const apiUrl = env.MAXUN_API_URL;
      const apiKey = env.MAXUN_API_KEY;
      const robotId = env[options.robotIdEnv];
      if (!apiUrl || !apiKey || !robotId) {
        throw new Error(`${options.sourceName}: falta configurar Maxun (MAXUN_API_URL, MAXUN_API_KEY, ${options.robotIdEnv})`);
      }
      const res = await fetch(`${apiUrl.replace(/\/$/, '')}/api/robots/${encodeURIComponent(robotId)}/runs`, {
        method: 'POST',
        headers: { 'x-api-key': apiKey },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`Maxun respondió ${res.status} al ejecutar el robot de ${options.sourceName}`);
      const body = (await res.json()) as { run?: { status?: string; data?: Record<string, unknown>[] } };
      if (body.run?.status !== 'success') {
        throw new Error(`Maxun: el robot de ${options.sourceName} terminó con estado ${body.run?.status ?? 'desconocido'}`);
      }
      const seen = new Set<string>();
      return (body.run.data ?? [])
        .map((row) => rowToOpportunity(row, options.baseUrl))
        .filter((j): j is ConnectorOpportunity => j !== null && !seen.has(j.originalUrl) && !!seen.add(j.originalUrl))
        .filter((j) => matchesFilters(j, filters));
    },
  };
}

// Tecnoempleo: robots.txt no bloquea las ofertas y sus normas de uso no
// prohíben el scraping (revisado 2026-11-23). Uso personal, ritmo bajo.
export const tecnoempleoConnector = createMaxunConnector({
  sourceName: 'Tecnoempleo',
  robotIdEnv: 'MAXUN_TECNOEMPLEO_ROBOT_ID',
  baseUrl: 'https://www.tecnoempleo.com',
});
