import * as sample from '../../../test/fixtures/tiodomin.samples.js';
import { fakeStore, type Handler, PASSWORD, reply, USER } from '../../../test/helpers/tiodomin-server.js';
import type { StoreCatalogReading } from './store.gateway.js';
import { createTioDominClient } from './tiodomin.client.js';
import { createTioDominGateway, type TioDominGatewayOptions } from './tiodomin.gateway.js';

const stores: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(stores.splice(0).map((s) => s.close()));
});

interface Shop {
  /** Páginas de la lista pública. */
  pages?: unknown[][];
  /** Slugs de productos_slugs; por defecto, los de los productos de la lista. */
  slugs?: string[];
  account?: unknown[][];
  routes?: Record<string, Handler>;
  options?: Partial<TioDominGatewayOptions>;
  withAccount?: boolean;
}

const paged =
  (pages: unknown[][], wrap: typeof sample.publicPage | typeof sample.accountPage): Handler =>
  ({ query }, res) => {
    const page = Number(query.page);
    reply(res, 200, wrap(pages[page - 1], { page, lastPage: pages.length, total: pages.flat().length }));
  };

async function shop({ pages = [[sample.product(1)]], slugs, account, routes, options, withAccount }: Shop = {}) {
  const products = pages.flat().filter((p) => !(p as sample.Json).products) as sample.Json[];
  const locs = (slugs ?? products.map((p) => p.slug as string)).map((slug) => ({ loc: `/products/${slug}` }));
  const store = await fakeStore({
    '/api/public/products': paged(pages, sample.publicPage),
    '/api/public/products_slugs': (_, res) => reply(res, 200, [...locs, { loc: '/store?category=Paneles' }]),
    '/api/products': paged(account ?? [[]], sample.accountPage),
    ...routes,
  });
  stores.push(store);
  const client = createTioDominClient(
    {
      baseUrl: store.baseUrl,
      currency: 'USD',
      account: (withAccount ?? account) ? { user: USER, password: PASSWORD } : null,
    },
    { sleep: async () => {} },
  );
  return { store, gateway: createTioDominGateway(client, { currency: 'USD', ...options }) };
}

const read = async (setup: Shop) => (await shop(setup)).gateway.readCatalog();
const codes = (reading: StoreCatalogReading) => reading.issues.map((i) => `${i.stage}:${i.code}`);
const item = (reading: StoreCatalogReading, id: string) => reading.items.find((i) => i.externalId === id)!;

describe('catálogo de la tienda: lectura completa', () => {
  it('recorre todas las páginas y sin cuenta deja existencias y vendidos en null', async () => {
    const reading = await read({ pages: [[sample.product(1), sample.product(2)], [sample.product(3)]] });
    expect(reading).toMatchObject({ catalog: 'COMPLETE', inventory: 'NOT_CONFIGURED', issues: [], hiddenSlugs: [] });
    expect(reading.items.map((i) => i.externalId)).toEqual(['product:1', 'product:2', 'product:3']);
    expect(reading.items[0]).toEqual({
      externalId: 'product:1',
      kind: 'product',
      slug: 'producto-1',
      sku: null,
      name: 'Producto 1',
      brand: 'Marca Uno',
      categories: ['Paneles'],
      currency: 'USD',
      regularPrice: '150',
      salePrice: '120.5',
      priceRange: null,
      hasVariants: false,
      available: true,
      stock: null,
      sold: null,
      warnings: [],
    });
  });

  it('un combo que tapa a un producto con su mismo id: están los dos', async () => {
    const { store, gateway } = await shop({
      pages: [[sample.product(1), sample.combo(12)]],
      slugs: ['producto-1', 'producto-12'],
      routes: { '/api/public/products/producto-12': (_, res) => reply(res, 200, sample.detail(12)) },
    });
    const reading = await gateway.readCatalog();
    expect(reading).toMatchObject({ catalog: 'COMPLETE', issues: [] });
    expect(item(reading, 'combo:12')).toMatchObject({ sku: 'C-12', salePrice: '250.25', regularPrice: '300', available: true });
    expect(item(reading, 'product:12')).toMatchObject({
      kind: 'product', slug: 'producto-12', sku: 'P-12', salePrice: '120.5', regularPrice: '150', available: true, stock: null,
    });
    // Solo se pide la ficha del que falta.
    expect(store.paths().filter((p) => p.includes('/products/'))).toEqual(['GET /api/public/products/producto-12']);
  });

  it('un producto oculto no es un fallo ni un borrado: se informa aparte', async () => {
    const reading = await read({ slugs: ['producto-1', 'oculto'] });
    expect(reading).toMatchObject({ catalog: 'COMPLETE', hiddenSlugs: ['oculto'], issues: [] });
    expect(reading.items).toHaveLength(1);
  });

  it('ningún dato de clientes ni credencial llega al resultado', async () => {
    const reading = await read({
      pages: [[sample.product(1), sample.combo(2)]],
      slugs: ['producto-1', 'producto-9'],
      account: [[{ ...sample.accountProduct(1), user_id: 7001 }]],
      routes: { '/api/public/products/producto-9': (_, res) => reply(res, 200, sample.detail(9)) },
    });
    expect(reading.items).toHaveLength(3);
    const text = JSON.stringify(reading);
    expect(text).not.toMatch(/700\d|favorites|user|email|phone|persona@|token|Bearer/i);
    expect(text).not.toContain(PASSWORD);
  });
});

