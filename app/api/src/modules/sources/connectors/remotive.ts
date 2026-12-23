import { matchesFilters, type ConnectorFilters } from './filter.js';
import { htmlToText, PORTAL_USER_AGENT, toContractType } from './html.js';
import type { ConnectorOpportunity, SourceConnector } from './types.js';

// API pública de Remotive. Condiciones: ofertas con 24 h de retraso, citar a
// Remotive y enlazar a su URL; no reenviarlas a terceros. Máx. ~2 peticiones
// por minuto: una sola petición por ejecución.
interface RemotiveJob {
  url?: string;
  title?: string;
  company_name?: string;
  tags?: string[];
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

export const remotiveConnector: SourceConnector = {
  sourceName: 'Remotive',
  async fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]> {
    const search = filters?.terms?.filter(Boolean)[0];
    const url = `https://remotive.com/api/remote-jobs${search ? `?search=${encodeURIComponent(search)}` : ''}`;
    const res = await fetch(url, { headers: { 'User-Agent': PORTAL_USER_AGENT } });
    if (!res.ok) throw new Error(`Remotive respondió ${res.status}`);
    const body = (await res.json()) as { jobs?: RemotiveJob[] };
    return (body.jobs ?? [])
      .filter((j) => j.url && j.title && j.company_name)
      .map((j) => ({
        company: { name: j.company_name! },
        title: j.title!,
        description: htmlToText(j.description) || undefined,
        technologies: j.tags ?? [],
        modality: 'remote',
        location: j.candidate_required_location || undefined,
        contractType: toContractType(j.job_type),
        originalUrl: j.url!,
        publishedAt: j.publication_date ? new Date(j.publication_date) : undefined,
      }))
      .filter((j) => matchesFilters(j, filters));
  },
};
