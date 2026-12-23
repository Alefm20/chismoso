import { matchesFilters, type ConnectorFilters } from './filter.js';
import { htmlToText, PORTAL_USER_AGENT } from './html.js';
import type { ConnectorOpportunity, SourceConnector } from './types.js';

// Hilo mensual «Ask HN: Who is hiring?» vía la API pública de Algolia (sin
// clave). Cada comentario de primer nivel es una oferta con la convención
// «Empresa | Puesto | Lugar | REMOTE | …» en la primera línea.
const ALGOLIA = 'https://hn.algolia.com/api/v1';
const MAX_PAGES = 3;

interface HnComment {
  objectID: string;
  parent_id?: number;
  comment_text?: string;
  created_at: string;
}

export function parseHnJob(comment: HnComment): ConnectorOpportunity | null {
  const text = htmlToText(comment.comment_text);
  const [firstLine, ...rest] = text.split('\n');
  const parts = firstLine.split('|').map((p) => p.trim()).filter(Boolean);
  // Sin «|» en la primera línea no sigue la convención: no es una oferta.
  if (parts.length < 2) return null;
  const [company, title, ...others] = parts;
  const location = others.find((p) => !/^https?:/i.test(p) && !/remote|onsite|on-site|full[- ]?time|part[- ]?time|\$|€|£/i.test(p));
  return {
    company: { name: company.slice(0, 200) },
    title: title.slice(0, 300),
    description: [firstLine, ...rest].join('\n').trim() || undefined,
    technologies: [],
    modality: /remote/i.test(firstLine) ? 'remote' : /hybrid/i.test(firstLine) ? 'hybrid' : undefined,
    location: location?.slice(0, 200),
    originalUrl: `https://news.ycombinator.com/item?id=${comment.objectID}`,
    publishedAt: comment.created_at ? new Date(comment.created_at) : undefined,
  };
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': PORTAL_USER_AGENT } });
  if (!res.ok) throw new Error(`HN (Algolia) respondió ${res.status}`);
  return (await res.json()) as T;
}

export const hnWhoIsHiringConnector: SourceConnector = {
  sourceName: 'HN Who is hiring',
  async fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]> {
    const threads = await getJson<{ hits: { objectID: string; title?: string }[] }>(
      `${ALGOLIA}/search_by_date?tags=story,author_whoishiring&hitsPerPage=5`,
    );
    const thread = threads.hits.find((h) => /who is hiring/i.test(h.title ?? ''));
    if (!thread) throw new Error('HN: no se encontró el hilo «Who is hiring?» más reciente');

    const comments: HnComment[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const body = await getJson<{ hits: HnComment[]; nbPages: number }>(
        `${ALGOLIA}/search_by_date?tags=comment,story_${thread.objectID}&hitsPerPage=1000&page=${page}`,
      );
      comments.push(...body.hits);
      if (page + 1 >= body.nbPages) break;
    }
    return comments
      .filter((c) => String(c.parent_id) === thread.objectID)
      .map(parseHnJob)
      .filter((j): j is ConnectorOpportunity => j !== null)
      .filter((j) => matchesFilters(j, filters));
  },
};
