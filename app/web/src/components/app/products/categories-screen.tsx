"use client"
// Categorías de cada tipo de producto. Quien puede crear no siempre puede cambiar ni archivar:
// son comunes a todas las empresas.
import { useMemo, useState, type ReactElement } from "react"
import { ArchiveIcon, PencilIcon, PlusIcon } from "lucide-react"
import { SelectField, TextField } from "@/components/ds/forms/fields"
import { Can, usePermissions } from "@/components/ds/permissions/permissions"
import { BackLink } from "@/components/ds/screens/detail-screen"
import { FormDialog, required, text } from "@/components/ds/screens/form-dialog"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { PageHeader } from "@/components/ds/states/page-header"
import { Button } from "@/components/ui/button"
import { DataTable, type DataTableColumn } from "@/components/ui/data-table"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { Category, Market } from "@/lib/api/catalog-types"
import { archiveCategory, createCategory, getCatalogSetup, renameCategory, updateMarket } from "@/server-actions/products"
import { CATALOG_PERMISSION, categoryLabels, marketOptions, subtreeOf } from "./products-utils"

const NONE: Category[] = []

function NameDialog({ title, description, initial, submitLabel, done, trigger, onSubmit }: { title: string; description: string; initial?: string; submitLabel: string; done: string; trigger: ReactElement; onSubmit: (name: string) => Promise<void> }) {
  return (
    <FormDialog
      title={title}
      description={description}
      submitLabel={submitLabel}
      successMessage={done}
      trigger={trigger}
      validate={(f): Record<string, string> => (text(f, "name").length < 2 ? { name: "Escribe al menos 2 letras" } : {})}
      onSubmit={(f) => onSubmit(text(f, "name"))}
    >
      {(errors) => <TextField id="category-name" name="name" label="Nombre" defaultValue={initial} maxLength={80} autoComplete="off" error={errors.name} />}
    </FormDialog>
  )
}

function MarketDialog({ market, onSaved }: { market: Market; onSaved: () => Promise<void> }) {
  return (
    <FormDialog
      title={`Cambiar «${market.name}»`}
      description="Es común a todas las empresas y se verá en todos sus productos."
      successMessage="Tipo de producto guardado"
      trigger={
        <Button variant="outline">
          <PencilIcon aria-hidden />
          Cambiar este tipo
        </Button>
      }
      validate={(f) => required(f, ["name", "comparableUnit"])}
      onSubmit={async (f) => {
        unwrapAction(await updateMarket(market.key, { name: text(f, "name"), comparableUnit: text(f, "comparableUnit") }))
        await onSaved()
      }}
    >
      {(errors) => (
        <>
          <TextField id="market-name" name="name" label="Nombre" defaultValue={market.name} maxLength={80} autoComplete="off" error={errors.name} />
          <TextField
            id="market-unit"
            name="comparableUnit"
            label="Cómo se comparan los precios"
            hint="La moneda y la medida: USD/W es el precio de cada vatio."
            defaultValue={market.comparableUnit}
            maxLength={30}
            autoComplete="off"
            error={errors.comparableUnit}
          />
        </>
      )}
    </FormDialog>
  )
}

