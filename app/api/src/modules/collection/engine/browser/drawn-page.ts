import type { CheerioAPI } from 'cheerio';
import { readsDetailPages } from '../../recipe/recipe.schema.js';
import type { FieldSource, Recipe } from '../../recipe/recipe.types.js';
import { htmlUnits, loadHtml, pageUnit } from '../extract-html.js';
import { jsonLdUnits } from '../extract-jsonld.js';

// Una página de error es pequeña: una grande no se analiza dos veces, y con
// etiquetas sin cerrar el coste se multiplicaría por cada elemento.
const MAX_LENGTH = 1_000_000;
const MAX_ELEMENTS = 10_000;
const MAX_HEADING_NODES = 200;
const PRODUCTS_BUDGET_MS = 250;
const MAX_BODY_TEXT = 300;
/** Página con solo una frase y, como mucho, algún enlace para volver. */
const MAX_PHRASE_PAGE = 60;

const REASONS: [RegExp, number][] = [
  [/forbidden|prohibido|access denied|acceso (?:denegado|prohibido)/, 403],
  [/too many requests|demasiad[ao]s (?:solicitudes|peticiones)/, 429],
  [/internal server error|error interno(?: del servidor)?/, 500],
  [/bad gateway/, 502],
  [
    /service (?:temporarily )?unavailable|servicio (?:temporalmente )?no disponible/,
    503,
  ],
  [/gateway time-?out/, 504],
];
const REASON = REASONS.map(([reason]) => reason.source).join('|');
const CODE = '(403|429|5\\d\\d)';
// «429 Too Many Requests» y «Error 429», pero no un «429» suelto.
const CODE_FIRST = new RegExp(`^${CODE}[\\s:.–—-]*(?:${REASON}|error)(?!\\w)`);
// También «HTTP 429», «HTTP Status 403» y «Error code 429».
const CODE_LAST = new RegExp(
  `^(?:http(?: status)?|(?:http )?error(?: code)?)[\\s:#]*(?:http )?${CODE}\\b`,
);

// Titulares que solo puede escribir quien bloquea: valen sin código y con más
// texto debajo. «Prohibido» no está: también es el nombre de un perfume.
const BLOCK_HEADINGS: [RegExp, number][] = [
  [/^(?:access denied|acceso denegado)[.!]?$/, 403],
  [
    /^(?:too many requests|rate limit(?:ed| exceeded)|demasiad[ao]s (?:solicitudes|peticiones))[.!]?$/,
    429,
  ],
];

/**
 * Maxun no dice el estado HTTP de lo que dibuja: si la tienda le contesta con
 * una página de error 403, 429 o 5xx, solo se sabe leyéndola. Una página que
 * ofrece los productos de la receta nunca se toma por un error.
 */
export function drawnErrorStatus(
  html: string,
  recipe: Recipe,
): number | undefined {
  if (html.length > MAX_LENGTH) return undefined;
  try {
    const $ = loadHtml(html);
    if ($('*').length > MAX_ELEMENTS) return undefined;
    const status =
      headings($).map(statusIn).find(Boolean) ?? loneReason($.root()[0]);
    return status && !offersProduct($, recipe) ? status : undefined;
  } catch {
    return undefined; // ilegible: el motor lo anota al interpretarla
  }
}

function headings($: CheerioAPI): string[] {
  const titles = $('title')
    .toArray()
    .flatMap((el) =>
      textOf(el, NOT_TEXT, MAX_HEADING_NODES).split(/ [|–—·-] /),
    );
  const inBody = $('h1, h2')
    .toArray()
    .map((el) => textOf(el, NOT_TEXT, MAX_HEADING_NODES));
  const body = textOf($.root()[0], NOT_CONTENT);
  return [
    ...titles,
    ...inBody,
    ...(body.length <= MAX_BODY_TEXT ? [body] : []),
  ];
}

const NOT_TEXT = new Set(['script', 'style', 'noscript', 'template']);
const NOT_CONTENT = new Set([...NOT_TEXT, 'title']);
const NOT_CONTENT_NOR_LINK = new Set([...NOT_CONTENT, 'a']);

/** Texto en minúsculas y en una línea; se corta al pasar de `maxNodes`. */
function textOf(
  element: any,
  excluded: Set<string>,
  maxNodes = Infinity,
): string {
  const parts: string[] = [];
  const pending = [element];
  let length = 0;
  for (let i = 0; pending.length > 0 && i < maxNodes; i++) {
    const node = pending.pop();
    if (node.type === 'text') {
      const part = node.data.replace(/\s+/g, ' ').trim();
      if (part) parts.push(part);
      length += part.length;
      if (length > MAX_BODY_TEXT) break;
    } else if (node.children && !excluded.has(node.name))
      for (let c = node.children.length - 1; c >= 0; c--)
        pending.push(node.children[c]);
  }
  return parts.join(' ').toLowerCase();
}

function statusIn(text: string): number | undefined {
  const code = (CODE_FIRST.exec(text) ?? CODE_LAST.exec(text))?.[1];
  if (code) return Number(code);
  return BLOCK_HEADINGS.find(([heading]) => heading.test(text))?.[1];
}

/**
 * «Prohibido» también puede ser un perfume agotado: sin código, la frase solo
 * cuenta si la página no dice nada más, salvo enlaces.
 */
function loneReason(root: any): number | undefined {
  if (textOf(root, NOT_CONTENT).length > MAX_PHRASE_PAGE) return undefined;
  const text = textOf(root, NOT_CONTENT_NOR_LINK);
  return REASONS.find(([reason]) =>
    new RegExp(`^(?:${reason.source})[.!]?$`).test(text),
  )?.[1];
}

function offersProduct($: CheerioAPI, recipe: Recipe): boolean {
  const { item, fields } = recipe;
  if (item.path) {
    const proof: FieldSource =
      item.detail && item.link
        ? { ...item.link, attr: item.link.attr ?? 'href' }
        : fields.price;
    const deadline = performance.now() + PRODUCTS_BUDGET_MS;
    for (const unit of htmlUnits($, item.path))
      // Sin tiempo para saberlo no se afirma que sea un error.
      if (unit(proof).length > 0 || performance.now() > deadline) return true;
  }
  if (fields.price.from === 'json-ld') return jsonLdUnits($).units.length > 0;
  return readsDetailPages(recipe) && pageUnit($)(fields.price).length > 0;
}
