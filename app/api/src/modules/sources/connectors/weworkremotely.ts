import { matchesFilters, type ConnectorFilters } from './filter.js';
import type { ConnectorOpportunity, SourceConnector } from './types.js';

// RSS pública oficial (RULE-008). Sin librería XML nueva (no estaba en el
// plan aprobado): el feed tiene una estructura fija y conocida, basta un
// parseo de texto por <item>.
function extractTag(xml: string, tag: string): string | undefined {
  const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!match) return undefined;
  return decodeEntities(match[1].replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim());
}

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function mapContractType(type: string | undefined): 'full_time' | 'part_time' | 'hourly' | undefined {
  const lower = (type ?? '').toLowerCase();
  if (lower.includes('part')) return 'part_time';
  if (lower.includes('full')) return 'full_time';
  if (lower.includes('contract') || lower.includes('freelance')) return 'hourly';
  return undefined;
}

// "Company: Title" es la convención de títulos de We Work Remotely.
function splitCompanyAndTitle(raw: string): { company: string; title: string } {
  const idx = raw.indexOf(':');
  if (idx === -1) return { company: 'Desconocida', title: raw };
  return { company: raw.slice(0, idx).trim(), title: raw.slice(idx + 1).trim() };
}

export const weWorkRemotelyConnector: SourceConnector = {
  sourceName: 'We Work Remotely',
  async fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]> {
    const res = await fetch('https://weworkremotely.com/remote-jobs.rss');
    if (!res.ok) throw new Error(`We Work Remotely respondió ${res.status}`);
    const xml = await res.text();
    const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
    const jobs = items
      .map((item) => {
        const rawTitle = extractTag(item, 'title');
        const link = extractTag(item, 'link');
        if (!rawTitle || !link) return null;
        const { company, title } = splitCompanyAndTitle(rawTitle);
        const pubDate = extractTag(item, 'pubDate');
        const type = extractTag(item, 'type');
        const region = extractTag(item, 'region');
        const job: ConnectorOpportunity = {
          company: { name: company },
          title,
          description: extractTag(item, 'description'),
          technologies: [],
          modality: 'remote',
          location: region,
          contractType: mapContractType(type),
          originalUrl: link,
          publishedAt: pubDate ? new Date(pubDate) : undefined,
        };
        return job;
      })
      .filter((job): job is ConnectorOpportunity => job !== null);
    return jobs.filter((job) => matchesFilters(job, filters));
  },
};
