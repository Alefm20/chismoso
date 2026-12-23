import { siteRecipe } from '../../../../test/helpers/collection-site.js';
import { recipeSchema } from '../recipe/recipe.schema.js';
import type { RecipeReading } from '../run-result.schema.js';
import { draftProblems, metricsOf, recipeHash, type TestMetrics, testProblems, testRecipe } from './recipe-rules.js';

const recipe = recipeSchema.parse(siteRecipe('tienda.example', { validation: { minItems: 10, required: ['title'] } }));
const metrics = (over: Partial<TestMetrics> = {}): TestMetrics => ({
  found: 20, withTitle: 20, withPrice: 20, withLink: 20, incomplete: 0, sampleIncomplete: 0, withErrors: 0, skipped: 0, pagesRead: 1, stopReason: 'COMPLETED', complete: true, seconds: 1, ...over,
});

describe('reglas de las recetas', () => {
  it('un borrador fija rango, formato, moneda e identidad', () => {
    expect(draftProblems(recipe, null)).toHaveLength(3);
    const good = recipeSchema.parse({
      ...recipe,
      fields: { ...recipe.fields, price: { from: 'css', path: 'b', transform: ['number-dot-decimal'] } },
      validation: { minItems: 1, required: ['title', 'price', 'sku'], priceRange: { min: '1', max: '9000' } },
    });
    expect(draftProblems(good, null)).toEqual([]);
    const { currency: _, ...fields } = good.fields;
    expect(draftProblems({ ...good, fields }, null)).toHaveLength(1);
    expect(draftProblems({ ...good, fields }, 'USD')).toEqual([]);
  });

  it.each<[string, Partial<TestMetrics>, boolean]>([
    ['normal', {}, true],
    ['sin productos', { found: 0, withTitle: 0, withPrice: 0 }, false],
    ['bloqueada', { stopReason: 'BLOCKED' }, false],
    ['menos de los esperados', { found: 6, withTitle: 6, withPrice: 6 }, false],
    ['los mismos, pero cortada por los topes', { found: 6, withTitle: 6, withPrice: 6, stopReason: 'MAX_PAGES', complete: false }, true],
    ['con el 10 % incompleto', { withPrice: 18, incomplete: 2 }, true],
    ['con más del 10 % sin precio o moneda', { withPrice: 17, incomplete: 3 }, false],
    ['con pocos fallos en total y muchos en la muestra', { found: 200, withTitle: 200, withPrice: 197, incomplete: 3, sampleIncomplete: 3 }, false],
    ['con más del 10 % sin enlace', { withLink: 17, incomplete: 3 }, false],
    ['sin nombres', { withTitle: 10 }, false],
  ])('prueba %s', (_, over, ok) => expect(testProblems(metrics(over), recipe).length === 0).toBe(ok));

  it('cuenta una vez al que le falta precio, moneda o enlace propio', () => {
    const site = 'https://tienda.example';
    const item = { url: `${site}/p/1`, sourceUrl: `${site}/`, title: 'A', price: '10', currency: 'USD' };
    const items = [item, { ...item, price: null, currency: null }, { ...item, currency: null }, { ...item, url: `${site}/`, price: null }, { ...item, url: `${site}/` }];
    const at = '2026-12-20T10:00:00.000Z';
    const reading = { items, skipped: [], errors: [], stats: { itemsWithErrors: 0, pagesRead: 1, stopReason: 'COMPLETED', complete: true, startedAt: at, finishedAt: at } } as unknown as RecipeReading;
    expect(metricsOf(reading, recipe, site, null)).toMatchObject({ found: 5, withPrice: 2, withLink: 3, incomplete: 4 });
    expect(metricsOf(reading, recipe, site, 'USD')).toMatchObject({ withPrice: 3, incomplete: 3 });
    // En una ficha, su dirección es la de la página leída.
    expect(metricsOf(reading, { ...recipe, item: { ...recipe.item, detail: true } }, site, 'USD')).toMatchObject({ withLink: 5, incomplete: 2 });
  });

  it('la huella no depende del orden y cambia con la receta; la prueba recorta los topes', () => {
    expect(recipeHash({ a: 1, b: { c: 2, d: 3 } })).toBe(recipeHash({ b: { d: 3, c: 2 }, a: 1 }));
    expect(recipeHash({ a: 1 })).not.toBe(recipeHash({ a: 2 }));
    expect(testRecipe({ ...recipe, limits: { ...recipe.limits, maxPages: 5000, maxMinutes: 180 } }).limits).toMatchObject({ maxPages: 25, maxMinutes: 2 });
  });
});
