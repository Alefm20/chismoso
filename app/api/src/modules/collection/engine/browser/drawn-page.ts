import type { CheerioAPI } from 'cheerio';
import { readsDetailPages } from '../../recipe/recipe.schema.js';
import type { FieldSource, Recipe } from '../../recipe/recipe.types.js';
import { cssValues, htmlUnits, loadHtml, pageUnit } from '../extract-html.js';
import { jsonLdUnits } from '../extract-jsonld.js';

// Una página de error es pequeña; no se analiza dos veces una grande.
const MAX_LENGTH = 1_000_000;
const MAX_BODY_TEXT = 300;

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
const CODE_FIRST = new RegExp(
  `^(?:http )?${CODE}[\\s:.–—-]*(?:${REASON}|error)(?!\\w)`,
);
const ERROR_FIRST = new RegExp(`^(?:http )?error[\\s:#]*(?:http )?${CODE}\\b`);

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
    const status = headings($).map(statusIn).find(Boolean);
    return status && !offersProduct($, recipe) ? status : undefined;
  } catch {
    return undefined; // ilegible: el motor lo anota al interpretarla
  }
}

function headings($: CheerioAPI): string[] {
  const read = (path: string) =>
    cssValues($, $.root(), path).map(({ text }) =>
      text.replace(/\s+/g, ' ').trim().toLowerCase(),
    );
  const titles = read('title').flatMap((title) => title.split(/ [|–—·-] /));
  const body = read('body').concat(read(':scope'));
  return [
    ...titles,
    ...read('h1, h2'),
    ...body.filter((text) => text.length <= MAX_BODY_TEXT),
  ];
}

function statusIn(text: string): number | undefined {
  const code = (CODE_FIRST.exec(text) ?? ERROR_FIRST.exec(text))?.[1];
  if (code) return Number(code);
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
    if (htmlUnits($, item.path).some((unit) => unit(proof).length > 0))
      return true;
  }
  if (fields.price.from === 'json-ld') return jsonLdUnits($).units.length > 0;
  return readsDetailPages(recipe) && pageUnit($)(fields.price).length > 0;
}
