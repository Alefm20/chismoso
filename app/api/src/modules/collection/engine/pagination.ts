import type { Recipe } from '../recipe/recipe.types.js';
import { parseWebUrl } from '../recipe/site-url.js';
import type { RawValue } from './extract-json-api.js';
import { loadDocument } from './load-document.js';

type ParamPagination = Extract<Recipe['pagination'], { type: 'param' }>;

/** URL de la página `index` (0 es la primera, que se lee tal cual). */
export function nextParamUrl(
  firstUrl: string,
  pagination: Readonly<ParamPagination>,
  index: number,
): string {
  const url = new URL(firstUrl);
  url.searchParams.set(
    pagination.param,
    String(pagination.start + pagination.step * index),
  );
  return url.toString();
}

// Enlaces que no llevan a ninguna parte: así queda «siguiente» al final.
const DEAD_LINK = /^(#|javascript:\s*(void\s*\(?\s*0?\s*\)?)?\s*;?)?$/i;

/** Sin `url` ni `error`: era la última página. */
export function nextLink(
  values: RawValue[],
  pageUrl: string,
): { url?: string; error?: string } {
  const live = values.filter((v) => !DEAD_LINK.test(v.text.trim()));
  if (live.length === 0) return {};
  const urls = new Set(
    live.map((v) => parseWebUrl(v.text, pageUrl)?.toString()),
  );
  const [url] = urls;
  if (urls.size > 1)
    return { error: 'el enlace a la página siguiente es ambiguo' };
  return url
    ? { url }
    : { error: 'el enlace a la página siguiente no es una URL web' };
}

/** `undefined` si el contenido no es un sitemap. */
export function parseSitemap(
  xml: string,
): { sitemaps: string[]; pages: string[] } | undefined {
  const $ = loadDocument(xml, 'xml');
  // Se busca solo en la raíz: un selector sobre miles de raíces es cuadrático.
  const root = $.root()
    .contents()
    .toArray()
    .find((n) => n.type === 'tag' && /^(urlset|sitemapindex)$/.test(n.name));
  if (!root) return undefined;
  const read = (entry: string) =>
    $(root)
      .children(entry)
      .children('loc')
      .toArray()
      .map((el) => $(el).text().trim())
      .filter(Boolean);
  return { sitemaps: read('sitemap'), pages: read('url') };
}
