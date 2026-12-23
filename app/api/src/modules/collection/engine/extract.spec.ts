import { readFileSync } from 'node:fs';
import { load } from 'cheerio';
import type { FieldSource } from '../recipe/recipe.types.js';
import { cssValues, htmlUnits, loadHtml, pageUnit } from './extract-html.js';
import { jsonUnits, parseJson } from './extract-json-api.js';
import { jsonLdPageUnit, jsonLdUnits } from './extract-jsonld.js';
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

  it('conserva el espacio duro y lee texto muy anidado sin recursión', () => {
    const doc = load('<p>1&nbsp;200</p>');
    expect(texts(cssValues(doc, doc.root(), 'p'))).toEqual(['1\u00a0200']);
    const deep = load('<i>' + '<div>'.repeat(3000) + 'fin');
    expect(texts(cssValues(deep, deep('i'), ':scope'))).toEqual(['fin']);
  });

  // Todas las formas se miden con el analizador real, no contando etiquetas.
  const formatos = Array.from(
    { length: 500 },
    (_, i) => `<p><b class="${i}"><i class="${i}">`,
  ).join('');
  it.each<[string, string]>([
    ['21 KB de formato sin cerrar', formatos],
    ['5 MB de <div>', '<div>'.repeat(1_000_000)],
    ['5 MB de <b> con cierres falsos', '<b><!--</b>-->'.repeat(350_000)],
    ['<!-->', '<!--><b>'.repeat(300_000)],
    ['<!-- --!>', '<!-- --!><b>'.repeat(300_000)],
    ['<b =">', '<b =">'.repeat(300_000)],
    ['<b a=x=">', '<b a=x=">'.repeat(300_000)],
    ['<div<></div>', '<div<></div>'.repeat(300_000)],
    ['<svg><style><b>', '<svg><style><b>'.repeat(300_000)],
  ])('acotado: %s', (_, html) => {
    const started = process.threadCpuUsage();
    const memory = process.memoryUsage().rss;
    let outcome = 'leída';
    try {
      const $ = loadHtml(html);
      cssValues($, $.root(), '.precio');
    } catch (err) {
      outcome = (err as Error).message;
    }
    expect(['leída', 'demasiados elementos anidados']).toContain(outcome);
    // Trabajo y no espera, como el tope que se prueba: con el equipo ocupado el reloj corre más.
    const { user, system } = process.threadCpuUsage(started);
    expect((user + system) / 1000).toBeLessThan(1500);
    expect(process.memoryUsage().rss - memory).toBeLessThan(200 * 1024 ** 2);
  });

  it('sitemap muy anidado: se rechaza sin bloquear', () => {
    expect(() => parseSitemap('<a>'.repeat(1_000_000))).toThrow('anidados');
  });

  it.each([
    ['con página completa', '<html><body>', '</body></html>'],
    ['sueltas', '', ''],
  ])('50.000 tarjetas normales %s', (_, before, after) => {
    const cards = Array.from(
      { length: 50_000 },
      (_, i) => `<li class="card"><a href="/p/${i}">T</a><i>5 USD</i></li>`,
    ).join('');
    const started = performance.now();
    const units = htmlUnits(loadHtml(before + cards + after), '.card');
    expect(units).toHaveLength(50_000);
    expect(texts(units[49_999](src('css', 'a', 'href')))).toEqual(['/p/49999']);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('una página normal se lee aunque el equipo esté ocupado: el tope cuenta trabajo, no espera', () => {
    // Cada consulta del reloj avanza 1 s, como si el proceso apenas tuviera turno.
    let clock = performance.now();
    const now = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000));
    try {
      const page = `<html><body>${'<li class="card"><i>5 USD</i></li>'.repeat(5_000)}</body></html>`;
      expect(htmlUnits(loadHtml(page), '.card')).toHaveLength(5_000);
    } finally {
      now.mockRestore();
    }
  });

  it('un sitemap con miles de raíces sueltas no bloquea el proceso', () => {
    const started = performance.now();
    expect(parseSitemap('<a>x</a>'.repeat(100_000))).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('scripts, dibujos y párrafos sin cerrar no cuentan como anidamiento', () => {
    const normal =
      '<script>if (a<b) x("<div>")</script><svg><path d="M0"/></svg><p>a<div>x</div>';
    expect(loadHtml(normal.repeat(3000))('div')).toHaveLength(3000);
  });

  it('75.000 hijos directos: buscar un campo es rápido', () => {
    const html = `<div class="card">${'<b>x</b>'.repeat(75_000)}</div>`;
    const doc = loadHtml(html);
    const started = performance.now();
    expect(cssValues(doc, doc('.card'), '.precio')).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('busca igual que find: listas, combinadores y clase del contenedor', () => {
    const doc = loadHtml(
      '<ul><li class="c"><a class="c n" href="/1">uno</a><p><i class="p">2</i></p><b class="p">3</b></li></ul>',
    );
    const card = doc('li');
    const fixture = loadHtml(page('listado.html'));
    for (const [d, root, path] of [
      ...[
        '.c',
        '.n, .p',
        'p .p',
        'li .p',
        '> .p',
        ':scope > .p',
        'a, > .p',
        '.p:first',
        'a:not(.x)',
        'a:contains("uno,")',
        'b:has(+ a), i',
      ].map((path) => [doc, card, path] as const),
      ...[
        'a',
        'a, em',
        '.nombre',
        '.precio',
        'bdi > span',
        '.card .stock',
        'li a[href*="85a"]',
        'del ~ ins',
      ].map((path) => [fixture, fixture('.card').first(), path] as const),
    ]) {
      const expected = [
        ...new Set(
          root
            .find(path)
            .toArray()
            .map((el) => d(el).text().replace(/\s+/g, '')),
        ),
      ].filter(Boolean);
      const got = texts(cssValues(d, root, path)).map((t) =>
        t.replace(/\s+/g, ''),
      );
      expect([path, got]).toEqual([path, expected]);
    }
  });

  it('corta los textos enormes y lo señala', () => {
    const doc = loadHtml(`<p>${'palabra '.repeat(5000)}</p>`);
    const [value] = cssValues(doc, doc.root(), 'p');
    expect(value.text.length).toBeLessThan(5000);
    expect(value.cut).toBe(true);
  });

  it('ignora scripts y estilos', () => {
    const doc = load('<p>Hola<script>x()</script><style>p{}</style></p>');
    expect(texts(cssValues(doc, doc.root(), 'p'))).toEqual(['Hola']);
  });
});

describe('extracción JSON-LD', () => {
  const ficha = (url: string) => {
    const $ = load(page('ficha-jsonld.html'));
    const product = jsonLdPageUnit($, url);
    return 'unit' in product ? pageUnit($, product.unit) : product.problem;
  };

  it('en una ficha elige el producto de esa URL y salta bloques rotos ajenos', () => {
    const unit = ficha('http://www.tienda.example/p/toner-85a/?utm_source=x');
    if (typeof unit === 'string') throw new Error(unit);
    expect(texts(unit(src('json-ld', 'name')))).toEqual(['Tóner 85A']);
    expect(unit(src('json-ld', 'offers.price'))).toEqual([
      { text: '1234.50', number: true },
    ]);
    expect(texts(unit(src('json-ld', 'brand.name')))).toEqual(['Marca Uno']);
    expect(texts(unit(src('css', '.vendedor')))).toEqual(['Tienda de ejemplo']);
    expect(texts(unit(src('constant', 'USD')))).toEqual(['USD']);
  });

  it('si todos declaran otra URL no se lee ninguno', () => {
    expect(ficha('https://tienda.example/otra')).toBe('URL_MISMATCH');
  });

  const block = (value: object) =>
    `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
  const named = (name: string, url?: string) =>
    block({ '@type': 'Product', name, url });
  const read = (html: string) => {
    const $ = load(html);
    const product = jsonLdPageUnit(
      $,
      'https://tienda.example/collections/toner/products/a',
    );
    return 'unit' in product
      ? texts(product.unit(src('json-ld', 'name')))
      : product.problem;
  };

  it('el principal declara otra URL y el relacionado ninguna: no se lee', () => {
    expect(read(named('A', '/products/z') + named('Relacionado'))).toBe(
      'URL_MISMATCH',
    );
  });

  it('acepta la URL canónica de la página, salvo portada u otro sitio', () => {
    const canonical = (href: string) => `<link rel="canonical" href="${href}">`;
    expect(read(canonical('/products/a') + named('A', '/products/a'))).toEqual([
      'A',
    ]);
    expect(read(canonical('/') + named('A', '/'))).toBe('URL_MISMATCH');
    const other = 'https://otra.example/products/a';
    expect(read(canonical(other) + named('A', other))).toBe('URL_MISMATCH');
  });

  it('un bloque roto solo cuenta si dice "Product" y falta el propio', () => {
    const own = named('A', '/collections/toner/products/a');
    const broken = (type: string) =>
      `<script type="application/ld+json">{"@type":"${type}",</script>`;
    expect(read(broken('Product') + own)).toEqual(['A']);
    expect(read(broken('Product') + named('B'))).toBe('BROKEN');
    expect(read(broken('ProductList') + named('A'))).toEqual(['A']);
  });

  it('en un listado, cada producto es un elemento', () => {
    expect(jsonLdUnits(load(page('ficha-jsonld.html'))).units).toHaveLength(2);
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
    for (const end of ['javascript:void(0)', 'javascript:;', '#', ''])
      expect(nextLink([{ text: end }], 'https://tienda.example/t')).toEqual({});
    expect(
      nextLink([{ text: 'javascript:mas()' }], 'https://tienda.example/t'),
    ).toHaveProperty('error');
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
    expect(() => parseSitemap('<a>'.repeat(5000))).toThrow('anidados');
  });
});
