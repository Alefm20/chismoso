import { matchesFilters, type ConnectorFilters } from './filter.js';
import { htmlToText, PORTAL_USER_AGENT } from './html.js';
import type { ConnectorOpportunity, SourceConnector } from './types.js';

// API pública de Get on Board (sin clave). Sus condiciones: citar a Get on
// Board y enlazar cada oferta a su página (links.public_url).
const BASE = 'https://www.getonbrd.com/api/v0/search/jobs';

interface GobJob {
  id: string;
  attributes: {
    title?: string;
    description?: string;
    functions?: string;
    remote_modality?: string;
    countries?: string[];
    min_salary?: number | null;
    max_salary?: number | null;
    published_at?: number;
    company?: { data?: { attributes?: { name?: string; web?: string } } };
  };
  links?: { public_url?: string };
}

const MODALITY: Record<string, string> = {
  fully_remote: 'remote',
  remote_local: 'remote',
  hybrid: 'hybrid',
  no_remote: 'onsite',
};

function toOpportunity(job: GobJob): ConnectorOpportunity | null {
  const a = job.attributes;
  const company = a.company?.data?.attributes?.name;
  const url = job.links?.public_url;
  if (!a.title || !company || !url) return null;
  const description = [htmlToText(a.functions), htmlToText(a.description)].filter(Boolean).join('\n\n');
  return {
    company: { name: company, ...(a.company?.data?.attributes?.web ? { website: a.company.data.attributes.web } : {}) },
    title: a.title,
    description: description || undefined,
    technologies: [],
    modality: a.remote_modality ? MODALITY[a.remote_modality] : undefined,
    location: a.countries?.length ? a.countries.join(', ') : undefined,
    salaryMin: a.min_salary ?? undefined,
    salaryMax: a.max_salary ?? undefined,
    salaryCurrency: a.min_salary || a.max_salary ? 'USD' : undefined,
    originalUrl: url,
    publishedAt: a.published_at ? new Date(a.published_at * 1000) : undefined,
  };
}

export const getOnBoardConnector: SourceConnector = {
  sourceName: 'Get on Board',
  async fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]> {
    const query = filters?.terms?.filter(Boolean).join(' ') || 'developer';
    const url = `${BASE}?query=${encodeURIComponent(query)}&per_page=100&expand=${encodeURIComponent('["company"]')}`;
    const res = await fetch(url, { headers: { 'User-Agent': PORTAL_USER_AGENT } });
    if (!res.ok) throw new Error(`Get on Board respondió ${res.status}`);
    const body = (await res.json()) as { data?: GobJob[] };
    return (body.data ?? [])
      .map(toOpportunity)
      .filter((j): j is ConnectorOpportunity => j !== null)
      .filter((j) => matchesFilters(j, filters));
  },
};
