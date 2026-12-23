import {
  accountPageSchema,
  accountProductSchema,
  brandsSchema,
  departmentsSchema,
  detailSchema,
  listItemSchema,
  listPageSchema,
  loginSchema,
  slugsSchema,
} from './tiodomin.schemas.js';
import * as sample from '../../../test/fixtures/tiodomin.samples.js';

const CLIENT_DATA = /favorites|user|email|phone|address|7001|7002|7003/i;

describe('esquemas de TioDomin: solo pasan los campos previstos', () => {
  it('producto: descarta los ids de clientes y todo lo no previsto', () => {
    const raw = sample.product(12, { favorites_users_ids: [7001, 7002] });
    const read = listItemSchema.parse(raw);
    expect(read).toEqual({
      kind: 'product',
      id: '12',
      name: 'Producto 12',
      slug: 'producto-12',
      brand: 'Marca Uno',
      categories: ['Paneles'],
      price: 120.5,
      regularPriceText: '$150.00',
      priceText: '$120.50',
      stock: { in_stock: true },
    });
    expect(JSON.stringify(read)).not.toMatch(CLIENT_DATA);
  });

  it('combo: descarta los ids de clientes, también en los productos de dentro', () => {
    const raw = sample.combo(12, { favorites_users_ids: [7001] });
    expect(JSON.stringify(raw)).toContain('7003');
    const read = listItemSchema.parse(raw);
    expect(read).toEqual({
      kind: 'combo',
      id: '12',
      name: 'Combo 12',
      slug: 'combo-12',
      sku: 'C-12',
      categories: ['Paneles'],
      regularPrice: 300,
      salePrice: 250.25,
      regularPriceText: '$300.00',
      salePriceText: '$250.25',
    });
    expect(JSON.stringify(read)).not.toMatch(CLIENT_DATA);
  });

  it('ficha: distingue producto y combo y no deja pasar nada más', () => {
    const read = detailSchema.parse(sample.detail(12));
    expect(read).toEqual({
      kind: 'product',
      id: '12',
      name: 'Producto 12',
      sku: 'P-12',
      brand: 'Marca Uno',
      categories: ['Paneles'],
      priceText: '$120.50',
      oldPriceText: '$150.00',
      stock: { in_stock: true },
    });
    const comboRead = detailSchema.parse(sample.comboDetail(12));
    expect(comboRead).toEqual({
      kind: 'combo',
      id: '12',
      name: 'Combo 12',
      sku: 'C-12',
      brand: null,
      categories: [],
      priceText: '$250.25',
      oldPriceText: '$300.00',
      stock: { in_stock: true },
    });
    expect(JSON.stringify(comboRead)).not.toMatch(CLIENT_DATA);
  });

  it('login: solo queda el token', () => {
    const raw = sample.login('token-falso');
    expect(JSON.stringify(raw)).toMatch(CLIENT_DATA);
    expect(loginSchema.parse(raw)).toEqual({ token: 'token-falso' });
    expect(loginSchema.safeParse({ message: 'ok' }).success).toBe(false);
  });

  it('lista con cuenta: existencias, vendidos y precio normal', () => {
    const raw = { ...sample.accountProduct(12), user_id: 7001 };
    expect(accountProductSchema.parse(raw)).toEqual({
      id: '12',
      slug: 'producto-12',
      sku: 'P-12',
      regularPrice: 150,
      visible: true,
      disponibility: [7, 1, 2],
      sold: 40,
    });
  });

  it('páginas: contador y elementos sueltos, para que uno roto no tumbe al resto', () => {
    const page = sample.publicPage([sample.product(1), { id: 'roto' }], {
      page: 1,
      lastPage: 3,
      total: 5,
    });
    expect(listPageSchema.parse(page)).toMatchObject({
      page: 1,
      lastPage: 3,
      total: 5,
    });
    expect(listPageSchema.parse(page).items).toHaveLength(2);
    expect(
      accountPageSchema.parse(sample.accountPage([sample.accountProduct(1)])),
    ).toMatchObject({ page: 1, lastPage: 1, total: 1 });
    expect(listPageSchema.safeParse({ data: null }).success).toBe(false);
  });

  it('slugs: solo los de producto; marca los que no se pueden pedir', () => {
    expect(
      slugsSchema.parse([
        { loc: '/products/panel-450w' },
        { loc: '/store?category=Paneles+solares' },
        { loc: '/products/..' },
        { loc: '/products/buy_product/x' },
        { loc: '/products/' },
        { loc: 'https://x.example/products/panel' },
        { loc: '/combos/x' },
      ]),
    ).toEqual({ slugs: ['panel-450w'], invalid: 5 });
  });

  it('marcas y categorías: árbol aplanado y sin el nodo «Todas»', () => {
    expect(brandsSchema.parse(sample.brands())).toEqual({
      items: [{ externalId: '1', name: 'Marca Uno' }],
      invalid: 0,
    });
    expect(departmentsSchema.parse(sample.departments())).toEqual({
      items: [
        { externalId: '5', name: 'Energía', parentExternalId: null },
        { externalId: '6', name: 'Paneles', parentExternalId: '5' },
      ],
      invalid: 0,
    });
  });

  it('una marca o categoría ilegible se cuenta y no tumba la lista', () => {
    const [brand] = sample.brands().data;
    expect(brandsSchema.parse({ data: [{ ...brand, id: 2, name: ' ' }, brand, null] })).toEqual({
      items: [{ externalId: '1', name: 'Marca Uno' }],
      invalid: 2,
    });
    const [all, energy] = sample.departments().data;
    // Sin nombre no sale, pero sus hijas sí, con el padre que dice la tienda.
    expect(departmentsSchema.parse({ data: [all, { ...energy, label: '' }, 'x'] })).toEqual({
      items: [{ externalId: '6', name: 'Paneles', parentExternalId: '5' }],
      invalid: 2,
    });
    expect(brandsSchema.safeParse({ data: null }).success).toBe(false);
    expect(departmentsSchema.safeParse({}).success).toBe(false);
  });

  it('un producto sin id o sin nombre no es válido', () => {
    expect(listItemSchema.safeParse(sample.product(1, { id: null })).success).toBe(false);
    expect(listItemSchema.safeParse(sample.product(1, { name: ' ' })).success).toBe(false);
  });
});
