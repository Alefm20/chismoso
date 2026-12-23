import { matchesFilters, type ConnectorFilters } from './filter.js';
import { htmlToText, PORTAL_USER_AGENT } from './html.js';
import type { ConnectorOpportunity, SourceConnector } from './types.js';

// Feed JSON público de Working Nomads (/api/exposed_jobs/, sin clave). Sus
// términos solo prohíben usarlo para un producto competidor; uso personal.
interface WnJob {
  url?: string;
  title?: string;
  company_name?: string;
  category_name?: string;
  tags?: string;
  location?: string;
  pub_date?: string;
  description?: string;
}

export const workingNomadsConnector: SourceConnector = {
  sourceName: 'Working Nomads',
  async fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]> {
    const res = await fetch('https://www.workingnomads.com/api/exposed_jobs/', {
      headers: { 'User-Agent': PORTAL_USER_AGENT },
    });
    if (!res.ok) throw new Error(`Working Nomads respondió ${res.status}`);
    const body = (await res.json()) as WnJob[];
    return body
      .filter((j) => j.url && j.title && j.company_name)
      .map((j) => ({
        company: { name: j.company_name! },
        title: j.title!,
        description: htmlToText(j.description) || undefined,
        technologies: (j.tags ?? '').split(',').map((t) => t.trim()).filter(Boolean),
        modality: 'remote',
        location: j.location || undefined,
        originalUrl: j.url!,
        publishedAt: j.pub_date ? new Date(j.pub_date) : undefined,
      }))
      .filter((j) => matchesFilters(j, filters));
  },
};
