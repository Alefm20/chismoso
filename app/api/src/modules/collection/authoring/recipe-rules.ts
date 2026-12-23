// Reglas puras de las recetas que se escriben: qué exige un borrador además del esquema,
// cuándo una prueba es correcta y qué versión exacta se probó.
import { createHash } from 'node:crypto';
import { readsDetailPages } from '../recipe/recipe.schema.js';
import type { Recipe } from '../recipe/recipe.types.js';
import { identityUrl } from '../recipe/site-url.js';
import { siteLink } from '../run-errors.js';
import type { ReadItem, RecipeReading } from '../run-result.schema.js';

export const SAMPLE_SIZE = 20;
/** Páginas de una prueba: el listado y las fichas de la muestra, con margen. */
export const TEST_PAGES = 25;
const TEST_MINUTES = 2;
/** Una prueba cortada por sus topes debe enseñar al menos esto para saber si acierta. */
const MIN_SAMPLE = 5;
/** DOC-040: no se aprueba si a más de uno de cada diez le falta precio, moneda o enlace. */
const MAX_INCOMPLETE = 0.1;
const MIN_TITLED = 0.9;

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
/** Huella de la receta: la misma aunque la base devuelva las claves en otro orden. */
export const recipeHash = (json: unknown) => createHash('sha256').update(stable(json)).digest('hex');

/** Lo que el esquema admite pero daría precios dudosos u ofertas que cambian de identidad. */
export function draftProblems(recipe: Recipe, channelCurrency: string | null): string[] {
  const { fields, validation } = recipe;
  const problems: string[] = [];
  if (!validation.priceRange) problems.push('validation.priceRange: di entre qué importes están los precios de la tienda');
  if (!fields.price.transform.some((t) => t === 'number-dot-decimal' || t === 'number-comma-decimal')) {
    problems.push('fields.price.transform: fija el formato con number-dot-decimal (1,234.50) o number-comma-decimal (1.234,50)');
  }
  if (!fields.currency && !channelCurrency) problems.push('fields.currency: falta la moneda; si la página no la dice, usa from "constant"');
  if (fields.sku && !validation.required.includes('sku')) problems.push('validation.required: si se lee el sku, tiene que ser obligatorio');
  return problems;
}

/** La misma receta con los topes de una prueba. */
export const testRecipe = (recipe: Recipe): Recipe => ({
  ...recipe,
  limits: { ...recipe.limits, maxPages: Math.min(recipe.limits.maxPages, TEST_PAGES), maxMinutes: Math.min(recipe.limits.maxMinutes, TEST_MINUTES) },
});

export type TestMetrics = {
  found: number;
  withTitle: number;
  /** Con precio y moneda. */
  withPrice: number;
  withLink: number;
  /** Les falta precio, moneda o enlace. */
  incomplete: number;
  /** Lo mismo, solo en la muestra que ve quien aprueba. */
  sampleIncomplete: number;
  withErrors: number;
  skipped: number;
  pagesRead: number;
  stopReason: string;
  /** Se leyó la tienda entera, no solo una parte. */
  complete: boolean;
  seconds: number;
};

/** Enlace propio del producto. Sin él, el motor pone la dirección del listado: no lleva a ninguna ficha. */
export function ownLink(item: ReadItem, recipe: Recipe, siteUrl: string): string | null {
  if (!readsDetailPages(recipe) && identityUrl(new URL(item.url)) === identityUrl(new URL(item.sourceUrl))) return null;
  return siteLink(item.url, siteUrl);
}

export function metricsOf({ items, stats, skipped }: RecipeReading, recipe: Recipe, siteUrl: string, channelCurrency: string | null): TestMetrics {
  const priced = (i: ReadItem) => i.price !== null && Boolean(i.currency ?? channelCurrency);
  const linked = (i: ReadItem) => ownLink(i, recipe, siteUrl) !== null;
  const incomplete = (i: ReadItem) => !priced(i) || !linked(i);
  return {
    found: items.length,
    withTitle: items.filter((i) => i.title?.trim()).length,
    withPrice: items.filter(priced).length,
    withLink: items.filter(linked).length,
    incomplete: items.filter(incomplete).length,
    sampleIncomplete: items.slice(0, SAMPLE_SIZE).filter(incomplete).length,
    withErrors: stats.itemsWithErrors,
    skipped: skipped.length,
    pagesRead: stats.pagesRead,
    stopReason: stats.stopReason,
    complete: stats.complete,
    seconds: Math.max(0, Math.round((Date.parse(stats.finishedAt) - Date.parse(stats.startedAt)) / 1000)),
  };
}

const STOPPED: Record<string, string> = {
  BLOCKED: 'El sitio no permite la lectura o la bloquea: no se puede usar esta receta',
  UNAVAILABLE: 'El lector con navegador (Maxun) no está disponible',
  SITE_DOWN: 'El sitio no responde bien: prueba más tarde',
  ABORTED: 'La prueba se detuvo antes de terminar',
};

/** Por qué la prueba no vale; vacío si es correcta. */
export function testProblems(m: TestMetrics, recipe: Pick<Recipe, 'validation'>): string[] {
  if (STOPPED[m.stopReason]) return [STOPPED[m.stopReason]];
  if (m.found === 0) return ['No se leyó ningún producto'];
  const problems: string[] = [];
  // Cortada por los topes de la prueba solo se ha visto una parte.
  const cut = m.stopReason === 'MAX_PAGES' || m.stopReason === 'MAX_MINUTES';
  const { minItems } = recipe.validation;
  const expected = cut ? Math.min(MIN_SAMPLE, minItems) : minItems;
  if (m.found < expected) problems.push(`Se leyeron ${m.found} productos y se esperaban al menos ${expected}`);
  if (m.withTitle < m.found * MIN_TITLED) problems.push(`Solo ${m.withTitle} de ${m.found} productos tienen nombre`);
  if (m.incomplete > m.found * MAX_INCOMPLETE) {
    problems.push(`A ${m.incomplete} de ${m.found} productos les falta precio, moneda o enlace (con precio y moneda, ${m.withPrice}; con enlace, ${m.withLink}): el máximo es el 10 %`);
  } else if (m.sampleIncomplete > Math.min(m.found, SAMPLE_SIZE) * MAX_INCOMPLETE) {
    problems.push(`En la muestra, a ${m.sampleIncomplete} de ${Math.min(m.found, SAMPLE_SIZE)} productos les falta precio, moneda o enlace: el máximo es el 10 %`);
  }
  return problems;
}
