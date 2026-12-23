import { readFileSync } from 'node:fs';
import { recipeSchema } from '../recipe/recipe.schema.js';
import type { PageResult, Recipe } from '../recipe/recipe.types.js';
import { isChallengePage, PageVisitor } from './page-visitor.js';
import { runRecipe } from './run-recipe.js';

const SITE = 'https://tienda.example';
const page = (name: string) =>
  readFileSync(
    new URL(`../../../../test/fixtures/sites/${name}`, import.meta.url),
    'utf8',
  );
const css = (path: string, attr?: string) => ({
  from: 'css',
  path,
  ...(attr ? { attr } : {}),
});

type Raw = Record<string, any>;
function htmlRecipe(changes: Raw = {}): Recipe {
  return recipeSchema.parse({
    version: 1,
    method: 'html',
    entryUrls: [`${SITE}/`],
    categories: [{ name: 'Tóner', url: `${SITE}/toner`, categoryKey: 'toner' }],
    pagination: { type: 'next-link', path: '.sig', attr: 'href' },
    item: { path: '.card', link: css('a', 'href') },
    fields: {
      title: css('.nombre'),
      price: css('.precio'),
      sku: css(':scope', 'data-id'),
      availability: css('.stock'),
    },
    validation: { minItems: 1 },
    limits: { delayMs: 1500, maxPages: 20, maxMinutes: 5 },
    ...changes,
  });
}
const detailRecipe = (changes: Raw = {}) =>
  htmlRecipe({
    method: 'json-ld',
    pagination: { type: 'none' },
    item: { link: css('.nombre', 'href'), detail: true },
    fields: {
      title: { from: 'json-ld', path: 'name' },
      price: { from: 'json-ld', path: 'offers.price' },
      currency: { from: 'json-ld', path: 'offers.priceCurrency' },
      sku: { from: 'json-ld', path: 'sku' },
      availability: { from: 'json-ld', path: 'offers.availability' },
      condition: { from: 'json-ld', path: 'itemCondition' },
      seller: css('.vendedor'),
    },
    ...changes,
  });

type Answer = string | Partial<PageResult> | Error;
/** Sitio falso en memoria: lo que no está responde 404. El reloj avanza con cada espera. */
function site(pages: Record<string, Answer>) {
  const read: string[] = [];
  const waits: number[] = [];
  let clock = Date.parse('2026-12-23T10:00:00Z');
  return {
    read,
    waits,
    deps: {
      now: () => clock,
      sleep: async (ms: number) => {
        waits.push(ms);
        clock += ms;
      },
      reader: {
        readPage: async (url: string): Promise<PageResult> => {
          read.push(url.replace(SITE, ''));
          const answer = pages[url.replace(SITE, '')] ?? { status: 404 };
          if (answer instanceof Error) throw answer;
          return {
            url,
            status: 200,
            html: '',
            ...(typeof answer === 'string' ? { html: answer } : answer),
          };
        },
      },
    },
  };
}
const codes = (list: { code: string }[]) => list.map((e) => e.code);
const card = (id: string, price: string, href = `/p/${id}`) =>
  `<li class="card" data-id="${id}"><a class="nombre" href="${href}">T</a><i class="precio">${price}</i></li>`;

