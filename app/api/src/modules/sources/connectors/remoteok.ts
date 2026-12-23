import { matchesFilters, type ConnectorFilters } from './filter.js';
import type { ConnectorOpportunity, SourceConnector } from './types.js';

// API pública oficial (RULE-008); legal.txt pide atribución, no prohíbe el consumo.
interface RemoteOkJob {
  slug?: string;
  id?: string;
  date?: string;
  company?: string;
  position?: string;
  tags?: string[];
  description?: string;
  location?: string;
  salary_min?: number;
  salary_max?: number;
  url?: string;
}

export const remoteOkConnector: SourceConnector = {
  sourceName: 'RemoteOK',
  async fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]> {
    const res = await fetch('https://remoteok.com/api', {
      headers: { 'User-Agent': 'FindWork/1.0 (personal job search tool)' },
    });
    if (!res.ok) throw new Error(`RemoteOK respondió ${res.status}`);
    const body = (await res.json()) as RemoteOkJob[];
    // El primer elemento es el aviso legal, no una oferta.
    const jobs: ConnectorOpportunity[] = body
      .filter((job) => job.slug && job.company && job.position && job.url)
      .map((job) => ({
        company: { name: job.company! },
        title: job.position!,
        description: job.description,
        technologies: job.tags ?? [],
        modality: 'remote',
        location: job.location || undefined,
        salaryMin: job.salary_min,
        salaryMax: job.salary_max,
        originalUrl: job.url!,
        publishedAt: job.date ? new Date(job.date) : undefined,
      }));
    return jobs.filter((job) => matchesFilters(job, filters));
  },
};
