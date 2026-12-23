import type { CheerioAPI } from 'cheerio';
import { identityUrl, parseWebUrl, sameSite } from '../recipe/site-url.js';
import {
  distinct,
  parseJson,
  type Unit,
  valuesAt,
} from './extract-json-api.js';

const CONTAINERS = ['@graph', 'mainEntity', 'itemListElement', 'item'];
const MAX_DEPTH = 8;
// Los mismos tipos que admite `walk`; JSON permite escribir «/» como «\\/».
const BROKEN_PRODUCT = /"(https?:(\\?\/){2}schema\.org\\?\/)?Product"/;

/** `broken`: un bloque que habla de un producto no se pudo leer. */
function findProducts($: CheerioAPI): { products: unknown[]; broken: boolean } {
  let broken = false;
  const found: unknown[] = [];
  const walk = (node: unknown, depth: number) => {
    if (depth > MAX_DEPTH || typeof node !== 'object' || node === null) return;
    if (Array.isArray(node)) return node.forEach((n) => walk(n, depth + 1));
    if (
      valuesAt(node, '@type').some((t) =>
        /^(https?:\/\/schema\.org\/)?Product$/.test(t.text),
      )
    )
      found.push(node);
    else
      for (const key of CONTAINERS)
        if (Object.hasOwn(node, key))
          walk((node as Record<string, unknown>)[key], depth + 1);
  };
  $('script[type="application/ld+json"]').each((_, script) => {
    const text = $(script).text();
    try {
      walk(parseJson(text), 0);
    } catch {
      if (BROKEN_PRODUCT.test(text)) broken = true;
    }
  });
  return { products: found, broken };
}

const unitOf =
  (products: unknown[]): Unit =>
  (source) =>
    source.from === 'constant'
      ? [{ text: source.path }]
      : distinct(products.flatMap((product) => valuesAt(product, source.path)));

/** Listado: un elemento por producto. */
export function jsonLdUnits($: CheerioAPI): { units: Unit[]; broken: boolean } {
  const { products, broken } = findProducts($);
  return { units: products.map((product) => unitOf([product])), broken };
}

/**
 * Ficha: el producto que declara la URL de la página o la canónica. Solo si
 * ninguno declara URL se leen los que no la dicen (si difieren, sus campos
 * quedan ambiguos). Uno que declara otra nunca se lee como el de esta página.
 */
export function jsonLdPageUnit(
  $: CheerioAPI,
  pageUrl: string,
): { unit: Unit } | { problem: 'BROKEN' | 'URL_MISMATCH' } {
  const { products, broken } = findProducts($);
  const own = ownIdentities($, pageUrl);
  const declared = products.map((product) => valuesAt(product, 'url'));
  const matching = products.filter((_, i) =>
    declared[i].some(({ text }) => {
      const url = parseWebUrl(text, pageUrl);
      return url !== undefined && own.has(identityUrl(url));
    }),
  );
  if (matching.length > 0) return { unit: unitOf(matching) };
  if (declared.some((urls) => urls.length > 0))
    return { problem: 'URL_MISMATCH' };
  return broken ? { problem: 'BROKEN' } : { unit: unitOf(products) };
}

function ownIdentities($: CheerioAPI, pageUrl: string): Set<string> {
  const own = new Set([identityUrl(new URL(pageUrl))]);
  const href = $('link[rel="canonical"]').first().attr('href');
  const canonical = href ? parseWebUrl(href, pageUrl) : undefined;
  // Una canónica mal puesta en la portada no identifica a ningún producto.
  if (canonical && canonical.pathname !== '/' && sameSite(canonical, pageUrl))
    own.add(identityUrl(canonical));
  return own;
}
