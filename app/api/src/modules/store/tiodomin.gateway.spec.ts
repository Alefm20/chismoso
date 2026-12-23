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
  /** Los `loc` tal cual, en lugar de `slugs`. */
  locs?: string[];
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

async function shop({ pages = [[sample.product(1)]], slugs, locs: rawLocs, account, routes, options, withAccount }: Shop = {}) {
  const products = pages.flat().filter((p) => !(p as sample.Json).products) as sample.Json[];
  const productLocs = (slugs ?? products.map((p) => p.slug as string)).map((slug) => `/products/${slug}`);
  const locs = (rawLocs ?? [...productLocs, '/store?category=Paneles']).map((loc) => ({ loc }));
  const store = await fakeStore({
    '/api/public/products': paged(pages, sample.publicPage),
    '/api/public/products_slugs': (_, res) => reply(res, 200, locs),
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

describe('catálogo de la tienda: contraste con los slugs', () => {
  const hiding = [[sample.product(1), sample.combo(12)]];

  it.each<[string, Shop, string[]]>([
    ['la lista de slugs llega vacía', { pages: hiding, locs: [] }, ['slugs:COUNT_MISMATCH']],
    [
      'los slugs vienen con la dirección entera',
      { pages: hiding, locs: ['https://x.example/products/producto-1', 'https://x.example/products/producto-12'] },
      ['slugs:INVALID_ITEM', 'slugs:COUNT_MISMATCH'],
    ],
    [
      'un enlace es de un tipo desconocido',
      { pages: hiding, locs: ['/products/producto-1', '/combos/x'] },
      ['slugs:INVALID_ITEM'],
    ],
    ['un producto listado no está en los slugs', { pages: [[sample.product(1), sample.product(2)]], slugs: ['producto-1'] }, ['slugs:COUNT_MISMATCH']],
    ['la tienda entera llega vacía', { pages: [[]], locs: [] }, ['slugs:EMPTY_CATALOG']],
    ['solo hay combos y ningún producto', { pages: [[sample.combo(12)]], locs: [] }, ['slugs:EMPTY_CATALOG']],
    ['todos los productos están ocultos', { pages: [[]], slugs: ['oculto'] }, ['list:EMPTY_CATALOG']],
  ])('%s: parcial', async (_name, setup, expected) => {
    const reading = await read(setup);
    expect(codes(reading)).toEqual(expected);
    expect(reading.catalog).toBe('PARTIAL');
  });

  it('un combo no tiene por qué estar en los slugs', async () => {
    expect(await read({ pages: hiding, slugs: ['producto-1'] })).toMatchObject({ catalog: 'COMPLETE', issues: [] });
  });
});

describe('catálogo de la tienda: qué cuenta como oculto', () => {
  const ficha = '/api/public/products/producto-5';
  const slugs = ['producto-1', 'producto-5'];

  it.each<[string, unknown]>([
    ['en HTML', '<html>404</html>'],
    ['de ruta inexistente', { message: 'The route could not be found.' }],
    ['con datos', { message: 'x', data: [{ id: 1 }] }],
  ])('un 404 %s no es un oculto: parcial', async (_name, body) => {
    const reading = await read({ slugs, routes: { [ficha]: (_, res) => reply(res, 404, body) } });
    expect(reading).toMatchObject({ catalog: 'PARTIAL', hiddenSlugs: [] });
    expect(codes(reading)).toEqual(['detail:HTTP_ERROR']);
  });

  it('un 404 de la tienda en un producto que la cuenta da por visible: aviso y parcial', async () => {
    const reading = await read({ slugs, account: [[sample.accountProduct(1), sample.accountProduct(5)]] });
    expect(reading).toMatchObject({ catalog: 'PARTIAL', inventory: 'COMPLETE', hiddenSlugs: [] });
    expect(codes(reading)).toEqual(['detail:NOT_FOUND']);
    expect(reading.issues[0].message).toContain('producto-5');
  });

  it('readProduct tampoco toma cualquier 404 por un oculto', async () => {
    const { gateway } = await shop({ routes: { [ficha]: (_, res) => reply(res, 404, '<html>') } });
    await expect(gateway.readProduct('producto-5')).rejects.toMatchObject({ code: 'HTTP_ERROR', status: 404 });
  });
});

describe('catálogo de la tienda: combos ilegibles', () => {
  it.each<[string, sample.Json]>([
    ['sku numérico', { sku: 55 }],
    ['una categoría sin nombre', { products: [{ categories: [{ id: 6, name: ' ' }] }] }],
    ['products null', { products: null }],
  ])('%s: nunca pasa por el producto con su mismo id', async (_name, extra) => {
    const reading = await read({
      // Con los campos de un producto, para que nada más lo descarte.
      pages: [[sample.product(1), { ...sample.product(12), ...sample.combo(12, extra) }]],
      slugs: ['producto-1'],
      account: [[sample.accountProduct(1), sample.accountProduct(12)]],
    });
    expect(reading.items.map((i) => i.externalId)).toEqual(['product:1']);
    expect(reading.catalog).toBe('PARTIAL');
    expect(codes(reading)).toEqual(['list:INVALID_ITEM']);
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

  it('combo sin precio de venta: no se supone que valga el normal', async () => {
    const raw = sample.combo(1, { sale_price: 0, sale_price_formatted: '$0.00' });
    expect(await only(raw)).toMatchObject({ salePrice: null, regularPrice: '300', warnings: ['PRICE_ZERO'] });
  });

  it('si la lista deja de decir las existencias, no se afirma que no haya variantes', async () => {
    expect(await only(sample.product(1, { stock: undefined }))).toMatchObject({ hasVariants: null, available: null, warnings: ['VARIANT_PRICE_UNVERIFIED'] });
  });

  it('variantes al mismo precio: el que sale es el del padre, y se marca', async () => {
    const raw = sample.variable(1, '$99.00');
    expect(await only(raw)).toMatchObject({ hasVariants: true, salePrice: '99', priceRange: null, warnings: ['VARIANT_PRICE_UNVERIFIED'] });
  });

  it.each(['120.50 CAD', 'CAD120.50', 'RD$120.50', '£120.50'])('«%s» no es de la moneda base: null', async (price) => {
    const read = await only(sample.product(1, { price_range: { price } }), []);
    expect(read).toMatchObject({ salePrice: null, regularPrice: null, warnings: ['CURRENCY_MISMATCH'] });
  });

  it.each([
    ['CAD', '120.50 CAD'],
    ['GBP', '£120.50'],
    ['CUP', '120.50 cup'],
    ['EUR', '120.50 €'],
  ])('con %s de moneda base, «%s» vale', async (currency, price) => {
    const raw = sample.product(1, { price_range: { price } });
    expect((await read({ pages: [[raw]], options: { currency } })).items[0]).toMatchObject({ salePrice: '120.5', currency });
  });

  it('el precio normal desconocido se marca', async () => {
    expect(await only(sample.product(1, { regular_price_formatted: '$0.00' }))).toMatchObject({
      salePrice: '120.5', regularPrice: null, warnings: ['REGULAR_PRICE_UNKNOWN'],
    });
  });
});

describe('catálogo de la tienda: productos leídos solo por ficha', () => {
  const zero = { disponibility_real_time: [0, 0, 0], sold_product: 0 };
  const byDetail = async (detail: unknown, account?: sample.Json) =>
    item(
      await read({
        slugs: ['producto-1', 'producto-2'],
        account: account && [[sample.accountProduct(1), sample.accountProduct(2, account)]],
        routes: { '/api/public/products/producto-2': (_, res) => reply(res, 200, detail) },
      }),
      'product:2',
    );

  it('una variante sin atributos no pasa por producto simple', async () => {
    expect(await byDetail(sample.variantDetail(2), zero)).toMatchObject({
      hasVariants: null, stock: null, sold: null, salePrice: '55', regularPrice: null,
      warnings: ['REGULAR_PRICE_UNKNOWN', 'VARIANT_PRICE_UNVERIFIED', 'VARIANT_STOCK_UNKNOWN'],
    });
  });

  it('el precio normal es el de la ficha, no el de la cuenta', async () => {
    expect(await byDetail(sample.variantDetail(2, { old_price: '$70.00' }), zero)).toMatchObject({ salePrice: '55', regularPrice: '70' });
  });

  it('con existencias o ventas propias, se conservan', async () => {
    expect(await byDetail(sample.detail(2), {})).toMatchObject({ stock: '7', sold: '40', hasVariants: null });
    expect(await byDetail(sample.detail(2), { ...zero, sold_product: 3 })).toMatchObject({
      stock: '0', sold: '3', warnings: ['VARIANT_PRICE_UNVERIFIED', 'STOCK_ZERO_UNCERTAIN'],
    });
  });

  it('ficha con rango: variantes, sin precio ni disponibilidad inventados', async () => {
    expect(await byDetail(sample.variableDetail(2), zero)).toMatchObject({
      hasVariants: true, available: null, salePrice: null, regularPrice: null, priceRange: { min: '10', max: '1020.5' },
      stock: null, sold: null, warnings: ['VARIANT_STOCK_UNKNOWN'],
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

  it('existencias con decimales de coma flotante: redondeadas; lo ilegible, null y marcado', async () => {
    const reading = await read({
      pages: [[1, 2, 3, 4].map((id) => sample.product(id))],
      account: [[
        sample.accountProduct(1, { disponibility_real_time: [10.1 - 3.2, 3.2, 0], sold_product: 0.1 + 0.2 }),
        sample.accountProduct(2, { disponibility_real_time: ['x', 0, 0] }),
        sample.accountProduct(3, { sold_product: 1e21 }),
        sample.accountProduct(4, { disponibility_real_time: [0, null, 0] }),
      ]],
    });
    expect(item(reading, 'product:1')).toMatchObject({ stock: '6.9', sold: '0.3', warnings: [] });
    expect(item(reading, 'product:2')).toMatchObject({ stock: null, sold: '40', warnings: ['STOCK_INVALID'] });
    expect(item(reading, 'product:3')).toMatchObject({ stock: '7', sold: null, warnings: ['SOLD_INVALID'] });
    expect(item(reading, 'product:4')).toMatchObject({ stock: '0', warnings: ['STOCK_ZERO_UNCERTAIN'] });
    expect(reading).toMatchObject({ catalog: 'COMPLETE', inventory: 'PARTIAL' });
    expect(codes(reading)).toEqual(['inventory:INVALID_ITEM']);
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
      slugs: ['producto-1', 'producto-2'],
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
      slugs: [1, 2, 3, 4, 5, 6].map((n) => `producto-${n}`),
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

  it.each<[string, Handler, string]>([
    ['un 429', (_, res) => reply(res, 429, {}), 'RATE_LIMITED'],
    ['un corte', (_, res) => res.destroy(), 'NETWORK'],
  ])('%s en el login para toda la lectura', async (_name, fail, code) => {
    const { store, gateway } = await shop({
      slugs: ['producto-1', 'a', 'b', 'c'],
      withAccount: true,
      routes: { '/api/login': fail },
    });
    const reading = await gateway.readCatalog();
    expect(reading).toMatchObject({ catalog: 'PARTIAL', inventory: 'PARTIAL', hiddenSlugs: [] });
    expect(codes(reading)).toEqual([`inventory:${code}`, `detail:${code}`]);
    expect(store.paths().at(-1)).toBe('POST /api/login');
  });

  it('el tope de tiempo no depende del reloj del equipo', async () => {
    const { gateway } = await shop({ pages: three });
    const start = Date.now();
    let calls = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => start + calls++ * 3_600_000);
    try {
      expect(await gateway.readCatalog()).toMatchObject({ catalog: 'COMPLETE' });
    } finally {
      clock.mockRestore();
    }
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
    expect(await gateway.readBrands()).toMatchObject({ items: [{ name: 'Marca Uno' }], invalid: 0 });
    expect((await gateway.readCategories()).items).toHaveLength(2);
  });
});
