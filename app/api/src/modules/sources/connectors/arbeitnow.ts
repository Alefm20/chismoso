import { matchesFilters, type ConnectorFilters } from './filter.js';
import type { ConnectorOpportunity, SourceConnector } from './types.js';

// API pública oficial (RULE-008), sin auth. Mercado mayormente DE/EU.
interface ArbeitnowJob {
  slug?: string;
  company_name?: string;
  title?: string;
  description?: string;
  remote?: boolean;
  url?: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at?: number; // epoch seconds
}

function mapContractType(jobTypes: string[] | undefined): 'full_time' | 'part_time' | 'hourly' | undefined {
  const joined = (jobTypes ?? []).join(' ').toLowerCase();
  if (joined.includes('part')) return 'part_time';
  if (joined.includes('full')) return 'full_time';
  return undefined;
}

export const arbeitnowConnector: SourceConnector = {
  sourceName: 'Arbeitnow',
  async fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]> {
    const res = await fetch('https://www.arbeitnow.com/api/job-board-api');
    if (!res.ok) throw new Error(`Arbeitnow respondió ${res.status}`);
    const body = (await res.json()) as { data?: ArbeitnowJob[] };
    const jobs: ConnectorOpportunity[] = (body.data ?? [])
      .filter((job) => job.company_name && job.title && job.url)
      .map((job) => ({
        company: { name: job.company_name! },
        title: job.title!,
        description: job.description,
        technologies: job.tags ?? [],
        modality: job.remote ? 'remote' : undefined,
        location: job.location || undefined,
        contractType: mapContractType(job.job_types),
        originalUrl: job.url!,
        publishedAt: job.created_at ? new Date(job.created_at * 1000) : undefined,
      }));
    return jobs.filter((job) => matchesFilters(job, filters));
  },
};