describe('catálogo de la tienda: precios', () => {
  const only = async (raw: sample.Json, others: unknown[] = [sample.product(99)]) =>
    (await read({ pages: [[raw, ...others]] })).items[0];

  it('variantes: rango comprobado y ningún precio inventado', async () => {
    expect(await only(sample.variable(1))).toMatchObject({
      hasVariants: true, available: null, salePrice: null, regularPrice: null, priceRange: { min: '10', max: '1020.5' }, warnings: [],
    });
  });

  it('un rango sin nada con lo que comprobar la moneda no se da por bueno', async () => {
    expect(await only(sample.variable(1), [])).toMatchObject({ priceRange: null, salePrice: null, warnings: ['CURRENCY_UNVERIFIED'] });
  });

  it.each([
    ['$0.00 - $5.00', 'PRICE_ZERO'],
    ['$9.00 - $5.00', 'PRICE_INVALID'],
    ['€1.00 - €5.00', 'CURRENCY_MISMATCH'],
  ])('rango %s: %s', async (range, warning) => {
    expect(await only(sample.variable(1, range))).toMatchObject({ priceRange: null, salePrice: null, warnings: [warning] });
  });

  it.each([
    [{ price: null }, 'PRICE_MISSING'],
    [{ price: 0, price_range: { price: '$0.00' } }, 'PRICE_ZERO'],
    [{ price: -1 }, 'PRICE_INVALID'],
    [{ price_range: { price: '$48,200.00' } }, 'CURRENCY_MISMATCH'],
    [{ price_range: { price: '120.50 CUP' } }, 'CURRENCY_MISMATCH'],
    [{ price_range: null }, 'CURRENCY_UNVERIFIED'],
  ])('precio %j: null y %s', async (extra, warning) => {
    const read = await only(sample.product(1, extra));
    expect(read.salePrice).toBeNull();
    expect(read.warnings).toContain(warning);
  });

  it('si toda la tienda responde en otra moneda, no sale ningún precio', async () => {
    const cup = (id: number) =>
      sample.product(id, { price_range: { price: '$48,200.00' }, regular_price_formatted: '$60,000.00' });
    const reading = await read({ pages: [[cup(1), cup(2), sample.variable(3)]] });
    for (const i of reading.items) expect([i.salePrice, i.regularPrice, i.priceRange]).toEqual([null, null, null]);
  });

  it('combo sin precio de oferta: se paga el normal', async () => {
    const raw = sample.combo(1, { sale_price: null, sale_price_formatted: '$0.00' });
    expect(await only(raw)).toMatchObject({ salePrice: '300', regularPrice: '300', warnings: [] });
  });

  it('el precio normal desconocido se marca', async () => {
    expect(await only(sample.product(1, { regular_price_formatted: '$0.00' }))).toMatchObject({
      salePrice: '120.5', regularPrice: null, warnings: ['REGULAR_PRICE_UNKNOWN'],
    });
  });
});

