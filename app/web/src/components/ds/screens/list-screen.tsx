"use client"
// Pantalla de listado: cabecera, filtros, tabla y paginación, con sus estados de carga,
// vacío, fallo y sin permiso. La pantalla pone los datos (useApiQuery) y las columnas.
import { useEffect, useRef, useState, type ReactNode } from "react"
import { FilterBar, type FilterValues, type SelectFilter } from "@/components/ds/data/filter-bar"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { PageHeader } from "@/components/ds/states/page-header"
import { DataPagination, DataTable, type DataTableColumn } from "@/components/ui/data-table"
import type { ApiQuery } from "@/hooks/use-api-query"

export type Page<T> = { items: T[]; total: number }
export type ListQuery = { filters: FilterValues; page: number; pageSize: number }
export type ListFilters = {
  /** Sin él no se pinta el buscador. */
  searchLabel?: string
  selects?: SelectFilter[]
  /** Contenido de «Más filtros», su contador y cómo vaciarlos. */
  more?: ReactNode
  moreCount?: number
  onClear?: () => void
}

const SEARCH_DELAY_MS = 300
export const DEFAULT_PAGE_SIZE = 25

export function ListScreen<T>({
  title,
  description,
  actions,
  columns,
  tableId,
  getRowId,
  rowLabel,
  onRowClick,
  emptyMessage,
  itemLabel,
  filters,
  query,
  onQueryChange,
  page,
  values,
  aside,
}: {
  /** Sin él no se pinta la cabecera: la lista va dentro de una pantalla que ya tiene la suya. */
  title?: string
  description?: ReactNode
  actions?: ReactNode
  columns: DataTableColumn<T>[]
  /** Clave de las preferencias de la tabla en este navegador. */
  tableId: string
  getRowId: (row: T) => string
  rowLabel: (row: T) => string
  onRowClick?: (row: T) => void
  emptyMessage: string
  /** Plural para la paginación («proveedores»). */
  itemLabel: string
  filters?: ListFilters
  query: ApiQuery<Page<T>>
  /** Filtros y página, para la consulta. Lo que se escribe en el buscador espera 300 ms. */
  onQueryChange?: (q: ListQuery) => void
  /** Página actual, si la pantalla la cambia por su cuenta (p. ej. al tocar un filtro de `more`). */
  page?: number
  /** Filtros que lleva la pantalla (p. ej. en la dirección, con useUrlList); los demás los lleva la lista. */
  values?: Readonly<Record<string, string>>
  /** Contenido entre los filtros y la tabla (resúmenes, avisos). */
  aside?: ReactNode
}) {
  const [state, setState] = useState<ListQuery>(() => ({
    filters: { q: "", ...Object.fromEntries((filters?.selects ?? []).map((s) => [s.id, ""])) },
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
  }))
  const shown: FilterValues = { ...state.filters, ...values }
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  function change(next: Partial<ListQuery>, delay = 0) {
    const q = { ...state, filters: shown, page: page ?? state.page, ...next }
    setState(q)
    window.clearTimeout(timer.current)
    if (delay) timer.current = window.setTimeout(() => onQueryChange?.(q), delay)
    else onQueryChange?.(q)
  }

  return (
    <div className="flex flex-col gap-4">
      {title ? <PageHeader title={title} description={description} actions={actions} /> : actions && <div className="flex flex-wrap justify-end gap-2">{actions}</div>}
      {filters && (
        <FilterBar
          values={shown}
          searchLabel={filters.searchLabel}
          selects={filters.selects}
          more={filters.more}
          moreCount={filters.moreCount}
          onClear={filters.onClear}
          onChange={(v) => change({ filters: v, page: 1 }, v.q !== shown.q && v.q ? SEARCH_DELAY_MS : 0)}
        />
      )}
      {aside}
      {query.status === 403 ? (
        <NoPermission />
      ) : query.error ? (
        <ErrorState description={query.error} onRetry={() => void query.reload()} retrying={query.loading} />
      ) : !query.data ? (
        <LoadingState rows={8} />
      ) : (
        <>
          <DataTable<T>
            tableId={tableId}
            columns={columns}
            data={query.data.items}
            getRowId={getRowId}
            rowLabel={rowLabel}
            onRowClick={onRowClick}
            emptyMessage={emptyMessage}
          />
          <DataPagination
            page={page ?? state.page}
            pageSize={state.pageSize}
            total={query.data.total}
            itemLabel={itemLabel}
            onPageChange={(page) => change({ page })}
            onPageSizeChange={(pageSize) => change({ pageSize, page: 1 })}
            pending={query.loading}
          />
        </>
      )}
    </div>
  )
}
