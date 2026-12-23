import { siteRecipe } from '../../../../test/helpers/collection-site.js';
import { recipeSchema } from '../recipe/recipe.schema.js';
import { draftProblems, recipeHash, type TestMetrics, testProblems, testRecipe } from './recipe-rules.js';

const recipe = recipeSchema.parse(siteRecipe('tienda.example', { validation: { minItems: 10, required: ['title'] } }));
const metrics = (over: Partial<TestMetrics> = {}): TestMetrics => ({
  found: 20, withTitle: 20, withPrice: 20, withErrors: 0, skipped: 0, pagesRead: 1, stopReason: 'COMPLETED', complete: true, seconds: 1, ...over,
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
    ['sin precios', { withPrice: 10 }, false],
    ['sin nombres', { withTitle: 10 }, false],
  ])('prueba %s', (_, over, ok) => expect(testProblems(metrics(over), recipe).length === 0).toBe(ok));

  it('la huella no depende del orden y cambia con la receta; la prueba recorta los topes', () => {
    expect(recipeHash({ a: 1, b: { c: 2, d: 3 } })).toBe(recipeHash({ b: { d: 3, c: 2 }, a: 1 }));
    expect(recipeHash({ a: 1 })).not.toBe(recipeHash({ a: 2 }));
    expect(testRecipe({ ...recipe, limits: { ...recipe.limits, maxPages: 5000, maxMinutes: 180 } }).limits).toMatchObject({ maxPages: 25, maxMinutes: 2 });
  });
});
