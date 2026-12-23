import type { CheerioAPI } from 'cheerio';
import { canonicalUrl, parseWebUrl } from '../recipe/site-url.js';
import {
  distinct,
  parseJson,
  type Unit,
  valuesAt,
} from './extract-json-api.js';

const CONTAINERS = ['@graph', 'mainEntity', 'itemListElement', 'item'];
const MAX_DEPTH = 8;

/** Productos declarados en los bloques JSON-LD; un bloque roto se salta. */
function findProducts($: CheerioAPI): unknown[] {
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
    try {
      walk(parseJson($(script).text()), 0);
    } catch {
      /* bloque roto: puede haber otro válido */
    }
  });
  return found;
}

const unitOf =
  (products: unknown[]): Unit =>
  (source) =>
    source.from === 'constant'
      ? [{ text: source.path }]
      : distinct(products.flatMap((product) => valuesAt(product, source.path)));

/** Listado: un elemento por producto. */
export function jsonLdUnits($: CheerioAPI): Unit[] {
  return findProducts($).map((product) => unitOf([product]));
}

/**
 * Ficha: el producto cuya `url` es la de la página. Si ninguno coincide se
 * leen todos y, si difieren, el campo queda como ambiguo.
 */
export function jsonLdPageUnit($: CheerioAPI, pageUrl: string): Unit {
  const products = findProducts($);
  const own = products.filter((product) => {
    const url = parseWebUrl(valuesAt(product, 'url')[0]?.text ?? '', pageUrl);
    return (
      valuesAt(product, 'url').length > 0 &&
      url &&
      canonicalUrl(url) === canonicalUrl(new URL(pageUrl))
    );
  });
  return unitOf(own.length > 0 ? own : products);
}
