"use client"
// Productos: los que vende la empresa y, en otra pestaña, las marcas y modelos con los que se
// comparan.
import { useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArchiveIcon, FolderTreeIcon, PencilIcon, PlusIcon, UploadIcon } from "lucide-react"
import type { SelectFilter } from "@/components/ds/data/filter-bar"
import { Can, usePermissions } from "@/components/ds/permissions/permissions"
import { FormDialog } from "@/components/ds/screens/form-dialog"
import { DEFAULT_PAGE_SIZE, ListScreen, type ListQuery } from "@/components/ds/screens/list-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import type { DataTableColumn } from "@/components/ui/data-table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useApiQuery, type ApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { Product, ProductModel } from "@/lib/api/catalog-types"
import { cn } from "@/lib/utils"
import { getCatalogSetup, listModels, listProducts, updateModel } from "@/server-actions/products"
import { ModelDialog, ProductDialog, type CatalogSetup } from "./product-forms"
import { attributeFields, attributeText, CATALOG_PERMISSION, categoryLabels, categoryOptions, marketOptions, measure, modelName, stockLabel, storeMark } from "./products-utils"

type SetupQuery = ApiQuery<CatalogSetup>
const NO_SETUP: CatalogSetup = { markets: [], categories: [] }
const FIRST_PAGE: ListQuery = { filters: { q: "" }, page: 1, pageSize: DEFAULT_PAGE_SIZE }

const queryOf = ({ filters: { q, market, category }, page, pageSize }: ListQuery) => ({ page, pageSize, ...(q.trim() && { q: q.trim() }), ...(market && { market }), ...(category && { category }) })
const isFiltered = ({ filters: { q, market, category } }: ListQuery) => Boolean(q.trim() || market || category)

function catalogFilters({ markets, categories }: CatalogSetup, market?: string): SelectFilter[] {
  return [
    { id: "market", label: "Tipo", options: marketOptions(markets), clears: ["category"] },
    { id: "category", label: "Categoría", allLabel: "Todas", options: categoryOptions(categories, markets, market) },
  ]
}

function SetupProblem({ setup }: { setup: SetupQuery }) {
  if (!setup.error || setup.status === 403) return null
  return <ErrorState title="No se pudieron cargar las categorías" description={setup.error} onRetry={() => void setup.reload()} retrying={setup.loading} />
}

const CategoriesLink = () => (
  <Link href="/products/categories" className={cn(buttonVariants({ variant: "outline" }))}>
    <FolderTreeIcon aria-hidden />
    Categorías
  </Link>
)

function ProductList({ setup }: { setup: SetupQuery }) {
  const router = useRouter()
  const { can } = usePermissions()
  const [list, setList] = useState(FIRST_PAGE)
  const query = queryOf(list)
  const products = useApiQuery(async () => unwrapAction(await listProducts(query)), [JSON.stringify(query)])
  const data = setup.data ?? NO_SETUP

  const columns = useMemo(() => {
    const labels = categoryLabels(data.categories)
    return [
      { id: "sku", header: "SKU", size: 150, meta: { fixed: true, align: "start" }, cell: ({ row }) => row.original.sku },
      {
        id: "name",
        header: "Nombre",
        size: 280,
        meta: { align: "start" },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-col items-start gap-1">
            <span className="font-medium">{p.name}</span>
            {p.store && <Badge variant={p.store.presence === "RETIRADO" ? "outline" : "secondary"}>{storeMark(p.store)}</Badge>}
          </span>
        ),
      },
      { id: "stock", header: "Existencias", size: 120, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums">{stockLabel(row.original)}</span> },
      {
        id: "model",
        header: "Marca y modelo",
        size: 200,
        meta: { align: "start" },
        cell: ({ row: { original: p } }) => (p.master ? modelName(p.master) : <Badge variant="outline">Sin indicar</Badge>),
      },
      { id: "category", header: "Categoría", size: 200, meta: { align: "start" }, cell: ({ row: { original: p } }) => (p.master && labels.get(p.master.categoryPath)) || "—" },
    ] satisfies DataTableColumn<Product>[]
  }, [data])

  const empty = isFiltered(list)
    ? "No hay productos con esos filtros. Los que no tienen marca y modelo tampoco tienen tipo ni categoría."
    : can(CATALOG_PERMISSION.product.create)
      ? "Todavía no hay productos. Crea el primero, importa tu Excel o lee TioDomin."
      : "Todavía no hay productos."
  return (
    <ListScreen<Product>
      title="Productos"
      description="Lo que vendes. Únelos a su marca y modelo para compararlos con el mercado."
      actions={
        <>
          <CategoriesLink />
          <Can permission={CATALOG_PERMISSION.product.import}>
            <Link href="/products/import" className={cn(buttonVariants({ variant: "outline" }))}>
              <UploadIcon aria-hidden />
              Importar Excel
            </Link>
          </Can>
          <Can permission={CATALOG_PERMISSION.product.create}>
            <ProductDialog
              onSaved={products.reload}
              trigger={
                <Button>
                  <PlusIcon aria-hidden />
                  Nuevo producto
                </Button>
              }
            />
          </Can>
        </>
      }
      columns={columns}
      tableId="productos"
      getRowId={(p) => p.id}
      rowLabel={(p) => `${p.sku}, ${p.name}`}
      onRowClick={(p) => router.push(`/products/${p.id}`)}
      emptyMessage={empty}
      itemLabel="productos"
      filters={{ searchLabel: "Buscar SKU, nombre o marca", selects: catalogFilters(data, list.filters.market) }}
      query={products}
      onQueryChange={setList}
      aside={<SetupProblem setup={setup} />}
    />
  )
}

