import { type Cheerio, type CheerioAPI, load } from 'cheerio';
import { distinct, type RawValue, type Unit } from './extract-json-api.js';
import { assertShallow } from './nesting.js';

type Selection = Cheerio<any>;

/** Analiza el HTML; lanza si anida miles de elementos. */
export function loadHtml(html: string): CheerioAPI {
  assertShallow(html, 'html');
  return load(html);
}

/** Valores distintos de un selector dentro de `root` (`:scope` es el propio contenedor). */
export function cssValues(
  $: CheerioAPI,
  root: Selection,
  path: string,
  attr?: string,
): RawValue[] {
  const matches = path === ':scope' ? root : root.find(path);
  const values = matches
    .toArray()
    .map((el) => (attr ? ($(el).attr(attr) ?? '').trim() : visibleText(el)));
  return distinct(values.filter(Boolean).map((text) => ({ text })));
}

const HIDDEN = new Set(['script', 'style', 'noscript', 'template']);

// Un salto de línea entre elementos: «<del>10</del><ins>990</ins>» no es 10990.
// Los espacios duros se conservan: distinguen los miles de dos números sueltos.
function visibleText(element: any): string {
  const parts: string[] = [];
  const pending = [element];
  while (pending.length > 0) {
    const node = pending.pop();
    if (node.type === 'text')
      parts.push(
        node.data.replace(/[^\S\u00a0\u2007\u2009\u202f]+/g, ' ').trim(),
      );
    else if (node.children && !HIDDEN.has(node.name))
      for (let i = node.children.length - 1; i >= 0; i--)
        pending.push(node.children[i]);
  }
  return parts.filter(Boolean).join('\n');
}

/** Listado: un elemento por contenedor. */
export function htmlUnits($: CheerioAPI, container: string): Unit[] {
  return $(container)
    .toArray()
    .map(
      (el): Unit =>
        (source) =>
          source.from === 'constant'
            ? [{ text: source.path }]
            : cssValues($, $(el), source.path, source.attr),
    );
}

/** Ficha: la página entera, con campos por selector o del producto JSON-LD. */
export function pageUnit($: CheerioAPI, jsonLd?: Unit): Unit {
  return (source) => {
    if (source.from === 'constant') return [{ text: source.path }];
    if (source.from === 'json-ld') return jsonLd?.(source) ?? [];
    return cssValues($, $.root(), source.path, source.attr);
  };
}
