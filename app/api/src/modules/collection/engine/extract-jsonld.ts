import type { CheerioAPI } from 'cheerio';
import { identityUrl, parseWebUrl } from '../recipe/site-url.js';
import {
  distinct,
  parseJson,
  type Unit,
  valuesAt,
} from './extract-json-api.js';

const CONTAINERS = ['@graph', 'mainEntity', 'itemListElement', 'item'];
const MAX_DEPTH = 8;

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
      if (text.includes('Product')) broken = true;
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
 * Ficha: el producto que declara la URL de la página o, si ninguno, los que no
 * declaran ninguna (si difieren, sus campos quedan ambiguos). Uno que declara
 * otra URL nunca se lee como si fuera el de esta página.
 */
export function jsonLdPageUnit(
  $: CheerioAPI,
  pageUrl: string,
): { unit: Unit } | { problem: 'BROKEN' | 'URL_MISMATCH' } {
  const { products, broken } = findProducts($);
  if (broken) return { problem: 'BROKEN' };
  const identity = identityUrl(new URL(pageUrl));
  const declared = products.map((product) => valuesAt(product, 'url'));
  const own = products.filter((_, i) =>
    declared[i].some(({ text }) => {
      const url = parseWebUrl(text, pageUrl);
      return url !== undefined && identityUrl(url) === identity;
    }),
  );
  if (own.length > 0) return { unit: unitOf(own) };
  const unnamed = products.filter((_, i) => declared[i].length === 0);
  if (products.length > 0 && unnamed.length === 0)
    return { problem: 'URL_MISMATCH' };
  return { unit: unitOf(unnamed) };
}
