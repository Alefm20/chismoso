import type { Availability, Condition } from '../recipe/recipe.types.js';

export type Parsed<T> =
  { value: T } | { error: 'AMBIGUOUS' | 'INVALID'; message: string };

const invalid = (message: string) => ({ error: 'INVALID' as const, message });
const ambiguous = (message: string) => ({
  error: 'AMBIGUOUS' as const,
  message,
});

export const MAX_FIELD_TEXT = 500;
const HARD_SPACE = '\u00a0\u2007\u2009\u202f';
const CURRENCY = String.raw`(?:us\$|\$|€|(?:usd|cup|mn|mlc|eur)(?![a-z]))`;
// Etiqueta, moneda, número y moneda; cualquier otra cosa invalida el importe.
// El salto de línea separa elementos de la página: nunca va dentro del número.
const AMOUNT = new RegExp(
  String.raw`^(?:(precio|price|pvp)(?![a-z])[\s:]*)?(?:${CURRENCY}\s*)*(\d(?:[\d., ${HARD_SPACE}]*\d)?)(?:\s*${CURRENCY})*(?:\s*c\/u)?\.?$`,
  'i',
);

/**
 * Importe como texto decimal canónico (sin ceros sobrantes). `decimal` es el
 * separador que fija la receta; sin él, «1.234» y «1 200» son ambiguos.
 */
export function parseAmount(text: string, decimal?: '.' | ','): Parsed<string> {
  const clean = text.trim();
  if (clean.length > MAX_FIELD_TEXT) return invalid('texto demasiado largo');
  if (/(?<!\p{L})(desde|a partir de|from|starting at)(?!\p{L})/iu.test(clean))
    return invalid('es un precio mínimo, no el precio');
  const match = AMOUNT.exec(clean);
  if (!match) {
    const numbers = clean.match(/\d+(?:[.,]\d+)*/g) ?? [];
    return numbers.length > 1
      ? ambiguous('hay varios importes')
      : invalid('no es un importe reconocible');
  }
  const [, label, written] = match;
  // «1 250.00»: el punto decimal aclara que es un solo importe.
  const clear = /^\d{1,3}( \d{3})+\.\d{2}$/.test(written);
  if (written.includes(' ') && !clear && (!decimal || label))
    return ambiguous(`«${written}»: ¿un importe o varios números?`);
  const token = written.replace(new RegExp(`[${HARD_SPACE}]`, 'g'), ' ');

  const mark = decimal ?? decimalMark(token);
  if (mark === 'AMBIGUOUS') return ambiguous(`«${token}»: ¿miles o decimales?`);
  const [whole, fraction = '', ...rest] = mark ? token.split(mark) : [token];
  const grouped =
    /^\d+$/.test(whole) || /^\d{1,3}([., ])\d{3}(\1\d{3})*$/.test(whole);
  if (rest.length > 0 || !grouped || !/^\d*$/.test(fraction))
    return invalid('formato de importe no reconocido');
  const value = canonicalDecimal(whole.replace(/\D/g, ''), fraction);
  return value === '0'
    ? invalid('importe 0: suele significar «consultar»')
    : { value };
}

/** Separador decimal que se deduce del propio número, si no deja dudas. */
function decimalMark(token: string): string | undefined {
  const used = [...new Set(token.match(/[.,]/g) ?? [])];
  if (used.length === 0) return undefined;
  if (used.length === 2)
    return token[Math.max(token.lastIndexOf('.'), token.lastIndexOf(','))];
  const [head, ...groups] = token.split(used[0]);
  if (groups.length > 1) return used[0] === '.' ? ',' : '.';
  const thousandsLike = groups[0].length === 3 && /^[1-9]\d{0,2}$/.test(head);
  return thousandsLike ? 'AMBIGUOUS' : used[0];
}

function canonicalDecimal(whole: string, fraction: string): string {
  const cents = fraction.replace(/0+$/, '');
  return (whole.replace(/^0+(?=\d)/, '') || '0') + (cents ? `.${cents}` : '');
}

/** Compara dos textos decimales positivos sin convertirlos a float. */
export function compareDecimals(a: string, b: string): number {
  const [[wholeA, fracA = ''], [wholeB, fracB = '']] = [
    a.split('.'),
    b.split('.'),
  ];
  const scale = Math.max(fracA.length, fracB.length);
  const [x, y] = [
    BigInt(wholeA + fracA.padEnd(scale, '0')),
    BigInt(wholeB + fracB.padEnd(scale, '0')),
  ];
  return x < y ? -1 : x > y ? 1 : 0;
}

