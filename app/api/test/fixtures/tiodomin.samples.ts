/**
 * Respuestas de TioDomin copiadas de la forma de su código (commit ce6e045),
 * con datos inventados. Los ids 700x hacen de clientes: nunca deben salir.
 */
export type Json = Record<string, unknown>;

export const money = (value: number) =>
  `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const categories = [{ id: 6, name: 'Paneles' }];

export function product(id: number, extra: Json = {}): Json {
  return {
    id,
    name: `Producto ${id}`,
    slug: `producto-${id}`,
    categories,
    images: ['/storage/a.png'],
    is_warranty: false,
    rating_approved: 4.5,
    reviews_approved: 2,
    price: 120.5,
    regular_price_formatted: '$150.00',
    price_range: { price: '$120.50', previous_on_sale: '$150.00' },
    soon: false,
    discount: null,
    has_attribute_terms: false,
    stock: { in_stock: true, min_stock: null },
    brand: 'Marca Uno',
    favorites_users_ids: [7001, 7002],
    ...extra,
  };
}

/**
 * Producto con variantes: `stock` null y un rango en texto. Si todas valen lo
 * mismo, en lugar del rango la tienda enseña el precio del padre.
 */
export function variable(id: number, range = '$10.00 - $1,020.50'): Json {
  return product(id, {
    price: 99,
    stock: null,
    has_attribute_terms: true,
    price_range: { price: range, previous_on_sale: null },
  });
}

export function combo(id: number, extra: Json = {}): Json {
  return {
    id,
    visible: true,
    name: `Combo ${id}`,
    description: 'x',
    sku: `C-${id}`,
    slug: `combo-${id}`,
    products: [
      {
        id: 3,
        name: 'Producto 3',
        regular_price: 10,
        sale_price: 9,
        final_price: 8,
        favorites_users_ids: [7003],
        stock: { in_stock: true, min_stock: null },
        has_attribute_terms: false,
        categories,
      },
    ],
    regular_price: 300,
    sale_price: 250.25,
    regular_price_formatted: '$300.00',
    sale_price_formatted: '$250.25',
    images: [],
    favorites_users_ids: [7001],
    interest: false,
    ...extra,
  };
}

export function detail(id: number, mask: Json = {}) {
  return {
    data: {
      product: {
        id,
        name: `Producto ${id}`,
        sku: `P-${id}`,
        categories,
        brand: 'Marca Uno',
        short_description: 'x',
        description: 'x',
        favorites_users_ids: [7001],
      } as Json,
      show_mask: {
        name: `Producto ${id}`,
        price: '$120.50',
        images: [],
        disponibility: { in_stock: true, min_stock: null },
        old_price: '$150.00',
        ...mask,
      },
    },
  };
}

/** Ficha de un producto con variantes de precios distintos. */
export const variableDetail = (id: number, range = '$10.00 - $1,020.50') =>
  detail(id, { price: range, old_price: null, disponibility: null });

/**
 * Ficha de un producto con una variante sin atributos: la tienda enseña el
 * precio y la disponibilidad de esa variante, como si fuera un producto simple.
 */
export const variantDetail = (id: number, mask: Json = {}) =>
  detail(id, { price: '$55.00', old_price: null, ...mask });

/** Ficha de un combo: el modelo entero de la tienda, sin marca ni categorías. */
export function comboDetail(id: number) {
  const { product: _, show_mask } = detail(id).data;
  return {
    data: {
      product: {
        id,
        sku: `C-${id}`,
        name: `Combo ${id}`,
        regular_price: 300,
        sale_price: 250.25,
        visible: true,
        description: 'x',
        slug: `combo-${id}`,
        interest: false,
        priority: null,
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
        deleted_at: null,
        images: [],
        crud_permissions: {},
        sale_price_formatted: '$250.25',
        regular_price_formatted: '$300.00',
        rating_approved: 0,
        reviews_approved: 0,
        attribute_terms: [],
        inventory: null,
        products: [
          { id: 3, name: 'Producto 3', sku: 'P-3', pivot: { combo_id: id, product_id: 3, final_price: 8 } },
        ],
      } as Json,
      show_mask: {
        ...show_mask,
        name: `Combo ${id}`,
        price: '$250.25',
        old_price: '$300.00',
      },
    },
  };
}

export function accountProduct(id: number, extra: Json = {}): Json {
  return {
    id,
    name: `Producto ${id}`,
    slug: `producto-${id}`,
    sku: `P-${id}`,
    priority: null,
    regular_price: 150,
    regular_price_formatted: '$150.00',
    sale_price: 130,
    sale_price_formatted: '$130.00',
    visible: true,
    disponibility_real_time: [7, 1, 2],
    disponibility_real_in_store: [7, 1, 2],
    sold_product: 40,
    ...extra,
  };
}

interface PageInfo {
  page?: number;
  lastPage?: number;
  total?: number;
}

function paginator(items: unknown[], info: PageInfo) {
  const { page = 1, lastPage = 1, total = items.length } = info;
  return {
    current_page: page,
    data: items,
    last_page: lastPage,
    per_page: 100,
    total,
    next_page_url: null,
  };
}

export const publicPage = (items: unknown[], info: PageInfo = {}) => ({
  message: 'Products retrieved successfully.',
  data: paginator(items, info),
});

export const accountPage = (items: unknown[], info: PageInfo = {}) => ({
  data: paginator(items, info),
});

export const login = (token: string) => ({
  message: 'Login successful',
  user: {
    id: 7001,
    name: 'Nombre',
    lastname: 'Falso',
    email: 'persona@example.test',
    phone: '000',
    address: 'Calle inventada',
    role: 'lector',
  },
  token,
});

export const brands = () => ({
  message: 'ok',
  data: [{ id: 1, name: 'Marca Uno', image: null, image_url: null }],
});

export const departments = () => ({
  data: [
    { id: -1, label: 'All', selected: true, parent: null, children: [] },
    {
      id: 5,
      label: 'Energía',
      selected: false,
      parent: null,
      priority: 1,
      children: [
        { id: 6, label: 'Paneles', selected: false, parent: 5, children: [] },
      ],
    },
  ],
});