describe('runRecipe · listado HTML', () => {
  const pages = {
    '/toner': page('listado.html'),
    '/toner?page=2': page('listado-2.html'),
  };

  it('recorre las páginas, normaliza y quita repetidos', async () => {
    const web = site(pages);
    const {
      items,
      stats,
      errors,
      pages: visits,
    } = await runRecipe(htmlRecipe(), web.deps);
    expect(web.read).toEqual(['/toner', '/toner?page=2']);
    expect(web.waits).toEqual([1500]);
    expect(items.map((i) => i.externalId)).toEqual([
      'T-85A',
      'T-12A',
      `${SITE}/p/toner-05a`,
      'T-17A',
    ]);
    expect(items[0]).toMatchObject({
      identifiedBy: 'sku',
      url: `${SITE}/p/toner-85a`,
      sourceUrl: `${SITE}/toner`,
      categoryKey: 'toner',
      capturedAt: '2026-12-23T10:00:00.000Z',
      title: 'Tóner 85A negro',
      price: '1234.56',
      currency: 'USD',
      availability: 'IN_STOCK',
      brand: null,
      errors: [],
    });
    expect(items[3]).toMatchObject({
      price: '3500',
      currency: 'CUP',
      availability: null,
    });
    expect(errors).toEqual([]);
    expect(visits).toHaveLength(2);
    expect(stats).toMatchObject({
      stopReason: 'COMPLETED',
      complete: true,
      pagesRead: 2,
      itemsFound: 4,
      itemsWithErrors: 2,
      duplicates: 1,
    });
  });

  it('un importe ambiguo devuelve el elemento con el error del campo', async () => {
    const { items } = await runRecipe(htmlRecipe(), site(pages).deps);
    expect(items[1]).toMatchObject({
      sku: 'T-12A',
      price: null,
      raw: { price: '1.234 USD' },
    });
    expect(items[1].errors).toMatchObject([
      { field: 'price', code: 'AMBIGUOUS' },
    ]);
    expect(items[2]).toMatchObject({ identifiedBy: 'url', price: null });
  });

  it('la receta puede fijar el formato del importe y la moneda', async () => {
    const fields = {
      ...htmlRecipe().fields,
      price: { ...css('.precio'), transform: ['trim', 'number-comma-decimal'] },
      currency: { from: 'constant', path: 'CUP' },
    };
    const web = site({
      '/toner':
        card('a', '$1.234') + card('b', '1.234 USD') + card('c', 'x 9 USD'),
    });
    const { items } = await runRecipe(htmlRecipe({ fields }), web.deps);
    expect(items[0]).toMatchObject({
      price: '1234',
      currency: 'CUP',
      errors: [],
    });
    // La constante no tapa la moneda que dice la página.
    expect(items[1]).toMatchObject({ price: null, currency: null });
    expect(codes(items[1].errors)).toContain('CURRENCY_CONFLICT');
    expect(items[2]).toMatchObject({ price: null, currency: null });
  });

  it('marca precio fuera de rango, moneda dudosa y campo obligatorio ausente', async () => {
    const web = site({
      '/toner': card('a', '1 USD') + card('b', '$20') + card('c', ''),
    });
    const { items } = await runRecipe(
      htmlRecipe({
        validation: { minItems: 1, priceRange: { min: '2', max: '500' } },
      }),
      web.deps,
    );
    expect(
      items.map((i) => i.errors.map((e) => `${e.field}:${e.code}`)),
    ).toEqual([
      ['price:OUT_OF_RANGE'],
      ['currency:AMBIGUOUS'],
      ['price:REQUIRED_MISSING'],
    ]);
    expect(items[0].price).toBeNull();
  });

  it('por parámetro: termina con la página repetida o con un 404', async () => {
    const recipe = htmlRecipe({ pagination: { type: 'param', param: 'page' } });
    const repeated = site({
      ...pages,
      '/toner?page=3': page('listado-2.html'),
    });
    expect((await runRecipe(recipe, repeated.deps)).stats.complete).toBe(true);
    expect(repeated.read).toHaveLength(4);
    const missing = await runRecipe(recipe, site(pages).deps);
    expect(missing.stats).toMatchObject({ complete: true, pagesRead: 4 });
    expect(missing.errors).toEqual([]);
  });

  it('sin sku ni enlace no inventa identificador', async () => {
    const web = site({
      '/toner':
        '<li class="card"><b class="nombre">X</b><i class="precio">5 USD</i></li>',
    });
    const result = await runRecipe(htmlRecipe(), web.deps);
    expect(result.items).toEqual([]);
    expect(codes(result.errors)).toEqual(['NO_ID', 'MIN_ITEMS']);
    expect(result.stats.complete).toBe(false);
  });
});

describe('runRecipe · fichas, API y sitemap', () => {
  it('abre cada ficha una vez y mezcla JSON-LD con selectores', async () => {
    const listing =
      '<a class="nombre" href="/p/toner-85a?utm_source=a">1</a><a class="nombre" href="/p/toner-85a#b">2</a>';
    const web = site({
      '/toner': listing,
      '/p/toner-85a': page('ficha-jsonld.html'),
    });
    const { items, stats } = await runRecipe(detailRecipe(), web.deps);
    expect(web.read).toEqual(['/toner', '/p/toner-85a']);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      externalId: 'T-85A',
      price: '1234.5',
      currency: 'USD',
      availability: 'IN_STOCK',
      condition: 'NEW',
      seller: 'Tienda de ejemplo',
      categoryKey: 'toner',
      errors: [],
    });
    expect(stats.complete).toBe(true);
  });

  it('una ficha retirada (404) no invalida la ejecución; una caída (500), sí', async () => {
    const listing =
      '<a class="nombre" href="/p/toner-85a">1</a><a class="nombre" href="/p/otra">2</a>';
    const pages = {
      '/toner': listing,
      '/p/toner-85a': page('ficha-jsonld.html'),
    };
    const gone = await runRecipe(detailRecipe(), site(pages).deps);
    expect(codes(gone.errors)).toEqual(['HTTP']);
    expect(gone.stats.complete).toBe(true);
    const down = await runRecipe(
      detailRecipe(),
      site({ ...pages, '/p/otra': { status: 500 } }).deps,
    );
    expect(down.stats).toMatchObject({
      complete: false,
      stopReason: 'COMPLETED',
      itemsFound: 1,
    });
  });

  it('API JSON: importe exacto, existencias numéricas y precio ausente', async () => {
    const json = (path: string) => ({ from: 'json', path });
    const recipe = recipeSchema.parse({
      ...htmlRecipe(),
      method: 'json-api',
      categories: [],
      entryUrls: [`${SITE}/api/productos`],
      pagination: { type: 'next-link', path: 'links.next' },
      item: { path: 'data.items', link: json('slug') },
      fields: {
        title: json('name'),
        price: json('price'),
        currency: json('currency'),
        sku: json('id'),
        availability: json('stock'),
      },
    });
    const web = site({
      '/api/productos': page('api.json'),
      '/api/productos?page=2':
        '{"data":{"items":[{"id":104,"name":"T","price":7,"currency":"USD"}]}}',
    });
    const { items, stats } = await runRecipe(recipe, web.deps);
    expect(items.map((i) => [i.externalId, i.price, i.availability])).toEqual([
      ['101', '1234.567', 'IN_STOCK'],
      ['102', '20', 'OUT_OF_STOCK'],
      ['103', null, null],
      ['104', '7', null],
    ]);
    expect(stats.complete).toBe(true);
    const broken = await runRecipe(
      recipe,
      site({ '/api/productos': '<html>' }).deps,
    );
    expect(codes(broken.errors)).toEqual(['PARSE', 'MIN_ITEMS']);
  });

  it('sitemap: sigue el índice, filtra por ruta y no sale del sitio', async () => {
    const recipe = detailRecipe({
      item: {},
      pagination: {
        type: 'sitemap',
        url: `${SITE}/sitemap.xml`,
        pathPrefix: '/p/',
      },
      categories: [{ name: 'Tóner', url: `${SITE}/p/`, categoryKey: 'toner' }],
    });
    const web = site({
      '/sitemap.xml': page('sitemap-indice.xml'),
      '/sitemap-productos.xml': page('sitemap.xml'),
      '/p/toner-85a': page('ficha-jsonld.html'),
    });
    const { items, errors } = await runRecipe(recipe, web.deps);
    expect(web.read).toEqual([
      '/sitemap.xml',
      '/sitemap-productos.xml',
      '/p/toner-85a',
    ]);
    expect(items.map((i) => [i.externalId, i.categoryKey])).toEqual([
      ['T-85A', 'toner'],
    ]);
    expect(codes(errors)).toEqual(['OFF_SITE']);
  });
});

