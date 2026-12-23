"use client"
// Alta y edición de un producto y de una marca y modelo (el «producto maestro» de la API).
import { useState, type ReactElement } from "react"
import Link from "next/link"
import { SelectField, TextField } from "@/components/ds/forms/fields"
import { ProductPicker, type ProductOption } from "@/components/ds/forms/product-picker"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { FormDialog, required, text, type FieldErrors } from "@/components/ds/screens/form-dialog"
import { Button } from "@/components/ui/button"
import { ApiError, errorMessage, unwrapAction } from "@/lib/api/api-errors"
import type { Category, Market, Product, ProductInput, ProductModel } from "@/lib/api/catalog-types"
import { createModel, createProduct, listModels, updateModel, updateProduct } from "@/server-actions/products"
import { toast } from "sonner"
import { attributeFields, attributeInput, attributeName, CATALOG_PERMISSION, categoryOptions, editableQty, marketOptions, modelName, readAttributes, readQty, type AttributeField } from "./products-utils"

export type CatalogSetup = { markets: Market[]; categories: Category[] }

const PICKER_SIZE = 20

/** Elegir una marca y modelo entre todas. */
export function ModelPicker(props: Omit<Parameters<typeof ProductPicker>[0], "search">) {
  return (
    <ProductPicker
      placeholder="Sin marca y modelo"
      emptyMessage="No hay ninguna marca y modelo así."
      {...props}
      search={async (q) =>
        unwrapAction(await listModels({ pageSize: PICKER_SIZE, ...(q && { q }) })).items.map((m) => ({ id: m.id, name: modelName(m), detail: `${m.market.name} › ${m.category.name}` }))
      }
    />
  )
}

/** Lo que la API dice que ya existe cuando se intenta repetir. */
type Taken = { id: string; archived: boolean }
function takenFrom(err: unknown, code: string, idKey: string): Taken | null {
  const id = err instanceof ApiError && err.code === code ? err.details[idKey] : null
  return typeof id === "string" ? { id, archived: (err as ApiError).details.archived === true } : null
}

const currentModel = (product?: Product): ProductOption | null => (product?.master ? { id: product.master.id, name: modelName(product.master) } : null)