describe('catálogo de la tienda: parte con cuenta', () => {
  it('añade sku, existencias, vendidos y precio normal exacto; el de venta sigue siendo el público', async () => {
    const reading = await read({
      pages: [[sample.product(1), sample.product(2)]],
      account: [[sample.accountProduct(1, { regular_price: 150.005 })], [sample.accountProduct(2, { disponibility_real_time: [-3, 5, 0], sold_product: 0 })]],
    });
    expect(reading).toMatchObject({ catalog: 'COMPLETE', inventory: 'COMPLETE', issues: [] });
    expect(item(reading, 'product:1')).toMatchObject({ sku: 'P-1', stock: '7', sold: '40', regularPrice: '150.005', salePrice: '120.5' });
    expect(item(reading, 'product:2')).toMatchObject({ stock: '-3', sold: '0', warnings: [] });
  });

  it('un 0 que puede ser un fallo de la tienda se marca; el de las variantes es null', async () => {
    const reading = await read({
      pages: [[sample.product(1), sample.variable(2), sample.product(3), sample.combo(1)]],
      account: [[
        sample.accountProduct(1, { disponibility_real_time: [0, 0, 0] }),
        sample.accountProduct(2, { disponibility_real_time: [0, 0, 0], sold_product: 0 }),
      ]],
    });
    expect(item(reading, 'product:1')).toMatchObject({ stock: '0', warnings: ['STOCK_ZERO_UNCERTAIN'] });
    expect(item(reading, 'product:2')).toMatchObject({ stock: null, sold: null, warnings: ['VARIANT_STOCK_UNKNOWN'] });
    expect(item(reading, 'product:3')).toMatchObject({ stock: null, sold: null });
    // El combo no hereda las existencias del producto con su mismo id.
    expect(item(reading, 'combo:1')).toMatchObject({ stock: null, sold: null });
  });

  it('los ocultos que ya dice la cuenta no gastan una petición', async () => {
    const { store, gateway } = await shop({
      slugs: ['producto-1', 'producto-5'],
      account: [[sample.accountProduct(1), sample.accountProduct(5, { visible: false })]],
    });
    expect((await gateway.readCatalog()).hiddenSlugs).toEqual(['producto-5']);
    expect(store.paths()).not.toContain('GET /api/public/products/producto-5');
  });

  it.each([
    ['/api/login', 422, 'LOGIN_FAILED'],
    ['/api/products', 403, 'FORBIDDEN'],
    ['/api/products', 500, 'SERVER_ERROR'],
  ])('si falla %s (%i), lo público sigue completo', async (path, status, code) => {
    const reading = await read({
      slugs: ['producto-1', 'producto-2'],
      withAccount: true,
      routes: {
        [path]: (_, res) => reply(res, status, {}),
        '/api/public/products/producto-2': (_, res) => reply(res, 200, sample.detail(2)),
      },
    });
    expect(reading).toMatchObject({ catalog: 'COMPLETE', inventory: 'PARTIAL' });
    expect(codes(reading)).toEqual([`inventory:${code}`]);
    expect(reading.items.map((i) => [i.stock, i.sold])).toEqual([[null, null], [null, null]]);
  });
});

