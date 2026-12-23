import type { Cheerio, CheerioAPI } from 'cheerio';
import { distinct, type RawValue, type Unit } from './extract-json-api.js';
import { jsonLdPageUnit } from './extract-jsonld.js';

type Selection = Cheerio<any>;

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
    .map((el) => (attr ? ($(el).attr(attr) ?? '').trim() : visibleText($(el))));
  return distinct(values.filter(Boolean).map((text) => ({ text })));
}

// Un salto de línea entre elementos: «<del>10</del><ins>990</ins>» no es 10990.
function visibleText(element: Selection): string {
  const copy = element.clone();
  copy.find('script, style, noscript, template').remove();
  const parts: string[] = [];
  const walk = (nodes: any[]) => {
    for (const node of nodes) {
      if (node.type === 'text')
        parts.push(node.data.replace(/\s+/g, ' ').trim());
      else if (node.children) walk(node.children);
    }
  };
  walk(copy.toArray());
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

/** Ficha: la página entera, con campos por selector o por JSON-LD. */
export function pageUnit($: CheerioAPI, url: string): Unit {
  const jsonLd = jsonLdPageUnit($, url);
  return (source) =>
    source.from === 'css'
      ? cssValues($, $.root(), source.path, source.attr)
      : jsonLd(source);
}