export function ProductDialog({ product, trigger, onSaved }: { product?: Product; trigger: ReactElement; onSaved: (saved: Product) => void | Promise<void> }) {
  const [model, setModel] = useState(() => currentModel(product))
  const [taken, setTaken] = useState<Taken | null>(null)

  async function save(form: FormData) {
    setTaken(null)
    const input: ProductInput = { sku: text(form, "sku"), name: text(form, "name"), stockOnHand: readQty(text(form, "stockOnHand")).value!, masterProductId: model?.id ?? null }
    try {
      if (!product) return await onSaved(unwrapAction(await createProduct(input)))
      // Solo lo que cambió: así no se pisa lo que otra persona haya guardado entretanto.
      const before: ProductInput = { sku: product.sku, name: product.name, stockOnHand: readQty(editableQty(product.stockOnHand)).value!, masterProductId: product.master?.id ?? null }
      const changes = Object.fromEntries(Object.entries(input).filter(([k, v]) => v !== before[k as keyof ProductInput])) as Partial<ProductInput>
      if (Object.keys(changes).length > 0) await onSaved(unwrapAction(await updateProduct(product.id, changes)))
    } catch (err) {
      setTaken(takenFrom(err, "SKU_EXISTS", "productId"))
      throw err
    }
  }

  return (
    <FormDialog
      title={product ? "Editar producto" : "Nuevo producto"}
      description="Un producto de los que vendes."
      successMessage={product ? "Producto guardado" : "Producto creado"}
      trigger={trigger}
      onOpenChange={() => {
        setModel(currentModel(product))
        setTaken(null)
      }}
      validate={(form) => {
        const stock = readQty(text(form, "stockOnHand"))
        return { ...required(form, ["sku", "name"]), ...(stock.error ? { stockOnHand: stock.error } : {}) } as FieldErrors
      }}
      onSubmit={save}
    >
      {(errors) => (
        <>
          <div className="flex flex-col gap-1.5">
            <TextField id="product-sku" name="sku" label="SKU" hint="El código con el que lo identificas. Los ceros de delante cuentan." defaultValue={product?.sku} maxLength={64} autoComplete="off" error={errors.sku} />
            {taken && (
              <Link href={`/products/${taken.id}`} className="w-fit text-sm underline underline-offset-4">
                {taken.archived ? "Lo tiene un producto archivado: ábrelo para recuperarlo" : "Abrir el producto que lo tiene"}
              </Link>
            )}
          </div>
          <TextField id="product-name" name="name" label="Nombre" defaultValue={product?.name} maxLength={300} autoComplete="off" error={errors.name} />
          <TextField
            id="product-stock"
            name="stockOnHand"
            label="Existencias"
            hint={product?.store ? "Se enseñan las que dice TioDomin. Lo que escribas aquí se guarda aparte." : "Cuántas unidades tienes. Vacío es 0."}
            inputMode="decimal"
            autoComplete="off"
            defaultValue={product ? editableQty(product.stockOnHand) : ""}
            error={errors.stockOnHand}
          />
          <ModelPicker
            id="product-model"
            label="Marca y modelo"
            hint="Para compararlo con el mercado. Si no está en la lista, créala antes en «Marcas y modelos»."
            value={model}
            onChange={setModel}
            error={errors.masterProductId && "Esa marca y modelo ya no está disponible. Elige otra."}
          />
        </>
      )}
    </FormDialog>
  )
}

const YES_NO = [
  { value: "true", label: "Sí" },
  { value: "false", label: "No" },
]
/** Un desplegable no se puede dejar vacío una vez elegido: esta opción lo permite. */
const NOT_SET = "__sin_indicar__"

function AttributeInput({ field, value, error }: { field: AttributeField; value: unknown; error?: string }) {
  const name = attributeName(field.key)
  const common = { id: `model-${field.key}`, name, label: field.label, defaultValue: attributeInput(value), error }
  const options = field.type === "boolean" ? YES_NO : field.options?.map((o) => ({ value: o, label: o }))
  if (options) return <SelectField {...common} defaultValue={common.defaultValue || undefined} placeholder="Sin indicar" options={field.required ? options : [{ value: NOT_SET, label: "Sin indicar" }, ...options]} />
  const numeric = field.type === "number" || field.type === "integer"
  return (
    <TextField
      {...common}
      autoComplete="off"
      inputMode={numeric ? "decimal" : undefined}
      hint={field.comparable ? "Con este dato se comparan los precios." : field.type === "array" ? "Separados por comas." : undefined}
    />
  )
}

function ModelFields({ setup, model, errors }: { setup: CatalogSetup; model?: ProductModel; errors: FieldErrors }) {
  const [marketKey, setMarketKey] = useState<string | null>(model?.market.key ?? null)
  const [categoryId, setCategoryId] = useState<string | null>(model?.category.id ?? null)
  const fields = attributeFields(setup.markets.find((m) => m.key === marketKey)?.attributeSchema)
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          id="model-market"
          name="marketKey"
          label="Tipo de producto"
          options={marketOptions(setup.markets)}
          value={marketKey}
          onValueChange={(next) => {
            setMarketKey(next)
            if (next !== marketKey) setCategoryId(null)
          }}
          error={errors.marketKey}
        />
        <SelectField
          id="model-category"
          name="categoryId"
          label="Categoría"
          disabled={!marketKey}
          placeholder={marketKey ? "Elige…" : "Elige antes el tipo"}
          options={marketKey ? categoryOptions(setup.categories, setup.markets, marketKey) : []}
          emptyLabel={marketKey ? "Este tipo no tiene categorías" : "Elige antes el tipo"}
          value={categoryId}
          onValueChange={setCategoryId}
          error={errors.categoryId}
        />
        <TextField id="model-brand" name="brand" label="Marca" defaultValue={model?.brand} maxLength={80} autoComplete="off" error={errors.brand} />
        <TextField id="model-model" name="model" label="Modelo" defaultValue={model?.model} maxLength={120} autoComplete="off" error={errors.model} />
      </div>
      <TextField id="model-aliases" name="aliases" label="Otros nombres" hint="Cómo lo llaman otros, separados por comas. Ayudan a reconocerlo al importar." defaultValue={model?.aliases.join(", ")} autoComplete="off" error={errors.aliases} />
      {fields.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map((f) => (
            <AttributeInput key={`${marketKey}-${f.key}`} field={f} value={model?.market.key === marketKey ? model?.attributes[f.key] : undefined} error={errors[attributeName(f.key)]} />
          ))}
        </div>
      )}
    </>
  )
}

