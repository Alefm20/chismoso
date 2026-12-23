import { load } from 'cheerio';
import { z } from 'zod';
import { compareDecimals } from '../engine/normalize.js';
import { parseWebUrl, sameSite } from './site-url.js';

export const MIN_DELAY_MS = 1500;
export const FIELD_NAMES = [
  'title',
  'price',
  'currency',
  'sku',
  'brand',
  'availability',
  'condition',
  'seller',
] as const;
// Las conversiones de número o moneda cierran la cadena. `number` rechaza los
// importes ambiguos («1.234»); las otras dos fijan el formato del sitio.
const FINAL_TRANSFORMS = [
  'number',
  'number-dot-decimal',
  'number-comma-decimal',
  'currency',
];
export const TRANSFORMS = [
  'trim',
  'number',
  'number-dot-decimal',
  'number-comma-decimal',
  'currency',
] as const;

const webUrl = z
  .string()
  .max(2000)
  .refine(
    (v) => parseWebUrl(v) !== undefined,
    'debe ser una URL http o https sin credenciales',
  );
const path = z.string().trim().min(1).max(300);
const name = z.string().trim().min(1).max(120);
const decimal = z
  .string()
  .regex(
    /^\d{1,12}(\.\d{1,4})?$/,
    'importe como texto decimal, p. ej. "12.50"',
  );

// `path` es un selector CSS, una ruta con puntos («offers.price») o, con
// `constant`, el propio valor.
const sourceSchema = z.strictObject({
  from: z.enum(['json-ld', 'css', 'json', 'constant']),
  path,
  attr: z
    .string()
    .regex(/^[a-zA-Z][\w:-]{0,60}$/)
    .optional(),
  transform: z
    .array(z.enum(TRANSFORMS))
    .max(5)
    .refine(
      (list) => list.slice(0, -1).every((t) => !FINAL_TRANSFORMS.includes(t)),
      'la conversión va al final',
    )
    .default([]),
});

const paginationSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('none') }),
  // La primera página es la URL tal cual (`start`); después, start + step…
  z.strictObject({
    type: z.literal('param'),
    param: z.string().regex(/^[\w.[\]-]{1,60}$/),
    start: z.int().min(0).max(1000).default(1),
    step: z.int().min(1).max(500).default(1),
  }),
  z.strictObject({
    type: z.literal('next-link'),
    path,
    attr: z.string().max(60).optional(),
  }),
  z.strictObject({
    type: z.literal('sitemap'),
    url: webUrl,
    pathPrefix: z.string().startsWith('/').max(300).optional(),
  }),
]);

const shape = z.strictObject({
  version: z.int().min(1),
  method: z.enum(['json-ld', 'html', 'json-api', 'browser']),
  entryUrls: z.array(webUrl).min(1).max(20),
  // Si hay categorías se recorren ellas; si no, `entryUrls`. Con sitemap solo
  // sirven para asignar la categoría según la ruta del producto.
  categories: z
    .array(z.strictObject({ name, url: webUrl, categoryKey: name }))
    .max(100)
    .default([]),
  pagination: paginationSchema,
  // `path`: contenedor de cada producto. `detail`: abrir la ficha enlazada.
  item: z.strictObject({
    path: path.optional(),
    link: sourceSchema.optional(),
    detail: z.boolean().default(false),
  }),
  fields: z.strictObject({
    title: sourceSchema,
    price: sourceSchema,
    currency: sourceSchema.optional(),
    sku: sourceSchema.optional(),
    brand: sourceSchema.optional(),
    availability: sourceSchema.optional(),
    condition: sourceSchema.optional(),
    seller: sourceSchema.optional(),
  }),
  validation: z.strictObject({
    required: z.array(z.enum(FIELD_NAMES)).default(['title', 'price']),
    minItems: z.int().min(1).max(100_000),
    priceRange: z.strictObject({ min: decimal, max: decimal }).optional(),
  }),
  limits: z.strictObject({
    delayMs: z.int().min(MIN_DELAY_MS).max(60_000),
    maxPages: z.int().min(1).max(5000),
    maxMinutes: z.int().min(1).max(180),
  }),
});

type Shape = z.infer<typeof shape>;
type Source = z.infer<typeof sourceSchema>;

