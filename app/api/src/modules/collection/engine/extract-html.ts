import type { Cheerio, CheerioAPI } from 'cheerio';
import { distinct, type RawValue, type Unit } from './extract-json-api.js';
import { loadDocument } from './load-document.js';

type Selection = Cheerio<any>;

/** Lanza si la página anida demasiado. */
export function loadHtml(html: string): CheerioAPI {
  return loadDocument(html, 'html');
}

const MAX_TEXT = 4000;
const HIDDEN = new Set(['script', 'style', 'noscript', 'template']);
// Lo que solo entiende `find`: combinador inicial, `:scope` y posicionales.
const ONLY_FIND =
  /(^|,)\s*[>+~]|:scope|:(first|last|eq|nth|gt|lt|even|odd)(?![\w-])/;

/** Valores distintos de un selector dentro de `root` (`:scope` es el propio contenedor). */
export function cssValues(
  $: CheerioAPI,
  root: Selection,
  path: string,
  attr?: string,
): RawValue[] {
  const values = select(root, path).map((el): RawValue =>
    attr ? { text: ($(el).attr(attr) ?? '').trim() } : visibleText(el),
  );
  return distinct(values.filter((value) => value.text));
}

// `find` parte de cada hijo directo y con miles es cuadrático; con `:scope`
// parte solo del contenedor, que hay que quitar si también cumple el selector.
// La página entera tiene un único hijo (ver `loadDocument`): ahí basta `find`.
function select(root: Selection, path: string): any[] {
  const own = root[0];
  if (path === ':scope') return root.toArray();
  if (own?.type === 'root' || ONLY_FIND.test(path))
    return root.find(path).toArray();
  return root
    .find(`:scope :is(${path})`)
    .toArray()
    .filter((el) => el !== own);
}

// Un salto de línea entre elementos: «<del>10</del><ins>990</ins>» no es 10990.
// Los espacios duros se conservan: distinguen los miles de dos números sueltos.
function visibleText(element: any): RawValue {
  const parts: string[] = [];
  const pending = [element];
  let length = 0;
  while (pending.length > 0 && length <= MAX_TEXT) {
    const node = pending.pop();
    if (node.type === 'text') {
      const part = node.data
        .replace(/[^\S\u00a0\u2007\u2009\u202f]+/g, ' ')
        .trim();
      if (part) parts.push(part);
      length += part.length;
    } else if (node.children && !HIDDEN.has(node.name))
      for (let i = node.children.length - 1; i >= 0; i--)
        pending.push(node.children[i]);
  }
  const text = parts.join('\n');
  return length > MAX_TEXT
    ? { text: text.slice(0, MAX_TEXT), cut: true }
    : { text };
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
