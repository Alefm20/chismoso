import { z } from 'zod';
import { conflict } from '../../../../core/errors/app-error.js';
import type { TenantTx } from '../../../../core/prisma/prisma.service.js';
import { parseAttributeSchema } from '../../../catalog/attribute-schema.js';
import { CreateMasterProductSchema, CreateProductSchema } from '../../../catalog/catalog.schemas.js';
import { CatalogService } from '../../../catalog/catalog.service.js';
import { ProductsService } from '../../../catalog/products.service.js';
import type { ProposalApi } from '../proposal-api.js';
import { decimalText, plainDecimal, summaryOf } from '../proposal-text.js';
import { needApi, type ProposalAction, type ProposalActions } from './proposal-action.js';

// Lo que se confirma es el resumen. Por eso cada acción hace la escritura y saca el
// resumen de lo que quedó: al proponer se ensaya y se deshace; al confirmar, si el
// resumen ya no es el que se enseñó, tampoco se guarda.

type Product = Awaited<ReturnType<ProductsService['get']>>;
type Model = Awaited<ReturnType<CatalogService['getMasterProduct']>>;

const { sku, name } = CreateProductSchema.shape;
/** Un carácter invisible puede hacer que la tarjeta no enseñe lo que se guarda. */
const visible = (v: unknown) => !/\p{Cf}/u.test(JSON.stringify(v));
const VISIBLE = 'quita los caracteres invisibles del texto';

const createProductSchema = z
  .object({ sku, name, stockOnHand: decimalText.default('0'), modelId: z.uuid().optional(), newModel: CreateMasterProductSchema.optional() })
  .strict()
  .refine((v) => !(v.modelId && v.newModel), 'elige una de las dos: modelId (ya existe) o newModel (se crea)')
  .refine(visible, VISIBLE);
type CreateProductParams = z.infer<typeof createProductSchema>;

const updateProductSchema = z
  .object({ productId: z.uuid(), sku: sku.optional(), name: name.optional(), stockOnHand: decimalText.optional(), modelId: z.uuid().nullable().optional() })
  .strict()
  .refine(({ productId: _, ...changes }) => Object.values(changes).some((v) => v !== undefined), 'indica al menos un cambio')
  .refine(visible, VISIBLE);
type UpdateProductParams = z.infer<typeof updateProductSchema>;

const quote = (s: string) => `«${s.replace(/[«»]/g, '"')}»`;
const modelName = (m: { brand: string; model: string } | null) => (m ? quote(`${m.brand} ${m.model}`) : 'sin elegir');

/** Los datos de una marca y modelo nueva, con los títulos que usa la pantalla. */
async function newModelText(api: ProposalApi, m: Model): Promise<string> {
  const { properties } = parseAttributeSchema((await api.service(CatalogService).getMarket(api.request(), m.market.key)).attributeSchema);
  const show = (v: unknown): string => (Array.isArray(v) ? v.map(show).join(', ') : typeof v === 'string' ? quote(v) : typeof v === 'boolean' ? (v ? 'sí' : 'no') : String(v));
  return summaryOf(
    `Crear también la marca y modelo ${modelName(m)}, común a todas las empresas`,
    `Tipo de producto: ${m.market.name}`,
    `Categoría: ${m.category.name}`,
    ...Object.entries(m.attributes).map(([key, value]) => `${properties[key]?.title ?? key}: ${show(value)}`),
    m.aliases.length > 0 && `Otros nombres: ${m.aliases.map(quote).join(', ')}`,
    m.comparableQty !== null && `Medida para comparar: ${plainDecimal(m.comparableQty)} ${m.comparableUnit.split('/').pop()}`,
  );
}

type Done = { summary: string; productId: string };

const createProductNow = (api: ProposalApi, params: CreateProductParams): Promise<Done> =>
  api.write('catalogo.sku.crear', 'tenant_product', async () => {
    const [ctx, catalog] = [api.request(), api.service(CatalogService)];
    const { modelId, newModel, ...product } = params;
    const created = newModel && (await api.write('catalogo.maestro.crear', 'master_product', () => catalog.createMasterProduct(ctx, newModel)));
    const p = await api.service(ProductsService).create(ctx, { ...product, masterProductId: created?.id ?? modelId ?? null });
    const model = modelId ? await catalog.getMasterProduct(ctx, modelId) : null;
    return {
      productId: p.id,
      summary: summaryOf(
        `Crear el producto ${quote(p.name)}`,
        `SKU: ${p.sku}`,
        `Existencias: ${plainDecimal(p.stockOnHand)}`,
        created ? await newModelText(api, created) : `Marca y modelo: ${modelName(model)}${model ? ` (${model.market.name}, ${model.category.name})` : ''}`,
      ),
    };
  });

const updateProductNow = (api: ProposalApi, { productId, modelId, ...rest }: UpdateProductParams): Promise<Done> =>
  api.write('catalogo.sku.editar', 'tenant_product', async (tx: TenantTx) => {
    const [ctx, products] = [api.request(), api.service(ProductsService)];
    // En espera hasta guardar: lo que se compara es lo que se cambia. RLS deja solo los de la empresa.
    await tx.$queryRaw`SELECT id FROM tenant_product WHERE id = ${productId}::uuid FOR UPDATE`;
    const before = await products.get(ctx, productId);
    const after = await products.update(ctx, productId, { ...rest, ...(modelId === undefined ? {} : { masterProductId: modelId }) });
    const change = (label: string, show: (p: Product) => string) => show(before) !== show(after) && `${label}: ${show(before)} → ${show(after)}`;
    const changes = [
      change('Nombre', (p) => quote(p.name)),
      change('SKU nuevo', (p) => p.sku),
      change('Existencias', (p) => plainDecimal(p.stockOnHand)),
      change('Marca y modelo', (p) => modelName(p.master)),
    ].filter((c) => c !== false);
    if (changes.length === 0) throw conflict('PRODUCT_SAME', 'El producto ya está así: no hay nada que cambiar');
    return { productId, summary: summaryOf(`Cambiar el producto ${quote(before.name)}`, `SKU: ${before.sku}`, ...changes) };
  });

/** Ensaya `run` al proponer y, al confirmar, solo lo guarda si hace lo que se enseñó. */
function sameAsShown<P>(schema: z.ZodType<P>, run: (api: ProposalApi, params: P) => Promise<Done>): ProposalAction<P> {
  return {
    permission: 'catalogo.editar',
    schema,
    async prepare(params, ctx) {
      const api = needApi(ctx);
      const { summary } = await api.rehearse(() => run(api, params));
      return { summary, risk: 'write', prepared: { summary } };
    },
    async execute(params, ctx, prepared) {
      const api = needApi(ctx);
      // Todo en una transacción: si el resumen no coincide, se deshace.
      return api.together(async () => {
        const { summary, productId } = await run(api, params);
        if (summary !== prepared.summary) throw conflict('PROPOSAL_STALE', 'Los datos cambiaron desde que se propuso: no se guardó nada. Pídela otra vez');
        return { productId };
      });
    },
  };
}

// Acciones de productos que confirma la persona. Cambiar o archivar lo común (marcas y
// modelos, categorías) no se propone: se hace en la pantalla con catalogo.maestro.
export const CATALOG_ACTIONS = {
  // Crea un producto y, si hace falta, su marca y modelo (propose_product).
  create_product: sameAsShown(createProductSchema, createProductNow),
  // Cambia SKU, nombre, existencias o marca y modelo de un producto (propose_product_update).
  update_product: sameAsShown(updateProductSchema, updateProductNow),
} satisfies ProposalActions;