function ModelList({ setup }: { setup: SetupQuery }) {
  const { can } = usePermissions()
  const [list, setList] = useState(FIRST_PAGE)
  const query = queryOf(list)
  const models = useApiQuery(async () => unwrapAction(await listModels(query)), [JSON.stringify(query)])
  const { reload } = models
  const data = setup.data ?? NO_SETUP
  const [canUpdate, canArchive] = [can(CATALOG_PERMISSION.model.update), can(CATALOG_PERMISSION.model.archive)]

  const columns = useMemo(() => {
    const labels = categoryLabels(data.categories)
    const details = (m: ProductModel): ReactNode =>
      attributeFields(data.markets.find((x) => x.key === m.market.key)?.attributeSchema)
        .filter((f) => m.attributes[f.key] !== undefined)
        .map((f) => `${f.label}: ${attributeText(m.attributes[f.key])}`)
        .join(" · ") || "—"
    const out: DataTableColumn<ProductModel>[] = [
      { id: "brand", header: "Marca", size: 120, meta: { fixed: true, align: "start" }, cell: ({ row }) => row.original.brand },
      { id: "model", header: "Modelo", size: 170, meta: { align: "start" }, cell: ({ row }) => <span className="font-medium">{row.original.model}</span> },
      { id: "category", header: "Categoría", size: 170, meta: { align: "start" }, cell: ({ row: { original: m } }) => labels.get(m.category.path) ?? m.category.name },
      { id: "measure", header: "Medida", size: 150, meta: { align: "end" }, cell: ({ row: { original: m } }) => <span className="tabular-nums whitespace-normal">{measure(m.comparableQty, m.comparableUnit)}</span> },
      { id: "details", header: "Datos", size: 280, meta: { align: "start" }, cell: ({ row }) => details(row.original) },
    ]
    if (canUpdate || canArchive) {
      out.push({
        id: "actions",
        header: "Acciones",
        size: 230,
        meta: { align: "start" },
        cell: ({ row: { original: m } }) => (
          <span className="flex flex-wrap gap-2">
            {canUpdate && (
              <ModelDialog
                setup={data}
                model={m}
                onSaved={reload}
                trigger={
                  <Button variant="outline" size="sm" aria-label={`Editar ${modelName(m)}`} disabled={data.markets.length === 0}>
                    <PencilIcon aria-hidden />
                    Editar
                  </Button>
                }
              />
            )}
            {canArchive && (
              <FormDialog
                title={`¿Archivar ${modelName(m)}?`}
                description="Dejará de salir en esta lista y no se podrá elegir para otros productos ni al importar. Los productos que ya la tienen la conservan. Para recuperarla, crea otra vez la misma marca y modelo."
                submitLabel="Archivar"
                successMessage={`${modelName(m)}: archivada`}
                destructive
                trigger={
                  <Button variant="outline" size="sm" aria-label={`Archivar ${modelName(m)}`}>
                    <ArchiveIcon aria-hidden />
                    Archivar
                  </Button>
                }
                onSubmit={async () => {
                  unwrapAction(await updateModel(m.id, { archived: true }))
                  await reload()
                }}
              />
            )}
          </span>
        ),
      })
    }
    return out
  }, [data, canUpdate, canArchive, reload])

  return (
    <ListScreen<ProductModel>
      title="Marcas y modelos"
      description="La ficha técnica de cada modelo. Con ella se reconoce el mismo producto en tu tienda y en las demás."
      actions={
        <>
          <CategoriesLink />
          <Can permission={CATALOG_PERMISSION.model.create}>
            <ModelDialog
              setup={data}
              onSaved={reload}
              trigger={
                <Button disabled={!setup.data}>
                  <PlusIcon aria-hidden />
                  Nuevo modelo
                </Button>
              }
            />
          </Can>
        </>
      }
      columns={columns}
      tableId="marcas-modelos"
      getRowId={(m) => m.id}
      rowLabel={modelName}
      emptyMessage={isFiltered(list) ? "No hay marcas y modelos con esos filtros." : "Todavía no hay marcas y modelos."}
      itemLabel="modelos"
      filters={{ searchLabel: "Buscar marca o modelo", selects: catalogFilters(data, list.filters.market) }}
      query={models}
      onQueryChange={setList}
      aside={<SetupProblem setup={setup} />}
    />
  )
}

/** En un móvil las dos pestañas no caben con su tamaño normal. */
const TAB = "max-sm:px-2 max-sm:text-sm"

export function ProductsScreen() {
  const setup = useApiQuery(async () => unwrapAction(await getCatalogSetup()))
  return (
    <Tabs defaultValue="products">
      <TabsList aria-label="Qué ver">
        <TabsTrigger value="products" className={TAB}>Productos</TabsTrigger>
        <TabsTrigger value="models" className={TAB}>Marcas y modelos</TabsTrigger>
      </TabsList>
      <TabsContent value="products" reveal={false} className="min-w-0 pt-4">
        <ProductList setup={setup} />
      </TabsContent>
      <TabsContent value="models" reveal={false} className="min-w-0 pt-4">
        <ModelList setup={setup} />
      </TabsContent>
    </Tabs>
  )
}