describe('runRecipe · barreras y topes', () => {
  it('una categoría que desaparece deja la ejecución incompleta', async () => {
    const categories = [
      { name: 'Tóner', url: `${SITE}/toner`, categoryKey: 'toner' },
      { name: 'Tinta', url: `${SITE}/tinta`, categoryKey: 'tinta' },
    ];
    const web = site({ '/toner': page('listado-2.html') });
    const { stats } = await runRecipe(htmlRecipe({ categories }), web.deps);
    expect(stats).toMatchObject({
      stopReason: 'COMPLETED',
      itemsFound: 2,
      complete: false,
    });
  });

  it('un lector colgado no supera el tope de minutos', async () => {
    let calls = 0;
    const now = () => (calls++ === 0 ? 0 : 59_990);
    const reader = { readPage: () => new Promise<PageResult>(() => {}) };
    const limits = { delayMs: 1500, maxPages: 5, maxMinutes: 1 };
    const { stats } = await runRecipe(htmlRecipe({ limits }), { reader, now });
    expect(stats.stopReason).toBe('MAX_MINUTES');
  });

  const links = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => `<a class="nombre" href="/p/${i}">x</a>`,
    ).join('');

  it('vuelve a validar la receta', async () => {
    const recipe = {
      ...htmlRecipe(),
      limits: { delayMs: 0, maxPages: 1, maxMinutes: 1 },
    };
    const web = site({});
    await expect(runRecipe(recipe, web.deps)).rejects.toThrow();
    expect(web.read).toEqual([]);
  });

  it('nunca pide enlaces de fuera ni de otro protocolo', async () => {
    const web = site({
      '/toner':
        '<a class="nombre" href="https://otra.example/p">x</a><a class="nombre" href="javascript:alert(1)">y</a>',
    });
    const { errors, items } = await runRecipe(detailRecipe(), web.deps);
    expect(web.read).toEqual(['/toner']);
    expect(items).toEqual([]);
    expect(codes(errors)).toEqual(['OFF_SITE', 'OFF_SITE', 'MIN_ITEMS']);
  });

  it('descarta la página si la redirección sale del sitio', async () => {
    const web = site({
      '/toner': {
        url: 'https://otra.example/toner',
        html: page('listado.html'),
      },
    });
    const { items, errors, stats } = await runRecipe(htmlRecipe(), web.deps);
    expect(items).toEqual([]);
    expect(codes(errors)).toContain('OFF_SITE');
    expect(stats.complete).toBe(false);
  });

  it.each<[string, Answer]>([
    ['403', { status: 403 }],
    ['429', { status: 429 }],
    ['desafío con respuesta 200', page('desafio.html')],
  ])('si el sitio bloquea se detiene: %s', async (_, answer) => {
    const web = site({ '/toner': links(3), '/p/0': answer });
    const { stats, errors } = await runRecipe(detailRecipe(), web.deps);
    expect(web.read).toEqual(['/toner', '/p/0']);
    expect(stats).toMatchObject({ stopReason: 'BLOCKED', complete: false });
    expect(codes(errors)).toContain('BLOCKED');
  });

  it('respeta robots.txt: anota la página y sigue con las demás', async () => {
    class RobotsBlockedError extends Error {}
    const web = site({
      '/toner':
        '<a class="nombre" href="/p/0">x</a><a class="nombre" href="/p/toner-85a">x</a>',
      '/p/0': new RobotsBlockedError('bloqueada por robots.txt'),
      '/p/toner-85a': page('ficha-jsonld.html'),
    });
    const { items, errors, stats } = await runRecipe(detailRecipe(), web.deps);
    expect(codes(errors)).toEqual(['ROBOTS']);
    expect(items).toHaveLength(1);
    expect(stats.complete).toBe(false);
  });

  it('corta por páginas', async () => {
    const limits = { delayMs: 1500, maxPages: 2, maxMinutes: 5 };
    const web = site({
      '/toner': `<a class="nombre" href="/p/toner-85a">x</a>${links(5)}`,
      '/p/toner-85a': page('ficha-jsonld.html'),
    });
    const { stats } = await runRecipe(detailRecipe({ limits }), web.deps);
    expect(web.read).toHaveLength(2);
    expect(stats).toMatchObject({
      stopReason: 'MAX_PAGES',
      complete: false,
      itemsFound: 1,
    });
  });

  it('corta por minutos', async () => {
    const limits = { delayMs: 25_000, maxPages: 50, maxMinutes: 1 };
    const web = site({ '/toner': links(9) });
    const { stats } = await runRecipe(detailRecipe({ limits }), web.deps);
    expect(web.read).toHaveLength(3);
    expect(stats.stopReason).toBe('MAX_MINUTES');
  });

  it('se detiene tras 5 fallos seguidos', async () => {
    const pages: Record<string, Answer> = { '/toner': links(9) };
    for (let i = 0; i < 9; i++) pages[`/p/${i}`] = new Error('sin conexión');
    const web = site(pages);
    const { stats } = await runRecipe(detailRecipe(), web.deps);
    expect(web.read).toHaveLength(6);
    expect(stats).toMatchObject({ stopReason: 'SITE_DOWN', complete: false });
  });

  it('cancelar interrumpe una lectura colgada y conserva lo recogido', async () => {
    const stop = new AbortController();
    const web = site({ '/toner': page('listado.html') });
    const readPage = web.deps.reader.readPage;
    web.deps.reader.readPage = (url) => {
      if (!url.includes('page=2')) return readPage(url);
      setTimeout(() => stop.abort(), 5);
      return new Promise(() => {});
    };
    const { stats, items } = await runRecipe(htmlRecipe(), {
      ...web.deps,
      signal: stop.signal,
    });
    expect(stats).toMatchObject({ stopReason: 'ABORTED', complete: false });
    expect(items).toHaveLength(3);
  });

  it('cancelar interrumpe también la espera real', async () => {
    const stop = new AbortController();
    const { reader } = site({ '/toner': page('listado.html') }).deps;
    setTimeout(() => stop.abort(), 20);
    const { stats } = await runRecipe(htmlRecipe(), {
      reader,
      signal: stop.signal,
    });
    expect(stats).toMatchObject({ stopReason: 'ABORTED', pagesRead: 1 });
  });

  it('cancelada antes de empezar no lee nada', async () => {
    const web = site({});
    const { stats } = await runRecipe(htmlRecipe(), {
      ...web.deps,
      signal: AbortSignal.abort(),
    });
    expect(web.read).toEqual([]);
    expect(stats.stopReason).toBe('ABORTED');
  });

  it('el método navegador responde «no disponible»', async () => {
    const web = site({});
    const { stats, errors } = await runRecipe(
      htmlRecipe({ method: 'browser' }),
      web.deps,
    );
    expect(web.read).toEqual([]);
    expect(stats).toMatchObject({ stopReason: 'UNAVAILABLE', complete: false });
    expect(errors[0].message).toContain('no disponible');
  });
});

