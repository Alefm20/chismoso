import type {
  CollectedItem,
  FieldError,
  FieldName,
  FieldSource,
  Recipe,
} from '../recipe/recipe.types.js';
import {
  canonicalUrl,
  identityUrl,
  parseWebUrl,
  sameSite,
} from '../recipe/site-url.js';
import type { RawValue, Unit } from './extract-json-api.js';
import {
  compareDecimals,
  currenciesIn,
  MAX_FIELD_TEXT,
  parseAmount,
  parseAvailability,
  parseCondition,
  parseCurrency,
  type Parsed,
} from './normalize.js';

const MAX_SKU = 120;
const FREE_TEXT = new Set<FieldName>(['title', 'brand', 'seller']);
const NOT_A_SKU = /^(n\/?a|null|undefined|none|sin sku|[^\p{L}\p{N}]*)$/iu;
const oneLine = (text: string) =>
  text
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim()
    .slice(0, MAX_FIELD_TEXT);

export type Link =
  | { url: string }
  | { problem: 'MISSING' | 'AMBIGUOUS' }
  | { problem: 'OFF_SITE'; offSiteUrl?: string };

/** Enlace a la ficha en forma canónica, solo si es del sitio de la receta. */
export function resolveLink(
  values: RawValue[],
  pageUrl: string,
  siteUrl: string,
): Link {
  if (values.length === 0) return { problem: 'MISSING' };
  const urls = values.map((v) => parseWebUrl(v.text, pageUrl));
  if (urls.some((url) => !url || !sameSite(url, siteUrl)))
    return {
      problem: 'OFF_SITE',
      offSiteUrl: urls.length === 1 ? urls[0]?.toString() : undefined,
    };
  const distinct = new Set(urls.map((url) => identityUrl(url!)));
  return distinct.size === 1
    ? { url: canonicalUrl(urls[0]!) }
    : { problem: 'AMBIGUOUS' };
}

export interface ItemContext {
  /** Ficha del producto, si se conoce. */
  itemUrl?: string;
  pageUrl: string;
  categoryKey: string | null;
  capturedAt: string;
}

type Values = Pick<
  CollectedItem,
  | 'title'
  | 'price'
  | 'currency'
  | 'sku'
  | 'brand'
  | 'availability'
  | 'condition'
  | 'seller'
>;

/**
 * `EMPTY`: no se encontró ningún campo. `NO_ID`: sin sku ni enlace propio.
 * `BAD_SKU`: hay sku pero no se sabe cuál es; usar la URL cambiaría la identidad.
 */
export function buildItem(
  recipe: Recipe,
  unit: Unit,
  context: ItemContext,
): CollectedItem | 'EMPTY' | 'NO_ID' | 'BAD_SKU' {
  const raw: CollectedItem['raw'] = {};
  const errors: FieldError[] = [];
  const fail = (field: FieldName, code: FieldError['code'], message: string) =>
    errors.push({ field, code, message });
  const failed = (field: FieldName) => errors.some((e) => e.field === field);
  /** Lee un campo; lo que no sea seguro queda en null con su error. */
  const read = <T>(
    field: FieldName,
    parse: (value: RawValue, source: FieldSource) => Parsed<T>,
  ): T | null => {
    const source = recipe.fields[field];
    const found = source ? unit(source) : [];
    if (!source || found.length === 0) return null;
    if (source.from !== 'constant')
      raw[field] = oneLine(
        found
          .slice(0, 5)
          .map((v) => v.text)
          .join(' | '),
      );
    if (found.length > 1) {
      fail(field, 'AMBIGUOUS', `hay ${found.length} valores distintos`);
      return null;
    }
    if (found[0].cut && !FREE_TEXT.has(field)) {
      fail(field, 'INVALID', 'texto demasiado largo');
      return null;
    }
    const parsed = parse(found[0], source);
    if ('value' in parsed) return parsed.value;
    fail(field, parsed.error, parsed.message);
    return null;
  };

  const values: Values = {
    title: read('title', parseText),
    price: read('price', (value, source) =>
      parseAmount(value.text, decimalOf(value, source)),
    ),
    currency: read('currency', (value) => parseCurrency(value.text)),
    sku: read('sku', parseSku),
    brand: read('brand', parseText),
    availability: read('availability', (value) =>
      parseAvailability(value.text),
    ),
    condition: read('condition', (value) => parseCondition(value.text)),
    seller: read('seller', parseText),
  };
  if (Object.keys(raw).length === 0) return 'EMPTY';
  if (failed('sku')) return 'BAD_SKU';
  const externalId =
    values.sku ?? (context.itemUrl && identityUrl(new URL(context.itemUrl)));
  if (!externalId) return 'NO_ID';

  checkPrice(recipe, values, raw.price ?? '', failed('currency'), fail);
  for (const field of recipe.validation.required) {
    if (values[field] === null && !failed(field))
      fail(field, 'REQUIRED_MISSING', 'campo obligatorio ausente');
  }
  return {
    externalId,
    identifiedBy: values.sku ? 'sku' : 'url',
    url: context.itemUrl ?? canonicalUrl(new URL(context.pageUrl)),
    sourceUrl: context.pageUrl,
    categoryKey: context.categoryKey,
    capturedAt: context.capturedAt,
    ...values,
    raw,
    errors,
  };
}

/** Moneda y rango. La página manda: una moneda distinta anula el precio. */
function checkPrice(
  recipe: Recipe,
  values: Values,
  priceText: string,
  currencyFailed: boolean,
  fail: (field: FieldName, code: FieldError['code'], message: string) => void,
) {
  if (values.price === null && values.currency === null) return;
  const named = currenciesIn(priceText);
  if (!recipe.fields.currency && values.price !== null) {
    const currency = parseCurrency(priceText);
    if ('value' in currency) values.currency = currency.value;
    else fail('currency', currency.error, currency.message);
  }
  const conflict =
    named.length > 1 ||
    (values.currency !== null &&
      named.length === 1 &&
      named[0] !== values.currency);
  if (conflict) {
    const message = `el precio dice ${named.join(' y ')}${values.currency ? ` y la receta lee ${values.currency}` : ''}`;
    fail('price', 'CURRENCY_CONFLICT', message);
    if (recipe.fields.currency) fail('currency', 'CURRENCY_CONFLICT', message);
    values.price = null;
    values.currency = null;
    return;
  }
  if (
    recipe.fields.currency &&
    values.price !== null &&
    values.currency === null &&
    !currencyFailed
  )
    fail('currency', 'REQUIRED_MISSING', 'hay importe pero no moneda');
  const range = recipe.validation.priceRange;
  if (
    range &&
    values.price !== null &&
    (compareDecimals(values.price, range.min) < 0 ||
      compareDecimals(values.price, range.max) > 0)
  ) {
    fail('price', 'OUT_OF_RANGE', `fuera del rango ${range.min}–${range.max}`);
    values.price = null;
  }
}

function parseText(value: RawValue): Parsed<string> {
  return { value: oneLine(value.text) };
}

function parseSku(value: RawValue): Parsed<string> {
  const sku = oneLine(value.text);
  return sku.length > MAX_SKU || NOT_A_SKU.test(sku)
    ? { error: 'INVALID', message: 'no es un sku' }
    : { value: sku };
}

/** Un número JSON ya usa punto; en texto, solo si la receta fija el formato. */
function decimalOf(
  value: RawValue,
  source: FieldSource,
): '.' | ',' | undefined {
  if (value.number || source.transform.includes('number-dot-decimal'))
    return '.';
  return source.transform.includes('number-comma-decimal') ? ',' : undefined;
}
