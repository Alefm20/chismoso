import type { Availability, Condition } from '../recipe/recipe.types.js';

export type Parsed<T> =
  { value: T } | { error: 'AMBIGUOUS' | 'INVALID'; message: string };

const invalid = (message: string) => ({ error: 'INVALID' as const, message });
const ambiguous = (message: string) => ({
  error: 'AMBIGUOUS' as const,
  message,
});

// Dígitos con «.» o «,» dentro; un espacio solo une grupos de tres cifras.
// El salto de línea separa elementos de la página y nunca une.
const NUMBER = /\d+(?:[.,]\d+| (?=\d{3}(?!\d))\d{3})*/g;

/**
 * Importe como texto decimal canónico (sin ceros sobrantes). `decimal` es el
 * separador que fija la receta; sin él, «1.234» se devuelve como ambiguo.
 */
export function parseAmount(text: string, decimal?: '.' | ','): Parsed<string> {
  const clean = text.replace(/[\u00a0\u2007\u2009\u202f]/g, ' ');
  if (
    /(^|\s)[-−]\s?(US)?[$€]?\d/i.test(clean) &&
    !/\d\s*[-−]\s*\D?\d/.test(clean)
  )
    return invalid('importe negativo');
  if (/\d\s*%/.test(clean)) return invalid('contiene un porcentaje');
  const found = [...new Set(clean.match(NUMBER) ?? [])];
  if (found.length === 0) return invalid('no hay ningún importe');
  if (found.length > 1) return ambiguous('hay varios importes');

  const token = found[0];
  const used = [...new Set(token.match(/[.,]/g) ?? [])];
  let mark: string | undefined = decimal;
  if (!mark && used.length === 2)
    mark = token[Math.max(token.lastIndexOf('.'), token.lastIndexOf(','))];
  if (!mark && used.length === 1) {
    const [head, ...groups] = token.split(used[0]);
    const thousandsLike =
      groups.every((g) => g.length === 3) && /^[1-9]\d{0,2}$/.test(head);
    if (groups.length === 1 && thousandsLike)
      return ambiguous(`«${token}»: ¿miles o decimales?`);
    if (groups.length === 1) mark = used[0];
    else mark = used[0] === '.' ? ',' : '.';
  }

  const [whole, fraction = '', ...rest] = mark ? token.split(mark) : [token];
  const grouped =
    /^\d+$/.test(whole) || /^\d{1,3}([., ])\d{3}(\1\d{3})*$/.test(whole);
  if (rest.length > 0 || !grouped || !/^\d*$/.test(fraction))
    return invalid('formato de importe no reconocido');
  return { value: canonicalDecimal(whole.replace(/\D/g, ''), fraction) };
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
  ['CUP', /(?<!\p{L})cup(?!\p{L})/iu],
  ['MLC', /(?<![a-z])mlc(?![a-z])/i],
  ['EUR', /€|(?<![a-z])eur(?![a-z])/i],
];

/** Código de moneda. «$» solo es ambiguo: en Cuba vale para CUP y para USD. */
export function parseCurrency(text: string): Parsed<string> {
  const found = CURRENCIES.filter(([, pattern]) => pattern.test(text)).map(
    ([code]) => code,
  );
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

export function parseAvailability(text: string): Parsed<Availability> {
  const value = plain(text);
  if (/pre-?order|back-?order|preventa|por encargo/.test(value))
    return { value: 'PREORDER' };
  if (/^(false|0+)$|(^|\D)0 (disponible|unidades|en stock)/.test(value))
    return { value: 'OUT_OF_STOCK' };
  if (
    /out ?of ?stock|sold ?out|discontinued|unavailable|agotad|sin (stock|existencia)|fuera de stock|\bno (esta |hay )?(disponible|stock|existencia)/.test(
      value,
    )
  ) {
    return { value: 'OUT_OF_STOCK' };
  }
  if (
    /^(true|\d+)$|in ?stock|limitedavailability|in ?store ?only|online ?only|\bavailable|disponible|en existencia|\ben stock\b/.test(
      value,
    )
  ) {
    return { value: 'IN_STOCK' };
  }
  return invalid('disponibilidad no reconocida');
}

export function parseCondition(text: string): Parsed<Condition> {
  const value = plain(text).replace(/como nuev[oa]/g, 'usado');
  const found: Condition[] = [];
  if (/reacondicionad|refurbished|remanufacturad/.test(value))
    found.push('REFURBISHED');
  if (/\busad[oa]|\bused|segunda mano/.test(value)) found.push('USED');
  if (/\bnuev[oa]|\bnew/.test(value)) found.push('NEW');
  if (found.length > 1) return ambiguous('estado contradictorio');
  return found.length ? { value: found[0] } : invalid('estado no reconocido');
}