describe('runRecipe · lecturas parciales (RULE-021)', () => {
  const next = (n: number) => `<a class="sig" href="?page=${n}">Siguiente</a>`;
  const param = { pagination: { type: 'param', param: 'page' } };

  it('página siguiente sin productos', async () => {
    const web = site({
      '/toner': card('a', '5 USD') + next(2),
      '/toner?page=2': '<p>Vuelva más tarde</p>',
    });
    const { stats, errors } = await runRecipe(htmlRecipe(), web.deps);
    expect(codes(errors)).toEqual(['NO_ITEMS']);
    expect(stats.complete).toBe(false);
  });

  it.each<[string, Answer]>([
    ['vacía', '<p></p>'],
    ['404', { status: 404 }],
  ])('página por parámetro %s entre otras con productos', async (_, gap) => {
    const web = site({
      '/toner': card('a', '5 USD'),
      '/toner?page=2': gap,
      '/toner?page=3': card('b', '6 USD'),
    });
    const { items, stats, errors } = await runRecipe(
      htmlRecipe(param),
      web.deps,
    );
    expect(items.map((i) => i.externalId)).toEqual(['a', 'b']);
    expect(codes(errors)).toEqual(['NO_ITEMS']);
    expect(stats.complete).toBe(false);
  });

  it('dos páginas por parámetro vacías son el final', async () => {
    const web = site({
      '/toner': card('a', '5 USD'),
      '/toner?page=2': '<p></p>',
      '/toner?page=3': '<p></p>',
    });
    const { stats } = await runRecipe(htmlRecipe(param), web.deps);
    expect(stats).toMatchObject({ complete: true, pagesRead: 3 });
  });

  it('una página con solo repetidos no corta la cadena de enlaces', async () => {
    const web = site({
      '/toner': card('a', '5 USD') + next(2),
      '/toner?page=2': card('a', '5 USD') + next(3),
      '/toner?page=3': card('b', '6 USD') + next(3),
    });
    const { items, stats } = await runRecipe(htmlRecipe(), web.deps);
    expect(items).toHaveLength(2);
    expect(stats).toMatchObject({ complete: true, pagesRead: 3 });
  });

  const link = (path: string) => `<a class="nombre" href="${path}">x</a>`;
  const jsonLd = (body: string) =>
    `<script type="application/ld+json">${body}</script>`;
  const product = (extra: object = {}) =>
    jsonLd(
      JSON.stringify({
        '@type': 'Product',
        name: 'T',
        offers: { price: '5.00', priceCurrency: 'USD' },
        ...extra,
      }),
    );

  it('bloque Product roto en una ficha: no se lee el de al lado', async () => {
    const web = site({
      '/toner': link('/p/1'),
      '/p/1': jsonLd('{"@type":"Product","name":"T",') + product(),
    });
    const { items, errors, stats } = await runRecipe(detailRecipe(), web.deps);
    expect(items).toEqual([]);
    expect(codes(errors)).toEqual(['PARSE', 'MIN_ITEMS']);
    expect(stats.complete).toBe(false);
  });

  it('bloque Product roto en un listado: conserva los demás', async () => {
    const recipe = detailRecipe({
      item: { link: { from: 'json-ld', path: 'url' } },
      fields: {
        title: { from: 'json-ld', path: 'name' },
        price: { from: 'json-ld', path: 'offers.price' },
        currency: { from: 'json-ld', path: 'offers.priceCurrency' },
      },
    });
    const web = site({
      '/toner': jsonLd('{"@type":"Product"') + product({ url: '/p/2' }),
    });
    const { items, errors, stats } = await runRecipe(recipe, web.deps);
    expect(items).toHaveLength(1);
    expect(codes(errors)).toEqual(['PARSE']);
    expect(stats.complete).toBe(false);
  });

  it('ficha de otro sitio: no se abre y va a skipped', async () => {
    const web = site({
      '/toner': link('/p/1') + link('https://otra.example/p/2'),
      '/p/1': product(),
    });
    const { items, errors, skipped, stats } = await runRecipe(
      detailRecipe(),
      web.deps,
    );
    expect(items).toHaveLength(1);
    expect(codes(errors)).toEqual(['OFF_SITE']);
    expect(skipped).toEqual([
      {
        url: 'https://otra.example/p/2',
        categoryKey: 'toner',
        reason: 'OFF_SITE',
      },
    ]);
    expect(stats.complete).toBe(true);
  });

  it('ficha de sitemap sin campos y categoría por segmentos de ruta', async () => {
    const loc = (path: string) => `<url><loc>${SITE}${path}</loc></url>`;
    const recipe = detailRecipe({
      item: {},
      pagination: { type: 'sitemap', url: `${SITE}/s.xml` },
    });
    const web = site({
      '/s.xml': `<urlset>${loc('/toner/1')}${loc('/toner-compatibles/2')}${loc('/nosotros')}</urlset>`,
      '/toner/1': product(),
      '/toner-compatibles/2': product(),
      '/nosotros': '<h1>Nosotros</h1>',
    });
    const { items, errors, skipped, stats } = await runRecipe(recipe, web.deps);
    expect(items.map((i) => i.categoryKey)).toEqual(['toner', null]);
    expect(codes(errors)).toEqual(['NO_ITEMS']);
    expect(skipped).toEqual([
      { url: `${SITE}/nosotros`, categoryKey: null, reason: 'NO_ITEMS' },
    ]);
    expect(stats).toMatchObject({
      complete: true,
      categories: [
        { categoryKey: 'toner', complete: true },
        { categoryKey: null, complete: true },
      ],
    });
  });

  it('ficha cuyo Product declara otra URL del sitio: se descarta', async () => {
    const web = site({
      '/toner': link('/p/1'),
      '/p/1': product({ url: '/p/otro', sku: 'Z' }),
    });
    const { items, errors, stats } = await runRecipe(detailRecipe(), web.deps);
    expect(items).toEqual([]);
    expect(codes(errors)).toEqual(['URL_MISMATCH', 'MIN_ITEMS']);
    expect(stats.complete).toBe(false);
  });

  it('mismo sku con otro precio: conflicto, a skipped con sus URL', async () => {
    const cards =
      card('a', '5 USD') + card('a', '6 USD', '/p/z') + card('a', '5 USD');
    const web = site({ '/toner': cards + card('b', '7 USD') });
    const { items, errors, skipped, stats } = await runRecipe(
      htmlRecipe(),
      web.deps,
    );
    expect(items.map((i) => i.externalId)).toEqual(['b']);
    expect(codes(errors)).toEqual(['ID_CONFLICT']);
    expect(skipped).toEqual(
      ['/p/a', '/p/z'].map((path) => ({
        url: SITE + path,
        externalId: 'a',
        categoryKey: 'toner',
        reason: 'ID_CONFLICT',
      })),
    );
    expect(stats.complete).toBe(true);
  });

  it('mismo sku con otro título: conflicto; mayúsculas y acentos no cuentan', async () => {
    const titled = (id: string, title: string) =>
      `<li class="card" data-id="${id}"><a class="nombre" href="/p/${id}">${title}</a><i class="precio">5 USD</i></li>`;
    const web = site({
      '/toner':
        titled('a', 'Tóner  85A') +
        titled('a', 'TONER 85a') +
        titled('b', 'Tóner') +
        titled('b', 'Tinta'),
    });
    const { items } = await runRecipe(htmlRecipe(), web.deps);
    expect(items.map((i) => i.externalId)).toEqual(['a']);
  });

  it.each([
    [card('a', '5 USD', '/z/a') + card('a', 'Consultar', '/b/a')],
    [card('a', 'Consultar', '/b/a') + card('a', '5 USD', '/z/a')],
  ])(
    'mismo sku en dos URL: un producto, precio válido y primera URL',
    async (cards) => {
      const { items, skipped, stats } = await runRecipe(
        htmlRecipe(),
        site({ '/toner': cards }).deps,
      );
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        price: '5',
        url: `${SITE}/b/a`,
        errors: [],
      });
      expect(skipped).toEqual([]);
      expect(stats).toMatchObject({ complete: true, duplicates: 1 });
    },
  );

  it('la misma ficha con y sin www., barra o https es un solo producto', async () => {
    const web = site({
      '/toner':
        card('', '5 USD', 'http://www.tienda.example/p/1/') +
        card('', '5 USD', '/p/1'),
    });
    const { items, stats } = await runRecipe(htmlRecipe(), web.deps);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      externalId: `${SITE}/p/1`,
      identifiedBy: 'url',
      url: 'http://www.tienda.example/p/1/',
    });
    expect(stats).toMatchObject({ complete: true, duplicates: 1 });
  });

  it('sku ambiguo o no válido: el producto no entra', async () => {
    const fields = { ...htmlRecipe().fields, sku: css('.sku') };
    const withSku = (id: string, skus: string) =>
      `<li class="card"><a class="nombre" href="/p/${id}">T</a><i class="precio">5 USD</i>${skus}</li>`;
    const web = site({
      '/toner':
        withSku('1', '<u class="sku">A</u><u class="sku">B</u>') +
        withSku('2', '<u class="sku">N/A</u>') +
        withSku('3', '<u class="sku"></u>'),
    });
    const { items, errors, stats } = await runRecipe(
      htmlRecipe({ fields }),
      web.deps,
    );
    expect(items.map((i) => i.externalId)).toEqual([`${SITE}/p/3`]);
    expect(codes(errors)).toEqual(['BAD_SKU', 'BAD_SKU']);
    expect(stats.complete).toBe(true);
  });

  it('más del 10 % descartado o retirado, y al menos 3: incompleta', async () => {
    const run = async (good: number, bad: number) => {
      const pages: Record<string, Answer> = {};
      let listing = '';
      for (let i = 0; i < good + bad; i++) {
        listing += link(`/p/${i}`);
        // Alterna retiradas (404) y descartadas por sku.
        if (i >= bad) pages[`/p/${i}`] = product({ sku: `s${i}` });
        else if (i % 2) pages[`/p/${i}`] = product({ sku: 'N/A' });
      }
      pages['/toner'] = listing;
      const limits = { delayMs: 1500, maxPages: 100, maxMinutes: 60 };
      return runRecipe(detailRecipe({ limits }), site(pages).deps);
    };
    expect((await run(1, 2)).stats.complete).toBe(true);
    expect((await run(27, 3)).stats.complete).toBe(true);
    const many = await run(26, 3);
    expect(many.stats).toMatchObject({
      complete: false,
      categories: [{ categoryKey: 'toner', complete: false }],
    });
    expect(codes(many.errors)).toContain('TOO_MANY_SKIPPED');
    expect(many.skipped).toHaveLength(1);
  });

  it('descartado sin URL conocida: incompleta', async () => {
    const noLink = `<li class="card" data-id="N/A"><b class="nombre">X</b><i class="precio">5 USD</i></li>`;
    const web = site({ '/toner': card('a', '5 USD') + noLink });
    const { skipped, stats } = await runRecipe(htmlRecipe(), web.deps);
    expect(skipped).toEqual([]);
    expect(stats.complete).toBe(false);
  });

  it('cada categoría dice si se leyó entera, también si se corta', async () => {
    const keys = ['toner', 'tinta', 'papel'];
    const categories = keys.map((key) => ({
      name: key,
      url: `${SITE}/${key}`,
      categoryKey: key,
    }));
    const web = site({
      '/toner': card('a', '5 USD'),
      '/tinta': { status: 500 },
      '/papel': card('b', '5 USD'),
    });
    const all = await runRecipe(htmlRecipe({ categories }), web.deps);
    expect(all.stats.categories.map((c) => c.complete)).toEqual([
      true,
      false,
      true,
    ]);
    expect(all.stats.complete).toBe(false);
    const limits = { delayMs: 1500, maxPages: 1, maxMinutes: 5 };
    const cut = await runRecipe(htmlRecipe({ categories, limits }), web.deps);
    expect(cut.stats.categories.map((c) => c.complete)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it.each([
    ['mantenimiento', '/mantenimiento', '<h1>Volvemos pronto</h1>'],
    ['la portada', '/', product({ sku: 'P' })],
  ])('ficha que redirige a %s: no se guarda', async (_, path, html) => {
    const web = site({
      '/toner': link('/p/1') + link('/p/2'),
      '/p/1': { url: SITE + path, html },
      '/p/2': product({ sku: 'B' }),
    });
    const recipe = detailRecipe({
      fields: { ...detailRecipe().fields, title: css('h1') },
      validation: { minItems: 1, required: ['title'] },
    });
    const { items, errors, skipped, stats } = await runRecipe(
      path === '/'
        ? detailRecipe()
        : {
            ...recipe,
            validation: { minItems: 1, required: ['title', 'price'] },
          },
      web.deps,
    );
    expect(items.map((i) => i.externalId)).toEqual(['B']);
    expect(codes(errors)).toEqual(['REDIRECT']);
    expect(skipped).toEqual([
      { url: `${SITE}/p/1`, categoryKey: 'toner', reason: 'REDIRECT' },
    ]);
    expect(stats.complete).toBe(false);
  });

  it('ficha que redirige a otra completa: vale', async () => {
    const web = site({
      '/toner': link('/p/1'),
      '/p/1': { url: `${SITE}/p/1-toner`, html: product({ sku: 'A' }) },
    });
    const { items, stats } = await runRecipe(detailRecipe(), web.deps);
    expect(items[0].url).toBe(`${SITE}/p/1-toner`);
    expect(stats.complete).toBe(true);
  });

  it('dos direcciones que redirigen a la misma ficha válida: un producto', async () => {
    const x = { url: `${SITE}/x`, html: product({ sku: 'X' }) };
    const web = site({
      '/toner': link('/toner/x') + link('/ofertas/x'),
      '/toner/x': x,
      '/ofertas/x': x,
    });
    const { items, errors, skipped, stats } = await runRecipe(
      detailRecipe(),
      web.deps,
    );
    expect(items.map((i) => [i.externalId, i.url])).toEqual([
      ['X', `${SITE}/x`],
    ]);
    expect(errors).toEqual([]);
    expect(skipped.map((s) => [s.url, s.reason])).toEqual([
      [`${SITE}/toner/x`, 'REDIRECT'],
      [`${SITE}/ofertas/x`, 'REDIRECT'],
    ]);
    expect(stats.complete).toBe(true);
  });

  it.each([
    ['después', '/p/1', '/p/2'],
    ['antes', '/p/2', '/p/1'],
  ])(
    'un retirado que redirige %s a uno activo no lo pierde',
    async (_, a, b) => {
      const web = site({
        '/toner': link(a) + link(b),
        '/p/1': product({ sku: 'A' }),
        '/p/2': { url: `${SITE}/p/1`, html: product({ sku: 'A' }) },
      });
      const { items, skipped, stats } = await runRecipe(
        detailRecipe(),
        web.deps,
      );
      expect(items.map((i) => i.url)).toEqual([`${SITE}/p/1`]);
      expect(skipped).toEqual([
        { url: `${SITE}/p/2`, categoryKey: 'toner', reason: 'REDIRECT' },
      ]);
      expect(stats.complete).toBe(true);
    },
  );

  it('muchas redirecciones válidas no cuentan como descartes', async () => {
    const pages: Record<string, Answer> = {};
    let listing = '';
    for (let i = 0; i < 10; i++) {
      listing += link(`/toner/${i}`);
      const html = product({ sku: `s${i}` });
      pages[`/toner/${i}`] = { url: `${SITE}/p/${i}`, html };
    }
    const web = site({ ...pages, '/toner': listing });
    const { stats } = await runRecipe(detailRecipe(), web.deps);
    expect(stats).toMatchObject({
      itemsFound: 10,
      complete: true,
      categories: [{ categoryKey: 'toner', complete: true }],
    });
  });

  it.each([
    ['mantenimiento', '/mantenimiento', '<h1>Volvemos pronto</h1>'],
    ['el listado', '/toner', product({ sku: 'P' })],
    [
      'una página con el precio de un relacionado',
      '/p/z',
      product({ url: '/p/otro' }) + product({ sku: 'R' }),
    ],
  ])(
    'dos fichas que redirigen a %s: no vale ninguna',
    async (_, path, html) => {
      const bad = { url: SITE + path, html };
      const web = site({
        '/toner': link('/p/1') + link('/p/2') + link('/p/3'),
        '/p/1': bad,
        '/p/2': bad,
        '/p/3': product({ sku: 'C' }),
      });
      const { items, skipped, stats } = await runRecipe(
        detailRecipe(),
        web.deps,
      );
      expect(items.map((i) => i.externalId)).toEqual(['C']);
      expect(skipped.map((s) => s.url)).toEqual([`${SITE}/p/1`, `${SITE}/p/2`]);
      expect(stats.complete).toBe(false);
    },
  );

  it.each([
    'http://schema.org/Product',
    'https://schema.org/Product',
    'Product',
    'http:\\/\\/schema.org\\/Product',
  ])('bloque roto con tipo %s: se anota', async (type) => {
    const recipe = detailRecipe({
      item: { link: { from: 'json-ld', path: 'url' } },
      fields: {
        title: { from: 'json-ld', path: 'name' },
        price: { from: 'json-ld', path: 'offers.price' },
        currency: { from: 'json-ld', path: 'offers.priceCurrency' },
      },
    });
    const web = site({
      '/toner': jsonLd(`{"@type":"${type}",`) + product({ url: '/p/2' }),
    });
    const { errors, stats } = await runRecipe(recipe, web.deps);
    expect(codes(errors)).toEqual(['PARSE']);
    expect(stats.complete).toBe(false);
  });

  it('enlace de otro sitio en un listado sin sku: skipped dice OFF_SITE', async () => {
    const web = site({
      '/toner':
        card('a', '5 USD') + card('', '5 USD', 'https://otra.example/p'),
    });
    const { skipped, stats } = await runRecipe(htmlRecipe(), web.deps);
    expect(skipped).toEqual([
      {
        url: 'https://otra.example/p',
        categoryKey: 'toner',
        reason: 'OFF_SITE',
      },
    ]);
    expect(stats.complete).toBe(true);
  });

  it('una página que tarda demasiado se corta: PARSE e incompleta', async () => {
    const web = site({
      '/toner': Array.from({ length: 200 }, (_, i) =>
        card(`s${i}`, '5 USD'),
      ).join(''),
    });
    let clock = 0;
    const now = () => (clock += 100);
    const { items, errors, stats } = await runRecipe(htmlRecipe(), {
      ...web.deps,
      now,
    });
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThan(100);
    expect(codes(errors)).toEqual(['PARSE']);
    expect(stats.complete).toBe(false);
  });

  it('un precio en un texto cortado no vale', async () => {
    const hard = '\u00a0'.repeat(9000);
    const web = site({ '/toner': card('a', `12${hard}50 USD`) });
    const { items } = await runRecipe(htmlRecipe(), web.deps);
    expect(items[0]).toMatchObject({ price: null, currency: null });
    expect(items[0].errors[0]).toMatchObject({ field: 'price' });
  });

  it('un sku en un texto cortado no vale', async () => {
    const fields = { ...htmlRecipe().fields, sku: css('.sku') };
    const sku = `<u class="sku">A${'\u00a0'.repeat(9000)}B</u>`;
    const web = site({
      '/toner': `<li class="card"><a class="nombre" href="/p/1">T</a><i class="precio">5 USD</i>${sku}</li>`,
    });
    const { errors } = await runRecipe(htmlRecipe({ fields }), web.deps);
    expect(codes(errors)).toContain('BAD_SKU');
  });

  it('API: un 400 tras una página buena es el final', async () => {
    const json = (path: string) => ({ from: 'json', path });
    const recipe = recipeSchema.parse({
      ...htmlRecipe(),
      ...param,
      method: 'json-api',
      item: { path: '$', link: json('u') },
      fields: { title: json('t'), price: json('p'), currency: json('c') },
    });
    const good = '[{"u":"/p/1","t":"T","p":5,"c":"USD"}]';
    const web = (first: Answer) =>
      site({
        '/toner': first,
        '/toner?page=2': { status: 400 },
        '/toner?page=3': { status: 400 },
      }).deps;
    const done = await runRecipe(recipe, web(good));
    expect(done.errors).toEqual([]);
    expect(done.stats.complete).toBe(true);
    const failed = await runRecipe(recipe, web({ status: 400 }));
    expect(failed.stats.complete).toBe(false);
  });
});

describe('runRecipe · páginas hostiles', () => {
  it('isChallengePage distingue el desafío de una página normal', () => {
    expect(isChallengePage(page('desafio.html'))).toBe(true);
    expect(isChallengePage(page('listado.html'))).toBe(false);
    for (const title of ['Un momento&hellip;', 'Verifying you are human'])
      expect(isChallengePage(`<title>${title}</title>`)).toBe(true);
    const icon = '<svg><title>Captcha</title></svg>';
    expect(isChallengePage(`${icon}<title>Tienda</title>`)).toBe(false);
    expect(isChallengePage(`${icon}<title>Un momento…</title>`)).toBe(true);
    const script = '<script src="/_Incapsula_Resource?a=1"></script>';
    expect(isChallengePage(`<title>Tienda</title>${script}`)).toBe(false);
    expect(
      isChallengePage('<iframe src="/_Incapsula_Resource?a=1"></iframe>'),
    ).toBe(true);
    expect(isChallengePage(null as never)).toBe(false);
    expect(isChallengePage(undefined as never)).toBe(false);
  });

  it('HTML con 60.000 niveles no pierde lo recogido ni lanza', async () => {
    const deep = '<div>'.repeat(60_000);
    const web = site({
      '/toner':
        card('a', '5 USD') + '<a class="sig" href="?page=2">Siguiente</a>',
      '/toner?page=2': `<li class="card" data-id="b"><a class="nombre" href="/p/b">T</a><i class="precio">${deep}6 USD`,
    });
    const { items, stats } = await runRecipe(htmlRecipe(), web.deps);
    expect(items[0].externalId).toBe('a');
    // O se lee bien o se anota: nunca completa y sin el producto.
    expect(stats.complete).toBe(items[1]?.price === '6');
  });

  it('un fallo inesperado en una página se anota y conserva lo anterior', async () => {
    const web = site({
      '/toner':
        card('a', '5 USD') + '<a class="sig" href="?page=2">Siguiente</a>',
      '/toner?page=2': { html: null as unknown as string },
    });
    const { items, errors, stats } = await runRecipe(htmlRecipe(), web.deps);
    expect(items).toHaveLength(1);
    expect(codes(errors)).toContain('PARSE');
    expect(stats.complete).toBe(false);
  });

  it.each(['<title', '<title ', '<title>', '<title\n', ' '])(
    '5 MB de %j no bloquean el hilo',
    async (piece) => {
      const html = piece.repeat(Math.ceil(5_000_000 / piece.length));
      const deps = site({ '/toner': html }).deps;
      const started = performance.now();
      await new PageVisitor(htmlRecipe(), deps, () => 0).visit(
        `${SITE}/toner`,
        null,
      );
      expect(performance.now() - started).toBeLessThan(500);
    },
    10_000,
  );

  it.each([
    'Un momento…',
    'Verificando que usted es humano',
    '\n Just a moment...',
  ])('desafío por título: %j', async (title) => {
    const web = site({ '/toner': `<TITLE lang="es">${title}</TITLE>` });
    const { stats } = await runRecipe(htmlRecipe(), web.deps);
    expect(stats.stopReason).toBe('BLOCKED');
  });
});