describe('catálogo de la tienda: lectura parcial', () => {
  const three = [[sample.product(1)], [sample.product(2)], [sample.product(3)]];
  const failingOn = (page: string, fail: Handler): Handler => (req, res) =>
    req.query.page === page ? fail(req, res) : paged(three, sample.publicPage)(req, res);

  it.each<[string, Handler, string]>([
    ['un 429', (_, res) => reply(res, 429, {}), 'RATE_LIMITED'],
    ['un 503', (_, res) => reply(res, 503, {}), 'SERVER_ERROR'],
    ['un corte', (_, res) => res.destroy(), 'NETWORK'],
  ])('%s a mitad: conserva lo leído, para y dice por qué', async (_name, fail, code) => {
    const { store, gateway } = await shop({ pages: three, routes: { '/api/public/products': failingOn('2', fail) } });
    const reading = await gateway.readCatalog();
    expect(reading.catalog).toBe('PARTIAL');
    expect(codes(reading)).toEqual([`list:${code}`]);
    expect(reading.issues[0].message).toMatch(/página 2/);
    expect(reading.items.map((i) => i.externalId)).toEqual(['product:1']);
    expect(store.requests).toHaveLength(2);
  });

  it('una página rota: sigue con las demás y recupera por ficha, pero queda parcial', async () => {
    const reading = await read({
      pages: three,
      routes: {
        '/api/public/products': failingOn('2', (_, res) => reply(res, 200, '<html>')),
        '/api/public/products/producto-2': (_, res) => reply(res, 200, sample.detail(2)),
      },
    });
    expect(reading.catalog).toBe('PARTIAL');
    expect(codes(reading)).toEqual(['list:INVALID_RESPONSE']);
    expect(reading.items.map((i) => i.externalId).sort()).toEqual(['product:1', 'product:2', 'product:3']);
  });

  it('un producto roto no tumba la página', async () => {
    const reading = await read({ pages: [[sample.product(1), { id: 'x' }]], slugs: ['producto-1'] });
    expect(reading.catalog).toBe('PARTIAL');
    expect(codes(reading)).toEqual(['list:INVALID_ITEM']);
    expect(reading.items).toHaveLength(1);
  });

  it('si el catálogo cambia mientras se lee, no se da por completo', async () => {
    const moved = await read({ pages: [[sample.product(1)], [sample.product(1)]] });
    expect(codes(moved)).toEqual(['list:COUNT_MISMATCH']);
    const grown = await read({
      routes: {
        '/api/public/products': ({ query }, res) => {
          const page = Number(query.page);
          reply(res, 200, sample.publicPage([sample.product(page)], { page, lastPage: 2, total: page === 1 ? 3 : 2 }));
        },
      },
    });
    expect(codes(grown)).toEqual(['list:COUNT_MISMATCH']);
    const account = await read({ account: [[sample.accountProduct(1)], [sample.accountProduct(1)]] });
    expect(account).toMatchObject({ catalog: 'COMPLETE', inventory: 'PARTIAL' });
    expect(codes(account)).toEqual(['inventory:COUNT_MISMATCH']);
  });

  it('sin la lista de slugs o con slugs imposibles, es parcial', async () => {
    const down = await read({ routes: { '/api/public/products_slugs': (_, res) => reply(res, 500, {}) } });
    expect(codes(down)).toEqual(['slugs:SERVER_ERROR']);
    expect(down).toMatchObject({ catalog: 'PARTIAL', items: [{ externalId: 'product:1' }] });
    expect(codes(await read({ slugs: ['producto-1', '../logout'] }))).toEqual(['slugs:INVALID_ITEM']);
  });

  it('una ficha rota se salta; tres seguidas paran', async () => {
    const boom: Handler = (_, res) => reply(res, 500, {});
    const path = (n: number) => `/api/public/products/producto-${n}`;
    const good: Handler = (_, res) => reply(res, 200, sample.detail(3));
    const one = await read({ slugs: ['producto-1', 'producto-2', 'producto-3'], routes: { [path(2)]: boom, [path(3)]: good } });
    expect(codes(one)).toEqual(['detail:SERVER_ERROR']);
    expect(one.issues[0].message).toContain('producto-2');
    expect(one.items).toHaveLength(2);

    const { store, gateway } = await shop({
      slugs: [2, 3, 4, 5, 6].map((n) => `producto-${n}`),
      routes: Object.fromEntries([2, 3, 4, 5, 6].map((n) => [path(n), boom])),
    });
    const all = await gateway.readCatalog();
    expect(store.paths().filter((p) => p.includes('/producto-'))).toHaveLength(3);
    expect(all.issues.at(-1)!.message).toMatch(/2 fichas sin leer/);
  });

  it('un 429 en la parte con cuenta para también las fichas pendientes', async () => {
    const reading = await read({
      slugs: ['producto-1', 'producto-2'],
      withAccount: true,
      routes: { '/api/products': (_, res) => reply(res, 429, {}) },
    });
    expect(reading).toMatchObject({ catalog: 'PARTIAL', inventory: 'PARTIAL' });
    expect(codes(reading)).toEqual(['inventory:RATE_LIMITED', 'detail:RATE_LIMITED']);
  });

  it('topes de páginas, fichas y tiempo', async () => {
    const pages = await shop({ pages: three, options: { maxPages: 2 } });
    expect(codes(await pages.gateway.readCatalog())).toEqual(['list:PAGE_LIMIT']);
    const details = await shop({ slugs: ['producto-1', 'a', 'b', 'c'], options: { maxDetails: 2 } });
    const limited = await details.gateway.readCatalog();
    expect(codes(limited)).toEqual(['detail:PAGE_LIMIT']);
    expect(limited.hiddenSlugs).toEqual(['a', 'b']);
    let clock = 0;
    const slow = await shop({ pages: three, options: { maxDurationMs: 1000, now: () => (clock += 400) } });
    expect(codes(await slow.gateway.readCatalog())).toEqual(['list:TIME_LIMIT']);
  });

  it('cancelar devuelve lo leído como parcial', async () => {
    const stop = new AbortController();
    const { gateway } = await shop({
      pages: three,
      withAccount: true,
      routes: { '/api/public/products': failingOn('2', () => stop.abort()) },
    });
    const reading = await gateway.readCatalog({ signal: stop.signal });
    expect(reading).toMatchObject({ catalog: 'PARTIAL', inventory: 'PARTIAL', items: [{ externalId: 'product:1' }] });
    expect(codes(reading)).toEqual(['list:CANCELLED']);
  });
});

describe('ficha, marcas y categorías', () => {
  it('ficha con sku; null si la tienda no la muestra; el resto de fallos se lanza', async () => {
    const { gateway } = await shop({
      routes: {
        '/api/public/products/producto-1': (_, res) => reply(res, 200, sample.detail(1)),
        '/api/public/products/caido': (_, res) => reply(res, 500, {}),
        '/api/public/brands': (_, res) => reply(res, 200, sample.brands()),
        '/api/departments': (_, res) => reply(res, 200, sample.departments()),
      },
    });
    expect(await gateway.readProduct('producto-1')).toEqual({
      externalId: 'product:1', kind: 'product', slug: 'producto-1', sku: 'P-1', name: 'Producto 1', brand: 'Marca Uno', categories: ['Paneles'],
    });
    expect(await gateway.readProduct('oculto')).toBeNull();
    await expect(gateway.readProduct('caido')).rejects.toMatchObject({ code: 'SERVER_ERROR' });
    expect(await gateway.readBrands()).toHaveLength(1);
    expect(await gateway.readCategories()).toHaveLength(2);
  });
});
