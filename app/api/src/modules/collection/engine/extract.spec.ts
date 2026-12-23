import { readFileSync } from 'node:fs';
import { load } from 'cheerio';
import type { FieldSource } from '../recipe/recipe.types.js';
import { cssValues, htmlUnits, pageUnit } from './extract-html.js';
import { jsonUnits, parseJson } from './extract-json-api.js';
import { jsonLdUnits } from './extract-jsonld.js';
import { nextLink, nextParamUrl, parseSitemap } from './pagination.js';

const page = (name: string) =>
  readFileSync(
    new URL(`../../../../test/fixtures/sites/${name}`, import.meta.url),
    'utf8',
  );
const src = (
  from: FieldSource['from'],
  path: string,
  attr?: string,
): FieldSource => ({ from, path, attr, transform: [] });
const texts = (values: { text: string }[]) => values.map((v) => v.text);

describe('extracción HTML', () => {
  const $ = load(page('listado.html'));

  it('lee texto y atributos de cada contenedor, sin repetir valores', () => {
    const [first] = htmlUnits($, '.card');
    expect(texts(first(src('css', 'a', 'href')))).toEqual([
      '/p/toner-85a?utm_source=portada',
    ]);
    expect(texts(first(src('css', ':scope', 'data-id')))).toEqual(['T-85A']);
    expect(texts(first(src('css', '.no-existe')))).toEqual([]);
  });

  it('separa elementos contiguos para no fundir precios', () => {
    expect(texts(htmlUnits($, '.card')[2](src('css', '.precio')))).toEqual([
      '10\n990\nUSD',
    ]);
  });

  it('ignora scripts y estilos', () => {
    const doc = load('<p>Hola<script>x()</script><style>p{}</style></p>');
    expect(texts(cssValues(doc, doc.root(), 'p'))).toEqual(['Hola']);
  });
});

describe('extracción JSON-LD', () => {
  it('en una ficha elige el producto de esa URL y salta los bloques rotos', () => {
    const unit = pageUnit(
      load(page('ficha-jsonld.html')),
      'https://tienda.example/p/toner-85a?utm_source=x',
    );
    expect(texts(unit(src('json-ld', 'name')))).toEqual(['Tóner 85A']);
    expect(unit(src('json-ld', 'offers.price'))).toEqual([
      { text: '1234.50', number: true },
    ]);
    expect(texts(unit(src('json-ld', 'brand.name')))).toEqual(['Marca Uno']);
    expect(texts(unit(src('css', '.vendedor')))).toEqual(['Tienda de ejemplo']);
    expect(texts(unit(src('constant', 'USD')))).toEqual(['USD']);
  });

  it('si ninguno coincide con la URL devuelve todos los valores: es ambiguo', () => {
    const unit = pageUnit(
      load(page('ficha-jsonld.html')),
      'https://tienda.example/otra',
    );
    expect(unit(src('json-ld', 'name'))).toHaveLength(2);
  });

  it('en un listado, cada producto es un elemento', () => {
    expect(jsonLdUnits(load(page('ficha-jsonld.html')))).toHaveLength(2);
  });
});

describe('extracción de API JSON', () => {
  it('conserva el importe exacto y no lee propiedades heredadas', () => {
    const json = parseJson(page('api.json'));
    const units = jsonUnits(json, 'data.items')!;
    expect(units).toHaveLength(3);
    expect(units[0](src('json', 'price'))).toEqual([
      { text: '1234.567', number: true },
    ]);
    expect(units[2](src('json', 'price'))).toEqual([]);
    expect(units[0](src('json', 'constructor.name'))).toEqual([]);
    expect(jsonUnits(json, 'data.nada')).toBeUndefined();
    expect(jsonUnits(parseJson('[{"a":1}]'), '$')).toHaveLength(1);
  });
});

describe('paginación', () => {
  it('parámetro: conserva el resto de la URL', () => {
    const pagination = {
      type: 'param',
      param: 'desde',
      start: 0,
      step: 20,
    } as const;
    expect(nextParamUrl('https://tienda.example/t?o=a', pagination, 2)).toBe(
      'https://tienda.example/t?o=a&desde=40',
    );
  });

  it('enlace siguiente: repetido vale; distintos o ausente, no', () => {
    expect(nextLink([{ text: '?page=2' }], 'https://tienda.example/t')).toEqual(
      { url: 'https://tienda.example/t?page=2' },
    );
    expect(
      nextLink(
        [{ text: '?page=2' }, { text: '?page=3' }],
        'https://tienda.example/t',
      ),
    ).toHaveProperty('error');
    expect(nextLink([], 'https://tienda.example/t')).toEqual({});
  });

  it('sitemap: páginas, índices y contenido que no lo es', () => {
    expect(parseSitemap(page('sitemap.xml'))).toEqual({
      sitemaps: [],
      pages: [
        'https://tienda.example/p/toner-85a',
        'https://tienda.example/quienes-somos',
        'https://otra.example/p/ajeno',
      ],
    });
    expect(parseSitemap(page('sitemap-indice.xml'))?.sitemaps).toEqual([
      'https://tienda.example/sitemap-productos.xml',
    ]);
    expect(parseSitemap('<html></html>')).toBeUndefined();
  });
});
