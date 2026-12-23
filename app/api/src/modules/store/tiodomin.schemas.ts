import { z } from 'zod';
import type { StoreBrand, StoreCategory } from './store.gateway.js';

// Lista cerrada de campos (RULE-026). z.object descarta lo que no se nombra, y
// cada esquema copia campo a campo: los `favorites_users_ids` de los listados y
// los datos de usuario del login no pasan de aquí.

const id = z
  .union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/)])
  .transform(String);
const name = z.string().trim().min(1);
const text = z
  .string()
  .nullish()
  .transform((value) => value?.trim() || null);
// Se guarda como viene: quien lo interpreta es tiodomin.money.
const amount = z.union([z.number(), z.string()]).nullish();
const stock = z.object({ in_stock: z.boolean() }).nullish();
const categories = z
  .array(z.object({ name }))
  .nullish()
  .transform((list) => (list ?? []).map((category) => category.name));

const product = z
  .object({
    id,
    name,
    slug: text,
    brand: text,
    categories,
    price: amount,
    regular_price_formatted: text,
    price_range: z.object({ price: text }).nullish(),
    stock,
    // Solo lo traen los combos: uno que no valida nunca pasa por producto.
    products: z.never().optional(),
  })
  .transform((raw) => ({
    kind: 'product' as const,
    id: raw.id,
    name: raw.name,
    slug: raw.slug,
    brand: raw.brand,
    categories: raw.categories,
    price: raw.price,
    regularPriceText: raw.regular_price_formatted,
    priceText: raw.price_range?.price ?? null,
    stock: raw.stock,
  }));

const combo = z
  .object({
    id,
    name,
    slug: text,
    sku: text,
    regular_price: amount,
    sale_price: amount,
    regular_price_formatted: text,
    sale_price_formatted: text,
    products: z.array(z.object({ categories })),
  })
  .transform((raw) => ({
    kind: 'combo' as const,
    id: raw.id,
    name: raw.name,
    slug: raw.slug,
    sku: raw.sku,
    categories: [...new Set(raw.products.flatMap((p) => p.categories))],
    regularPrice: raw.regular_price,
    salePrice: raw.sale_price,
    regularPriceText: raw.regular_price_formatted,
    salePriceText: raw.sale_price_formatted,
  }));

/** Los combos van mezclados con los productos; se conocen por `products`. */
export const listItemSchema = z.union([combo, product]);
export type ListItem = z.output<typeof listItemSchema>;
export type ComboCard = Extract<ListItem, { kind: 'combo' }>;

const paginator = z
  .object({
    current_page: z.number().int().positive(),
    last_page: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    // Sin validar: cada elemento se lee aparte y uno roto no tumba la página.
    data: z.array(z.unknown()),
  })
  .transform((raw) => ({
    page: raw.current_page,
    lastPage: raw.last_page,
    total: raw.total,
    items: raw.data,
  }));
const page = z.object({ data: paginator }).transform((raw) => raw.data);
export const listPageSchema = page;
export const accountPageSchema = page;

export const detailSchema = z
  .object({
    data: z.object({
      product: z.object({
        id,
        name,
        sku: text,
        // En un combo no es un texto: se ignora.
        brand: text.catch(null),
        categories: categories.catch([]),
        products: z.array(z.unknown()).optional(),
      }),
      show_mask: z.object({
        price: text,
        old_price: text,
        disponibility: stock,
      }),
    }),
  })
  .transform(({ data: { product: raw, show_mask: mask } }) => ({
    kind: raw.products ? ('combo' as const) : ('product' as const),
    id: raw.id,
    name: raw.name,
    sku: raw.sku,
    brand: raw.brand,
    categories: raw.categories,
    priceText: mask.price,
    oldPriceText: mask.old_price,
    stock: mask.disponibility,
  }));
export type Detail = z.output<typeof detailSchema>;

/** El 404 con el que la tienda dice que no muestra una ficha. */
export const hiddenDetailSchema = z.object({
  message: z.string().min(1),
  data: z.array(z.unknown()).length(0),
});

const SLUG = /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,254}$/u;
/** Sin barras ni puntos sueltos: un slug nunca puede llevar a otra ruta. */
export const isSafeSlug = (slug: string) =>
  SLUG.test(slug) && !slug.includes('..');

const PRODUCT_LOC = '/products/';
const CATEGORY_LOC = '/store?category=';
/** La lista mezcla productos y enlaces de categoría; otra cosa no se espera. */
export const slugsSchema = z
  .array(z.object({ loc: z.string() }))
  .transform((list) => {
    const locs = list
      .map(({ loc }) => loc)
      .filter((loc) => !loc.startsWith(CATEGORY_LOC));
    const slugs = locs
      .filter((loc) => loc.startsWith(PRODUCT_LOC))
      .map((loc) => loc.slice(PRODUCT_LOC.length))
      .filter(isSafeSlug);
    return { slugs: [...new Set(slugs)], invalid: locs.length - slugs.length };
  });

export const brandsSchema = z
  .object({ data: z.array(z.object({ id, name })) })
  .transform(({ data }): StoreBrand[] =>
    data.map((brand) => ({ externalId: brand.id, name: brand.name })),
  );

interface Department {
  id: number;
  label: string;
  children: Department[];
}
const department: z.ZodType<Department> = z.lazy(() =>
  z.object({
    id: z.number().int(),
    label: name,
    children: z.array(department),
  }),
);
const flatten = (nodes: Department[], parent: string | null): StoreCategory[] =>
  nodes
    .filter((node) => node.id > 0) // -1 es «Todas»
    .flatMap((node) => [
      {
        externalId: String(node.id),
        name: node.label,
        parentExternalId: parent,
      },
      ...flatten(node.children, String(node.id)),
    ]);
export const departmentsSchema = z
  .object({ data: z.array(department) })
  .transform(({ data }) => flatten(data, null));

export const loginSchema = z.object({ token: z.string().min(1) });

export const accountProductSchema = z
  .object({
    id,
    slug: text,
    sku: text,
    regular_price: amount,
    visible: z.boolean(),
    // [disponible, en carritos, en pedidos]
    disponibility_real_time: z.array(amount).nullish(),
    sold_product: amount,
  })
  .transform((raw) => ({
    id: raw.id,
    slug: raw.slug,
    sku: raw.sku,
    regularPrice: raw.regular_price,
    visible: raw.visible,
    disponibility: raw.disponibility_real_time,
    sold: raw.sold_product,
  }));
export type AccountProduct = z.output<typeof accountProductSchema>;
