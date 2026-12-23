import { load } from 'cheerio';
import type { Recipe } from '../recipe/recipe.types.js';
import { parseWebUrl } from '../recipe/site-url.js';
import type { RawValue } from './extract-json-api.js';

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

/** Sin `url` ni `error`: era la última página. */
export function nextLink(
  values: RawValue[],
  pageUrl: string,
): { url?: string; error?: string } {
  if (values.length === 0) return {};
  const urls = new Set(
    values.map((v) => parseWebUrl(v.text, pageUrl)?.toString()),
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
  const $ = load(xml, { xml: true });
  if ($('urlset, sitemapindex').length === 0) return undefined;
  const read = (selector: string) =>
    $(selector)
      .toArray()
      .map((el) => $(el).text().trim())
      .filter(Boolean);
  return {
    sitemaps: read('sitemapindex > sitemap > loc'),
    pages: read('urlset > url > loc'),
  };
}
