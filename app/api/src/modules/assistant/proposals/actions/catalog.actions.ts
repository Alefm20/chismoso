import { z } from 'zod';
import { conflict } from '../../../../core/errors/app-error.js';
import type { TenantTx } from '../../../../core/prisma/prisma.service.js';
import { parseAttributeSchema } from '../../../catalog/attribute-schema.js';
import { CreateMasterProductSchema, CreateProductSchema } from '../../../catalog/catalog.schemas.js';
import { CatalogService } from '../../../catalog/catalog.service.js';
import { ProductsService } from '../../../catalog/products.service.js';
import type { ProposalApi } from '../proposal-api.js';
import { decimalText, plainDecimal, summaryOf } from '../proposal-text.js';
import type { ProposalActions } from './proposal-action.js';
import { archiving, type Done, quote, sameAsShown, visible, VISIBLE } from './same-as-shown.js';

type Product = Awaited<ReturnType<ProductsService['get']>>;
type Model = Awaited<ReturnType<CatalogService['getMasterProduct']>>;

const { sku, name } = CreateProductSchema.shape;

const createProductSchema = z
  .object({ sku, name, stockOnHand: decimalText.default('0'), modelId: z.uuid().optional(), newModel: CreateMasterProductSchema.optional() })
  .strict()
  .refine((v) => !(v.modelId && v.newModel), 'elige una de las dos: modelId (ya existe) o newModel (se crea)')
  .refine(visible, VISIBLE);
type CreateProductParams = z.infer<typeof createProductSchema>;

const updateProductSchema = z
  .object({ productId: z.uuid(), sku: sku.optional(), name: name.optional(), stockOnHand: decimalText.optional(), modelId: z.uuid().nullable().optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 1, 'indica al menos un cambio')
  .refine(visible, VISIBLE);
type UpdateProductParams = z.infer<typeof updateProductSchema>;

const modelName = (m: { brand: string; model: string } | null) => (m ? quote(`${m.brand} ${m.model}`) : 'sin elegir');

/** Los datos de una marca y modelo nueva, con los títulos que usa la pantalla. */
async function newModelText(api: ProposalApi, m: Model): Promise<string> {
  const { properties } = parseAttributeSchema((await api.service(CatalogService).getMarket(api.request(), m.market.key)).attributeSchema);
  const show = (v: unknown): string => (Array.isArray(v) ? v.map(show).join(', ') : typeof v === 'string' ? quote(v) : typeof v === 'boolean' ? (v ? 'sí' : 'no') : String(v));
  const unit = m.comparableUnit.split('/').pop();
  return summaryOf(
    `Crear también la marca y modelo ${modelName(m)}, común a todas las empresas`,
    `Tipo de producto: ${m.market.name}`,
    `Categoría: ${m.category.name}`,
    ...Object.entries(m.attributes).map(([key, value]) => `${properties[key]?.title ?? key}: ${show(value)}`),
    m.aliases.length > 0 && `Otros nombres: ${m.aliases.map(quote).join(', ')}`,
    `Medida para comparar: ${m.comparableQty !== null ? `${plainDecimal(m.comparableQty)} ${unit}` : unit === 'kWh' ? 'falta la capacidad (kWh)' : `falta el dato (${unit})`}`,
  );
}

const createProductNow = (api: ProposalApi, params: CreateProductParams): Promise<Done> =>
  api.write('catalogo.sku.crear', 'tenant_product', async () => {
    const [ctx, catalog] = [api.request(), api.service(CatalogService)];
    const { modelId, newModel, ...product } = params;
    const created = newModel && (await api.write('catalogo.maestro.crear', 'master_product', () => catalog.createMasterProduct(ctx, newModel)));
    const p = await api.service(ProductsService).create(ctx, { ...product, masterProductId: created?.id ?? modelId ?? null });
    const model = modelId ? await catalog.getMasterProduct(ctx, modelId) : null;
    return {
      result: { productId: p.id },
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
    return { result: { productId }, summary: summaryOf(`Cambiar el producto ${quote(before.name)}`, `SKU: ${before.sku}`, ...changes) };
  });

const archiveProductSchema = z.object({ productId: z.uuid(), action: archiving }).strict();
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const archiveProductNow = async (api: ProposalApi, { productId, action }: z.infer<typeof archiveProductSchema>): Promise<Done> => {
  const archive = action === 'archivar';
  return api.write(archive ? 'catalogo.sku.archivar' : 'catalogo.sku.editar', 'tenant_product', async (tx) => {
    const [ctx, products] = [api.request(), api.service(ProductsService)];
    await tx.$queryRaw`SELECT id FROM tenant_product WHERE id = ${productId}::uuid FOR UPDATE`;
    const p = await products.get(ctx, productId);
    if (archive === (p.archivedAt !== null)) throw conflict('PRODUCT_SAME', archive ? 'El producto ya está archivado' : 'El producto no está archivado: no hay nada que recuperar');
    if (archive) await products.archive(ctx, productId);
    else await products.update(ctx, productId, { archived: false });
    const linked = await tx.storeProduct.count({ where: { tenantProductId: productId } });
    const offers = p.master ? await tx.offer.count({ where: { archivedAt: null, matches: { some: { status: 'CONFIRMADO', masterProductId: p.master.id } } } }) : 0;
    const about = [
      `SKU: ${p.sku}`,
      `Existencias: ${plainDecimal(p.stockOnHand)}`,
      `Marca y modelo: ${modelName(p.master)}`,
      p.master && `Tiene ${count(offers, 'oferta unida', 'ofertas unidas')} a su marca y modelo`,
      linked > 0 && `Unido a ${count(linked, 'producto', 'productos')} de TioDomin`,
    ];
    return {
      result: { productId },
      summary: archive
        ? summaryOf(`Archivar el producto ${quote(p.name)}`, ...about, 'Lo que está unido no se cambia', 'No se borra: se puede recuperar')
        : summaryOf(`Recuperar el producto ${quote(p.name)}`, ...about, 'Vuelve a la lista de productos'),
    };
  });
};

// Acciones de productos que confirma la persona. Cambiar o archivar lo común (marcas y
// modelos, categorías) no se propone: se hace en la pantalla con catalogo.maestro.
export const CATALOG_ACTIONS = {
  // Crea un producto y, si hace falta, su marca y modelo (propose_product).
  create_product: sameAsShown({ permission: 'catalogo.editar', schema: createProductSchema }, createProductNow),
  // Cambia SKU, nombre, existencias o marca y modelo de un producto (propose_product_update).
  update_product: sameAsShown({ permission: 'catalogo.editar', schema: updateProductSchema }, updateProductNow),
  propose_archive_product: sameAsShown({ permission: 'catalogo.editar', schema: archiveProductSchema }, archiveProductNow),
} satisfies ProposalActions;