export function CategoriesScreen() {
  const { can } = usePermissions()
  const setup = useApiQuery(async () => unwrapAction(await getCatalogSetup()))
  const { reload } = setup
  const [chosen, setChosen] = useState<string | null>(null)
  const market = setup.data?.markets.find((m) => m.key === chosen) ?? setup.data?.markets[0]
  const marketKey = market?.key
  const all = setup.data?.categories ?? NONE
  const categories = useMemo(() => all.filter((c) => c.marketKey === marketKey), [all, marketKey])
  const canCreate = can(CATALOG_PERMISSION.category.create)
  const canUpdate = can(CATALOG_PERMISSION.category.update)
  const canArchive = can(CATALOG_PERMISSION.category.archive)

  const columns = useMemo(() => {
    const out: DataTableColumn<Category>[] = [
      {
        id: "name",
        header: "Categoría",
        size: 280,
        meta: { fixed: true, align: "start" },
        cell: ({ row: { original: c } }) => (
          <span className={c.depth === 0 ? "font-medium" : undefined} style={{ paddingInlineStart: `${c.depth * 1.5}rem` }}>
            {c.name}
          </span>
        ),
      },
      { id: "models", header: "Modelos", size: 100, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums">{row.original.productCount}</span> },
    ]
    if (!canCreate && !canUpdate && !canArchive) return out
    out.push({
      id: "actions",
      header: "Acciones",
      size: 400,
      meta: { align: "start" },
      cell: ({ row: { original: c } }) => {
        const tree = subtreeOf(categories, c)
        const inside = tree.filter((x) => x.id !== c.id)
        return (
          <span className="flex flex-wrap gap-2">
            {canCreate && (
              <NameDialog
                title={`Nueva categoría dentro de ${c.name}`}
                description="Por ejemplo, una clase más concreta de lo mismo."
                submitLabel="Crear"
                done="Categoría creada"
                onSubmit={async (name) => {
                  unwrapAction(await createCategory({ marketKey: c.marketKey, parentId: c.id, name }))
                  await reload()
                }}
                trigger={
                  <Button variant="outline" size="sm" aria-label={`Añadir una categoría dentro de ${c.name}`}>
                    <PlusIcon aria-hidden />
                    Añadir dentro
                  </Button>
                }
              />
            )}
            {canUpdate && (
              <NameDialog
                title="Cambiar el nombre"
                description="Se verá en todos los productos de esta categoría."
                initial={c.name}
                submitLabel="Guardar"
                done="Nombre cambiado"
                onSubmit={async (name) => {
                  unwrapAction(await renameCategory(c.id, name))
                  await reload()
                }}
                trigger={
                  <Button variant="outline" size="sm" aria-label={`Cambiar el nombre de ${c.name}`}>
                    <PencilIcon aria-hidden />
                    Cambiar nombre
                  </Button>
                }
              />
            )}
            {canArchive && tree.every((x) => x.productCount === 0) && (
              <FormDialog
                title={`¿Archivar ${c.name}?`}
                description={`Dejará de salir en las listas y no se podrá elegir.${inside.length > 0 ? ` También se archivará lo que tiene dentro: ${inside.map((x) => x.name).join(", ")}.` : ""} Si la vuelves a necesitar, crea una con el mismo nombre.`}
                submitLabel="Archivar"
                successMessage="Categoría archivada"
                destructive
                trigger={
                  <Button variant="outline" size="sm" aria-label={`Archivar ${c.name}`}>
                    <ArchiveIcon aria-hidden />
                    Archivar
                  </Button>
                }
                onSubmit={async () => {
                  unwrapAction(await archiveCategory(c.id))
                  await reload()
                }}
              />
            )}
          </span>
        )
      },
    })
    return out
  }, [categories, canCreate, canUpdate, canArchive, reload])

  const labels = useMemo(() => categoryLabels(categories), [categories])
  if (setup.status === 403) return <NoPermission />
  return (
    <div className="flex flex-col gap-4">
      <BackLink href="/products" label="Productos" />
      <PageHeader
        title="Categorías"
        description={`Ordenan las marcas y modelos.${canArchive ? " Una categoría con modelos, suyos o de las que tiene dentro, no se puede archivar: pásalos antes a otra." : ""}`}
        actions={
          market && (
            <>
              <Can permission={CATALOG_PERMISSION.market.update}>
                <MarketDialog market={market} onSaved={reload} />
              </Can>
              <Can permission={CATALOG_PERMISSION.category.create}>
                <NameDialog
                  title="Nueva categoría"
                  description={`Dentro de ${market.name}.${canUpdate ? "" : " Revisa el nombre: después solo lo cambia quien administra el catálogo."}`}
                  submitLabel="Crear"
                  done="Categoría creada"
                  onSubmit={async (name) => {
                    unwrapAction(await createCategory({ marketKey: market.key, parentId: null, name }))
                    await reload()
                  }}
                  trigger={
                    <Button>
                      <PlusIcon aria-hidden />
                      Nueva categoría
                    </Button>
                  }
                />
              </Can>
            </>
          )
        }
      />
      {setup.error ? (
        <ErrorState description={setup.error} onRetry={() => void reload()} retrying={setup.loading} />
      ) : !setup.data ? (
        <LoadingState rows={6} label="Cargando las categorías" />
      ) : (
        <>
          <SelectField id="categories-market" label="Tipo de producto" className="sm:max-w-xs" options={marketOptions(setup.data.markets)} value={marketKey ?? null} onValueChange={setChosen} />
          <DataTable<Category> tableId="categorias" columns={columns} data={categories} getRowId={(c) => c.id} rowLabel={(c) => labels.get(c.path) ?? c.name} emptyMessage="Este tipo de producto todavía no tiene categorías." />
        </>
      )}
    </div>
  )
}
