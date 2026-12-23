import { readFileSync } from 'node:fs';
import { recipeSchema } from '../recipe/recipe.schema.js';
import type { PageResult, Recipe } from '../recipe/recipe.types.js';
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
    validation: {},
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
    const { items } = await runRecipe(htmlRecipe({ fields }), site(pages).deps);
    expect(items[1]).toMatchObject({
      price: '1234',
      currency: 'CUP',
      errors: [],
    });
  });

  it('marca precio fuera de rango, moneda dudosa y campo obligatorio ausente', async () => {
    const card = (id: string, price: string) =>
      `<li class="card" data-id="${id}"><a class="nombre" href="/p/${id}">T</a><i class="precio">${price}</i></li>`;
    const web = site({
      '/toner': card('a', '1 USD') + card('b', '$20') + card('c', ''),
    });
    const { items } = await runRecipe(
      htmlRecipe({ validation: { priceRange: { min: '2', max: '500' } } }),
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
    expect(repeated.read).toHaveLength(3);
    const missing = await runRecipe(recipe, site(pages).deps);
    expect(missing.stats).toMatchObject({ complete: true, pagesRead: 3 });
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
      '/api/productos?page=2': '{"data":{"items":[]}}',
    });
    const { items, stats } = await runRecipe(recipe, web.deps);
    expect(items.map((i) => [i.externalId, i.price, i.availability])).toEqual([
      ['101', '1234.567', 'IN_STOCK'],
      ['102', '20', 'OUT_OF_STOCK'],
      ['103', null, null],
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
    const web = site({ '/toner': links(5), '/p/0': page('ficha-jsonld.html') });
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
