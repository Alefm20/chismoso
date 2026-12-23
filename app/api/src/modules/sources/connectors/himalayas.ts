import { matchesFilters, type ConnectorFilters } from './filter.js';
import { htmlToText, PORTAL_USER_AGENT, toContractType } from './html.js';
import type { ConnectorOpportunity, SourceConnector } from './types.js';

// API pública y gratuita, sin clave (himalayas.app/docs/remote-jobs-api).
// Máx. 20 por página y 429 si se abusa: pocas peticiones por ejecución.
const BASE = 'https://himalayas.app/jobs/api';
const MAX_TERMS = 3;

interface HimalayasJob {
  title?: string;
  companyName?: string;
  excerpt?: string;
  description?: string;
  categories?: string[];
  locationRestrictions?: string[];
  minSalary?: number | null;
  maxSalary?: number | null;
  currency?: string;
  employmentType?: string;
  pubDate?: number;
  applicationLink?: string;
  guid?: string;
}

async function get(url: string): Promise<HimalayasJob[]> {
  const res = await fetch(url, { headers: { 'User-Agent': PORTAL_USER_AGENT } });
  if (!res.ok) throw new Error(`Himalayas respondió ${res.status}`);
  const body = (await res.json()) as { jobs?: HimalayasJob[] };
  return body.jobs ?? [];
}

function toOpportunity(job: HimalayasJob): ConnectorOpportunity | null {
  const url = job.guid ?? job.applicationLink;
  if (!job.title || !job.companyName || !url) return null;
  return {
    company: { name: job.companyName },
    title: job.title,
    description: htmlToText(job.description ?? job.excerpt) || undefined,
    technologies: job.categories ?? [],
    modality: 'remote',
    location: job.locationRestrictions?.length ? job.locationRestrictions.join(', ') : undefined,
    salaryMin: job.minSalary ?? undefined,
    salaryMax: job.maxSalary ?? undefined,
    salaryCurrency: job.minSalary || job.maxSalary ? job.currency : undefined,
    contractType: toContractType(job.employmentType),
    originalUrl: url,
    publishedAt: job.pubDate ? new Date(job.pubDate * 1000) : undefined,
  };
}

export const himalayasConnector: SourceConnector = {
  sourceName: 'Himalayas',
  async fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]> {
    const terms = filters?.terms?.filter(Boolean).slice(0, MAX_TERMS) ?? [];
    const raw = terms.length
      ? (await Promise.all(terms.map((t) => get(`${BASE}/search?q=${encodeURIComponent(t)}`)))).flat()
      : await get(`${BASE}?limit=20`);
    const seen = new Set<string>();
    return raw
      .map(toOpportunity)
      .filter((j): j is ConnectorOpportunity => j !== null && !seen.has(j.originalUrl) && !!seen.add(j.originalUrl))
      .filter((j) => matchesFilters(j, filters));
  },
};
