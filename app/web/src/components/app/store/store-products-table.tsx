"use client"
// Los productos leídos de TioDomin: su precio y existencias de la última lectura, y con cuál de los
// nuestros va cada uno.
import { useMemo, useState } from "react"
import { LinkIcon, UnlinkIcon } from "lucide-react"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { ListScreen, DEFAULT_PAGE_SIZE, type ListQuery } from "@/components/ds/screens/list-screen"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { DataTableColumn } from "@/components/ui/data-table"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { StoreProduct, StoreProductsQuery } from "@/lib/api/store-types"
import { formatDay } from "@/lib/fx/rates"
import { listStoreProducts } from "@/server-actions/store"
import { StoreEvolution } from "./store-evolution"
import { paidText, PRESENCE, PRESENCE_OPTIONS, STOCK_OPTIONS, stockText } from "./store-labels"
import { StoreLinkDialog, StoreUnlinkDialog } from "./store-link-dialog"

export function StoreProductsTable({ readId, onChange }: { /** La última lectura: al cambiar, se pide la lista otra vez. */ readId: string | null; onChange: () => Promise<void> }) {
  const canLink = usePermissions().can("tienda.configurar")
  const [list, setList] = useState<ListQuery>({ filters: { q: "" }, page: 1, pageSize: DEFAULT_PAGE_SIZE })
  const [open, setOpen] = useState<StoreProduct | null>(null)
  const { q, linked, presence, stock } = list.filters
  const query = {
    page: list.page,
    pageSize: list.pageSize,
    ...(q.trim() && { q: q.trim() }),
    ...(linked && { linked: linked as StoreProductsQuery["linked"] }),
    ...(presence && { presence: presence as StoreProductsQuery["presence"] }),
    ...(stock && { stock: stock as StoreProductsQuery["stock"] }),
  }
  const products = useApiQuery(async () => unwrapAction(await listStoreProducts(query)), [JSON.stringify(query), readId])
  const { reload } = products

  const columns = useMemo(() => {
    const saved = async () => void (await Promise.all([reload(), onChange()]))
    const out: DataTableColumn<StoreProduct>[] = [
      { id: "name", header: "En TioDomin", size: 280, meta: { fixed: true, align: "start" }, cell: ({ row }) => <span className="font-medium whitespace-normal">{row.original.name}</span> },
      { id: "sku", header: "SKU", size: 130, meta: { align: "start" }, cell: ({ row }) => row.original.sku ?? "—" },
      { id: "price", header: "Precio", size: 170, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums whitespace-normal">{paidText(row.original.latest)}</span> },
      { id: "stock", header: "Existencias", size: 160, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums whitespace-normal">{stockText(row.original.latest)}</span> },
      { id: "day", header: "Leído el", size: 130, meta: { align: "start", defaultVisible: false }, cell: ({ row: { original: p } }) => (p.latest ? formatDay(p.latest.day) : "—") },
      { id: "presence", header: "En la tienda", size: 160, meta: { align: "start" }, cell: ({ row }) => PRESENCE[row.original.presence] },
      {
        id: "product",
        header: "En tu catálogo",
        size: 260,
        meta: { align: "start" },
        cell: ({ row: { original: p } }) =>
          p.product ? (
            <span className="whitespace-normal">
              {p.product.name}
              {p.product.archived && " (archivado)"}
            </span>
          ) : (
            <span className="flex flex-col items-start gap-1">
              <Badge variant="outline">Sin unir</Badge>
              {p.suggestion && <span className="text-xs whitespace-normal text-muted-foreground">Quizá: {p.suggestion.name}</span>}
            </span>
          ),
      },
    ]
    if (canLink) {
      out.push({
        id: "actions",
        header: "Acciones",
        size: 220,
        meta: { align: "start" },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-wrap gap-2">
            <StoreLinkDialog
              product={p}
              onSaved={saved}
              trigger={
                <Button variant="outline" size="sm" aria-label={`${p.product ? "Cambiar la unión de" : "Unir"} ${p.name}`}>
                  <LinkIcon aria-hidden />
                  {p.product ? "Cambiar" : "Unir"}
                </Button>
              }
            />
            {p.product && (
              <StoreUnlinkDialog
                product={p}
                onSaved={saved}
                trigger={
                  <Button variant="outline" size="sm" aria-label={`Separar ${p.name}`}>
                    <UnlinkIcon aria-hidden />
                    Separar
                  </Button>
                }
              />
            )}
          </span>
        ),
      })
    }
    return out
  }, [canLink, reload, onChange])

  return (
    <>
      <ListScreen<StoreProduct>
        title="Productos de TioDomin"
        description="Pulsa uno para ver cómo han cambiado su precio y sus existencias."
        columns={columns}
        tableId="tiodomin-productos"
        getRowId={(p) => p.id}
        rowLabel={(p) => p.name}
        onRowClick={setOpen}
        emptyMessage={q.trim() || linked || presence || stock ? "No hay productos con esos filtros." : "Todavía no se ha leído ningún producto de la tienda."}
        itemLabel="productos"
        filters={{
          searchLabel: "Buscar nombre, SKU o marca",
          selects: [
            { id: "linked", label: "Unión", allLabel: "Todas", options: [{ value: "false", label: "Sin unir" }, { value: "true", label: "Unidos" }] },
            { id: "presence", label: "En la tienda", options: PRESENCE_OPTIONS },
            { id: "stock", label: "Existencias", allLabel: "Todas", options: STOCK_OPTIONS },
          ],
        }}
        query={products}
        onQueryChange={setList}
      />
      <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle>{open.name}</DialogTitle>
                <DialogDescription>Su precio, existencias y vendidos en TioDomin.</DialogDescription>
              </DialogHeader>
              <StoreEvolution id={open.id} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