const CURRENCIES: [string, RegExp][] = [
  ['USD', /(?<![a-z])usd(?![a-z])|(?<![a-z])us\$/i],
  ['CUP', /(?<!\p{L})(cup|mn)(?!\p{L})/iu],
  ['MLC', /(?<![a-z])mlc(?![a-z])/i],
  ['EUR', /€|(?<![a-z])eur(?![a-z])/i],
];

/** Monedas nombradas sin duda en el texto; «$» solo no cuenta. */
export function currenciesIn(text: string): string[] {
  return CURRENCIES.filter(([, pattern]) => pattern.test(text)).map(
    ([code]) => code,
  );
}

/** Código de moneda. «$» solo es ambiguo: en Cuba vale para CUP y para USD. */
export function parseCurrency(text: string): Parsed<string> {
  const found = currenciesIn(text);
  if (found.length === 1) return { value: found[0] };
  if (found.length > 1) return ambiguous(`varias monedas: ${found.join(', ')}`);
  if (text.includes('$')) return ambiguous('«$» puede ser CUP o USD');
  return invalid('moneda no reconocida');
}

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/^https?:\/\/schema\.org\//, '')
    .replace(/\s+/g, ' ')
    .trim();

const NOT_YET =
  /proximamente|coming soon|disponible (pronto|en breve|a partir|desde)|available (soon|from)|casi agotad|almost sold|no (esta )?agotad/;
const OUT_OF_STOCK =
  /outofstock|soldout|out of stock|sold out|discontinued|unavailable|indisponible|(not|no longer)( currently)? (available|in stock)|agotad[oa]s?|fuera de stock|sin (stock|existencias?)( disponibles?)?|(?<!\w)no (quedan?|hay|esta|tenemos)?( ?(mas|unidades|articulos|existencias?|stock|disponibles?))+|(?<!\w)(disponibles?|stock|existencias?|unidades)( disponibles?)?( ?: ?| )0(?![\d.,])|(?<![\d.,])0 (unidades|disponibles?|en stock|in stock)( disponibles?)?/g;
const SAYS_AVAILABLE = /disponible|available|in ?stock|en stock/;
const STOCK_COUNT = /^(stock|existencias?|unidades) ?:? ?\d+$/;
const IN_STOCK =
  /^((quedan?|solo|only|mas de) )*(\d+ )?(instock|limitedavailability|instoreonly|onlineonly|in stock|en stock|en existencia|disponibles?|available|hay (existencias?|stock)|unidades|unidades disponibles|unidades en stock)( ?[:(]? ?\d+( unidades)? ?\)?)?[.!]?$/;

/** Solo textos conocidos: lo dudoso queda con error, nunca como agotado. */
export function parseAvailability(text: string): Parsed<Availability> {
  if (text.length > MAX_FIELD_TEXT) return invalid('texto demasiado largo');
  const value = plain(text).replace(
    /^((disponibilidad|availability) ?: ?|producto )/,
    '',
  );
  if (/^0+$|^false$/.test(value)) return { value: 'OUT_OF_STOCK' };
  if (/^\d+$|^true$/.test(value)) return { value: 'IN_STOCK' };
  if (NOT_YET.test(value)) return invalid('no dice si está disponible ahora');
  if (/pre-?order|back-?order|preventa|por encargo/.test(value))
    return { value: 'PREORDER' };
  const rest = value.replace(OUT_OF_STOCK, '|');
  if (rest !== value)
    return SAYS_AVAILABLE.test(rest)
      ? ambiguous('dice a la vez disponible y agotado')
      : { value: 'OUT_OF_STOCK' };
  if (STOCK_COUNT.test(value) || (IN_STOCK.test(value) && value !== 'unidades'))
    return { value: 'IN_STOCK' };
  return invalid('disponibilidad no reconocida');
}

export function parseCondition(text: string): Parsed<Condition> {
  if (text.length > MAX_FIELD_TEXT) return invalid('texto demasiado largo');
  const value = plain(text).replace(/como nuev[oa]/g, 'usado');
  if (/^no\b|\bno es\b|\bnot\b/.test(value))
    return invalid('estado expresado en negativo');
  const found: Condition[] = [];
  if (/reacondicionad|refurbished|remanufacturad/.test(value))
    found.push('REFURBISHED');
  if (/\busad[oa]|\bused|segunda mano/.test(value)) found.push('USED');
  if (/\b(nuev[oa]s?|new|newcondition)\b/.test(value)) found.push('NEW');
  if (found.length > 1) return ambiguous('estado contradictorio');
  return found.length ? { value: found[0] } : invalid('estado no reconocido');
}
