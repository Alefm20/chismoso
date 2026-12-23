import type { ConnectorOpportunity } from './types.js';

// Criterios de una SearchDefinition (terms/zones/technologies), tal como
// quedan en DiscoveryRun.paramsSnapshot (search-definitions.service.ts).
export interface ConnectorFilters {
  terms?: string[];
  zones?: string[];
  technologies?: string[];
}

const REMOTE_WORDS = ['remoto', 'remote'];

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function matchesTechnologies(job: ConnectorOpportunity, technologies: string[]): boolean {
  const jobTechs = new Set(job.technologies.map(normalize));
  return technologies.some((t) => jobTechs.has(normalize(t)));
}

function matchesTerms(job: ConnectorOpportunity, terms: string[]): boolean {
  const haystack = normalize(`${job.title} ${job.description ?? ''}`);
  return terms.some((t) => haystack.includes(normalize(t)));
}

function matchesZones(job: ConnectorOpportunity, zones: string[]): boolean {
  const location = job.location ? normalize(job.location) : '';
  return zones.some((zone) => {
    const normalizedZone = normalize(zone);
    if (REMOTE_WORDS.includes(normalizedZone)) {
      return job.modality ? normalize(job.modality) === 'remote' : false;
    }
    return location.includes(normalizedZone);
  });
}

// AND entre los filtros presentes; un filtro vacío o ausente no restringe.
export function matchesFilters(job: ConnectorOpportunity, filters?: ConnectorFilters): boolean {
  if (!filters) return true;
  if (filters.technologies?.length && !matchesTechnologies(job, filters.technologies)) return false;
  if (filters.terms?.length && !matchesTerms(job, filters.terms)) return false;
  if (filters.zones?.length && !matchesZones(job, filters.zones)) return false;
  return true;
}
