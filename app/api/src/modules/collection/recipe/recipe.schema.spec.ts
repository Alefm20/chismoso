import { recipeSchema } from './recipe.schema.js';

const css = (path: string) => ({ from: 'css', path });
const base = () => ({
  version: 1,
  method: 'html',
  entryUrls: ['https://tienda.example/'],
  categories: [
    {
      name: 'Tóner',
      url: 'https://www.tienda.example/toner',
      categoryKey: 'toner',
    },
  ],
  pagination: { type: 'none' },
  item: { path: '.card', link: { ...css('a'), attr: 'href' } },
  fields: {
    title: css('h2'),
    price: { ...css('.price'), transform: ['trim'] },
  },
  validation: { minItems: 1 },
  limits: { delayMs: 1500, maxPages: 10, maxMinutes: 5 },
});
type Raw = Record<string, any>;
const accepts = (change: (r: Raw) => void) => {
  const recipe: Raw = base();
  change(recipe);
  return recipeSchema.safeParse(recipe).success;
};

describe('recipeSchema', () => {
  it('acepta una receta válida y completa los valores por defecto', () => {
    const recipe = recipeSchema.parse(base());
    expect(recipe.validation).toEqual({
      required: ['title', 'price'],
      minItems: 1,
    });
    expect(recipe.item.detail).toBe(false);
    expect(recipeSchema.parse(recipe)).toEqual(recipe);
  });

  it.each<[string, (r: Raw) => void]>([
    ['campo desconocido en la raíz', (r) => (r.script = 'alert(1)')],
    [
      'campo desconocido en un nivel interno',
      (r) => (r.fields.title.regex = '.*'),
    ],
    ['campo de producto desconocido', (r) => (r.fields.stock = css('.stock'))],
    [
      'transformación desconocida',
      (r) => (r.fields.price.transform = ['eval']),
    ],
    [
      'categoría fuera del sitio',
      (r) => (r.categories[0].url = 'https://otra.example/toner'),
    ],
    [
      'sitio que solo termina igual',
      (r) => (r.categories[0].url = 'https://mitienda.example/toner'),
    ],
    [
      'segunda entrada fuera del sitio',
      (r) => r.entryUrls.push('https://otra.example/'),
    ],
    [
      'sitemap fuera del sitio',
      (r) =>
        (r.pagination = { type: 'sitemap', url: 'https://otra.example/s.xml' }),
    ],
    ['protocolo no web', (r) => (r.entryUrls = ['file:///etc/passwd'])],
    [
      'URL con credenciales',
      (r) => (r.entryUrls = ['https://a:b@tienda.example/']),
    ],
    ['espera menor de 1500 ms', (r) => (r.limits.delayMs = 1499)],
    ['sin tope de páginas', (r) => delete r.limits.maxPages],
    ['selector CSS mal escrito', (r) => (r.fields.title.path = 'h2[')],
    [
      'origen que no sirve para el método',
      (r) => (r.fields.title = { from: 'json', path: 'name' }),
    ],
    [
      'JSON-LD suelto en un listado HTML',
      (r) => (r.fields.title = { from: 'json-ld', path: 'name' }),
    ],
    ['listado HTML sin contenedor', (r) => delete r.item.path],
    ['sin mínimo de productos', (r) => delete r.validation.minItems],
    [
      'precio convertido a moneda',
      (r) => (r.fields.price.transform = ['currency']),
    ],
    [
      'disponibilidad como número',
      (r) => (r.fields.availability = { ...css('.s'), transform: ['number'] }),
    ],
    [
      'moneda como número',
      (r) => (r.fields.currency = { ...css('.c'), transform: ['number'] }),
    ],
    [
      'sku como número',
      (r) =>
        (r.fields.sku = { ...css('.c'), transform: ['number-dot-decimal'] }),
    ],
    ['enlace con conversión', (r) => (r.item.link.transform = ['number'])],
    ['falta el enlace', (r) => delete r.item.link],
    [
      'campo exigido que no se extrae',
      (r) => (r.validation.required = ['sku']),
    ],
    [
      'rango de precio al revés',
      (r) => (r.validation.priceRange = { min: '10', max: '9.5' }),
    ],
    [
      'precio constante',
      (r) => (r.fields.price = { from: 'constant', path: '10' }),
    ],
    [
      'conversión que no es la última',
      (r) => (r.fields.price.transform = ['number', 'trim']),
    ],
  ])('rechaza: %s', (_, change) => {
    expect(accepts(change)).toBe(false);
  });

  it('acepta ficha de detalle con orígenes mezclados y moneda constante', () => {
    expect(
      accepts((r) => {
        r.method = 'json-ld';
        r.item.detail = true;
        r.fields.title = { from: 'json-ld', path: 'name' };
        r.fields.currency = { from: 'constant', path: 'USD' };
      }),
    ).toBe(true);
  });

  it('con sitemap no hace falta enlace', () => {
    expect(
      accepts((r) => {
        r.pagination = {
          type: 'sitemap',
          url: 'https://tienda.example/s.xml',
          pathPrefix: '/producto/',
        };
        r.item = {};
      }),
    ).toBe(true);
  });
});
