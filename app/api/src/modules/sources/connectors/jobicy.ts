import { matchesFilters, type ConnectorFilters } from './filter.js';
import type { ConnectorOpportunity, SourceConnector } from './types.js';

// API v2 pública oficial (RULE-008); pide atribución y enlace a la oferta original.
interface JobicyJob {
  id?: number;
  url?: string;
  jobTitle?: string;
  companyName?: string;
  jobIndustry?: string[];
  jobType?: string[];
  jobGeo?: string;
  jobExcerpt?: string;
  jobDescription?: string;
  pubDate?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
}

function mapContractType(jobType: string[] | undefined): 'full_time' | 'part_time' | 'hourly' | undefined {
  const joined = (jobType ?? []).join(' ').toLowerCase();
  if (joined.includes('part')) return 'part_time';
  if (joined.includes('full')) return 'full_time';
  if (joined.includes('hour') || joined.includes('freelance') || joined.includes('contract')) return 'hourly';
  return undefined;
}

export const jobicyConnector: SourceConnector = {
  sourceName: 'Jobicy',
  async fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]> {
    const res = await fetch('https://jobicy.com/api/v2/remote-jobs?count=50');
    if (!res.ok) throw new Error(`Jobicy respondió ${res.status}`);
    const body = (await res.json()) as { jobs?: JobicyJob[] };
    const jobs: ConnectorOpportunity[] = (body.jobs ?? [])
      .filter((job) => job.companyName && job.jobTitle && job.url)
      .map((job) => ({
        company: { name: job.companyName! },
        title: job.jobTitle!,
        description: job.jobDescription ?? job.jobExcerpt,
        technologies: job.jobIndustry ?? [],
        modality: 'remote',
        location: job.jobGeo || undefined,
        salaryMin: job.salaryMin,
        salaryMax: job.salaryMax,
        salaryCurrency: job.salaryCurrency,
        contractType: mapContractType(job.jobType),
        originalUrl: job.url!,
        publishedAt: job.pubDate ? new Date(job.pubDate) : undefined,
      }));
    return jobs.filter((job) => matchesFilters(job, filters));
  },
};
