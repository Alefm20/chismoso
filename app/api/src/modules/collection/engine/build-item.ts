import { FIELD_NAMES } from '../recipe/recipe.schema.js';
import type {
  CollectedItem,
  FieldError,
  FieldName,
  FieldSource,
  Recipe,
} from '../recipe/recipe.types.js';
import { canonicalUrl, parseWebUrl, sameSite } from '../recipe/site-url.js';
import type { RawValue, Unit } from './extract-json-api.js';
import {
  compareDecimals,
  parseAmount,
  parseAvailability,
  parseCondition,
  parseCurrency,
  type Parsed,
} from './normalize.js';

const MAX_TEXT = 500;
const oneLine = (text: string) =>
  text
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim()
    .slice(0, MAX_TEXT);

export type Link =
  { url: string } | { problem: 'MISSING' | 'AMBIGUOUS' | 'OFF_SITE' };

/** Enlace a la ficha en forma canónica, solo si es del sitio de la receta. */
export function resolveLink(
  values: RawValue[],
  pageUrl: string,
  siteUrl: string,
): Link {
  if (values.length === 0) return { problem: 'MISSING' };
  const urls = values.map((v) => parseWebUrl(v.text, pageUrl));
  if (urls.some((url) => !url || !sameSite(url, siteUrl)))
    return { problem: 'OFF_SITE' };
  const distinct = new Set(urls.map((url) => canonicalUrl(url!)));
  return distinct.size === 1
    ? { url: [...distinct][0] }
    : { problem: 'AMBIGUOUS' };
}

export interface ItemContext {
  /** Ficha del producto, si se conoce. */
  itemUrl?: string;
  pageUrl: string;
  categoryKey: string | null;
  capturedAt: string;
}

/** `EMPTY`: no se encontró ningún campo. `NO_ID`: sin sku ni enlace propio. */
export function buildItem(
  recipe: Recipe,
  unit: Unit,
  context: ItemContext,
): CollectedItem | 'EMPTY' | 'NO_ID' {
  const raw: CollectedItem['raw'] = {};
  const errors: FieldError[] = [];
  const fail = (field: FieldName, code: FieldError['code'], message: string) =>
    errors.push({ field, code, message });
  const values: Partial<Record<FieldName, string>> = {};
  let priceText = '';

  for (const field of FIELD_NAMES) {
    const source = recipe.fields[field];
    const found = source ? unit(source) : [];
    if (!source || found.length === 0) continue;
    if (source.from !== 'constant')
      raw[field] = oneLine(found.map((v) => v.text).join(' | '));
    if (found.length > 1) {
      fail(field, 'AMBIGUOUS', `hay ${found.length} valores distintos`);
      continue;
    }
    if (field === 'price') priceText = found[0].text;
    const parsed = normalizeField(field, source, found[0]);
    if ('value' in parsed) values[field] = parsed.value;
    else fail(field, parsed.error, parsed.message);
  }
  if (Object.keys(raw).length === 0) return 'EMPTY';

  if (values.price !== undefined) {
    if (!recipe.fields.currency) {
      const currency = parseCurrency(priceText);
      if ('value' in currency) values.currency = currency.value;
      else fail('currency', currency.error, currency.message);
    } else if (
      !values.currency &&
      !errors.some((e) => e.field === 'currency')
    ) {
      fail('currency', 'REQUIRED_MISSING', 'hay importe pero no moneda');
    }
    const range = recipe.validation.priceRange;
    if (
      range &&
      (compareDecimals(values.price, range.min) < 0 ||
        compareDecimals(values.price, range.max) > 0)
    ) {
      fail(
        'price',
        'OUT_OF_RANGE',
        `fuera del rango ${range.min}–${range.max}`,
      );
      delete values.price;
    }
  }
  for (const field of recipe.validation.required) {
    if (values[field] === undefined && !errors.some((e) => e.field === field)) {
      fail(field, 'REQUIRED_MISSING', 'campo obligatorio ausente');
    }
  }

  const externalId = values.sku ?? context.itemUrl;
  if (!externalId) return 'NO_ID';
  return {
    externalId,
    identifiedBy: values.sku ? 'sku' : 'url',
    url: context.itemUrl ?? canonicalUrl(new URL(context.pageUrl)),
    sourceUrl: context.pageUrl,
    categoryKey: context.categoryKey,
    capturedAt: context.capturedAt,
    title: values.title ?? null,
    price: values.price ?? null,
    currency: values.currency ?? null,
    sku: values.sku ?? null,
    brand: values.brand ?? null,
    availability:
      (values.availability as CollectedItem['availability']) ?? null,
    condition: (values.condition as CollectedItem['condition']) ?? null,
    seller: values.seller ?? null,
    raw,
    errors,
  };
}

function normalizeField(
  field: FieldName,
  source: FieldSource,
  value: RawValue,
): Parsed<string> {
  let text = value.text;
  if (field === 'price' && text.length > MAX_TEXT)
    return { error: 'INVALID', message: 'texto demasiado largo' };
  for (const transform of source.transform) {
    if (transform === 'trim') {
      text = text.trim();
      continue;
    }
    // La conversión es siempre la última: su resultado ya es el valor final.
    if (transform === 'currency') return parseCurrency(text);
    const decimal =
      transform === 'number-dot-decimal'
        ? '.'
        : transform === 'number-comma-decimal'
          ? ','
          : undefined;
    return parseAmount(text, value.number ? '.' : decimal);
  }
  if (field === 'price')
    return parseAmount(text, value.number ? '.' : undefined);
  if (field === 'currency') return parseCurrency(text);
  if (field === 'availability') return parseAvailability(text);
  if (field === 'condition') return parseCondition(text);
  return { value: oneLine(text) };
}
