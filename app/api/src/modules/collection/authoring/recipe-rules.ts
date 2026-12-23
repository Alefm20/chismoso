// Reglas puras de las recetas que se escriben: qué exige un borrador además del esquema,
// cuándo una prueba es correcta y qué versión exacta se probó.
import { createHash } from 'node:crypto';
import type { Recipe } from '../recipe/recipe.types.js';
import type { RecipeReading } from '../run-result.schema.js';

export const SAMPLE_SIZE = 20;
/** Páginas de una prueba: el listado y las fichas de la muestra, con margen. */
export const TEST_PAGES = 25;
const TEST_MINUTES = 2;
/** Una prueba cortada por sus topes debe enseñar al menos esto para saber si acierta. */
const MIN_SAMPLE = 5;
const MIN_PRICED = 0.7;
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
  withPrice: number;
  withErrors: number;
  skipped: number;
  pagesRead: number;
  stopReason: string;
  /** Se leyó la tienda entera, no solo una parte. */
  complete: boolean;
  seconds: number;
};

export function metricsOf({ items, stats, skipped }: RecipeReading, channelCurrency: string | null): TestMetrics {
  return {
    found: items.length,
    withTitle: items.filter((i) => i.title?.trim()).length,
    withPrice: items.filter((i) => i.price !== null && (i.currency ?? channelCurrency)).length,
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
  if (m.withPrice < m.found * MIN_PRICED) problems.push(`Solo ${m.withPrice} de ${m.found} productos tienen precio y moneda`);
  return problems;
}