export function ModelDialog({ setup, model, trigger, onSaved }: { setup: CatalogSetup; model?: ProductModel; trigger: ReactElement; onSaved: () => void | Promise<void> }) {
  const { can } = usePermissions()
  const [open, setOpen] = useState(false)
  const [taken, setTaken] = useState<Taken | null>(null)
  const [recovering, setRecovering] = useState(false)

  function read(form: FormData) {
    const fields = attributeFields(setup.markets.find((m) => m.key === text(form, "marketKey"))?.attributeSchema)
    return readAttributes(fields, Object.fromEntries(fields.map((f) => [f.key, text(form, attributeName(f.key)).replace(NOT_SET, "")])))
  }

  async function save(form: FormData) {
    setTaken(null)
    const aliases = text(form, "aliases").split(",").map((s) => s.trim()).filter(Boolean)
    const body = { categoryId: text(form, "categoryId"), brand: text(form, "brand"), model: text(form, "model"), aliases, attributes: read(form).attributes }
    try {
      unwrapAction(await (model ? updateModel(model.id, body) : createModel(body)))
    } catch (err) {
      setTaken(takenFrom(err, "MASTER_EXISTS", "masterProductId"))
      throw err
    }
    await onSaved()
  }

  async function recover(id: string) {
    setRecovering(true)
    try {
      unwrapAction(await updateModel(id, { archived: false }))
      toast.success("Marca y modelo recuperada, con los datos que tenía")
      setOpen(false)
      await onSaved()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setRecovering(false)
    }
  }

  const canChange = can(CATALOG_PERMISSION.model.update)
  return (
    <FormDialog
      title={model ? "Editar marca y modelo" : "Nueva marca y modelo"}
      description={
        model
          ? "El cambio se verá en todos los productos que la usan."
          : canChange
            ? "Sirve para comparar tus productos con los del mercado."
            : "Sirve para comparar tus productos con los del mercado. Revísala bien: después solo la cambia quien administra el catálogo."
      }
      successMessage={model ? "Marca y modelo guardada" : "Marca y modelo creada"}
      wide
      trigger={trigger}
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setTaken(null)
      }}
      validate={(form) => ({ ...required(form, ["marketKey", "categoryId", "brand", "model"]), ...read(form).errors })}
      onSubmit={save}
    >
      {(errors) => (
        <>
          <ModelFields setup={setup} model={model} errors={errors} />
          {taken?.archived && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {can(CATALOG_PERMISSION.model.archive) ? (
                <>
                  Está archivada.
                  <Button type="button" variant="outline" size="sm" disabled={recovering} onClick={() => void recover(taken.id)}>
                    Recuperar
                  </Button>
                </>
              ) : (
                "Está archivada. Pide a quien administra el catálogo que la recupere."
              )}
            </div>
          )}
        </>
      )}
    </FormDialog>
  )
}