export const recipeSchema = shape.superRefine((recipe, ctx) => {
  const reject = (at: PropertyKey[], message: string) =>
    ctx.addIssue({ code: 'custom', path: at, message });
  const checkSite = (url: string, at: PropertyKey[]) => {
    const parsed = parseWebUrl(url);
    if (parsed && !sameSite(parsed, recipe.entryUrls[0]))
      reject(at, 'la URL está fuera del sitio de la receta');
  };
  recipe.entryUrls.forEach((url, i) => checkSite(url, ['entryUrls', i]));
  recipe.categories.forEach((c, i) =>
    checkSite(c.url, ['categories', i, 'url']),
  );
  if (recipe.pagination.type === 'sitemap')
    checkSite(recipe.pagination.url, ['pagination', 'url']);

  checkItem(recipe, reject);
  const allowed = fieldOrigins(recipe);
  for (const field of FIELD_NAMES) {
    const source = recipe.fields[field];
    if (!source) continue;
    checkSource(source, allowed, ['fields', field], reject);
    checkTransforms(field, source, ['fields', field], reject);
  }
  for (const field of ['title', 'price'] as const) {
    if (recipe.fields[field].from === 'constant')
      reject(['fields', field], 'debe leerse de la página');
  }
  if (recipe.fields.sku?.from === 'constant')
    reject(['fields', 'sku'], 'debe leerse de la página');
  for (const field of recipe.validation.required) {
    if (!recipe.fields[field])
      reject(
        ['validation', 'required'],
        `«${field}» es obligatorio pero no se extrae`,
      );
  }
  const range = recipe.validation.priceRange;
  if (range && compareDecimals(range.min, range.max) > 0)
    reject(['validation', 'priceRange'], 'min es mayor que max');
});

type Reject = (at: PropertyKey[], message: string) => void;

/** Conversiones que tienen sentido en cada campo; en el resto, solo recorte. */
function checkTransforms(
  name: 'link' | (typeof FIELD_NAMES)[number],
  source: Source,
  at: PropertyKey[],
  reject: Reject,
) {
  const fits = (t: string) =>
    t === 'trim' ||
    (name === 'price' && t.startsWith('number')) ||
    (name === 'currency' && t === 'currency');
  if (!source.transform.every(fits))
    reject([...at, 'transform'], 'esa conversión no sirve para este campo');
}

/** ¿Los campos se leen de la ficha de cada producto y no del listado? */
export function readsDetailPages(
  recipe: Pick<Shape, 'item' | 'pagination'>,
): boolean {
  return recipe.item.detail || recipe.pagination.type === 'sitemap';
}

function fieldOrigins(recipe: Shape): Source['from'][] {
  if (recipe.method === 'json-api') return ['json', 'constant'];
  if (readsDetailPages(recipe)) return ['css', 'json-ld', 'constant'];
  return [recipe.method === 'json-ld' ? 'json-ld' : 'css', 'constant'];
}

function checkItem(recipe: Shape, reject: Reject) {
  const { item, method, pagination } = recipe;
  if (method === 'json-api' && readsDetailPages(recipe)) {
    reject(['item'], 'json-api no abre fichas ni usa sitemap');
  }
  if (pagination.type === 'next-link') {
    checkPath(
      method === 'json-api' ? 'json' : 'css',
      pagination.path,
      ['pagination', 'path'],
      reject,
    );
  }
  if (pagination.type === 'sitemap') {
    if (item.link || item.path)
      reject(['item'], 'con sitemap no se usan enlace ni contenedor');
    return;
  }
  const inlineJsonLd = method === 'json-ld' && !item.detail;
  if (inlineJsonLd && item.path)
    reject(['item', 'path'], 'con json-ld el contenedor es cada producto');
  if (!inlineJsonLd && !item.detail && !item.path)
    reject(['item', 'path'], 'falta el contenedor de cada producto');
  if (item.path)
    checkPath(
      method === 'json-api' ? 'json' : 'css',
      item.path,
      ['item', 'path'],
      reject,
    );
  if (!item.link)
    return reject(['item', 'link'], 'falta el enlace de cada producto');
  const origins = fieldOrigins(recipe).filter(
    (o) => o !== 'constant' && !(o === 'json-ld' && item.path),
  );
  checkSource(item.link, origins, ['item', 'link'], reject);
  checkTransforms('link', item.link, ['item', 'link'], reject);
}

function checkSource(
  source: Source,
  allowed: Source['from'][],
  at: PropertyKey[],
  reject: Reject,
) {
  if (!allowed.includes(source.from))
    reject([...at, 'from'], `aquí solo se admite: ${allowed.join(', ')}`);
  if (source.attr && source.from !== 'css')
    reject([...at, 'attr'], 'attr solo se usa con css');
  checkPath(source.from, source.path, [...at, 'path'], reject);
}

function checkPath(
  from: Source['from'],
  value: string,
  at: PropertyKey[],
  reject: Reject,
) {
  if (from === 'css') {
    try {
      load('<p></p>')('p').find(value);
    } catch {
      reject(at, 'selector CSS no válido');
    }
  } else if (from !== 'constant' && !/^[^.\s]+(\.[^.\s]+)*$/.test(value)) {
    reject(at, 'ruta no válida: claves separadas por puntos');
  }
}
