"use client"

import { cn } from "cn"
import { memo, useId, useMemo, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react"
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DndContextProps,
  type DragEndEvent,
} from "@dnd-kit/core"
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers"
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable"
import {
  functionalUpdate,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnSizingInfoState,
  type ColumnSizingState,
  type Row,
  type RowData,
  type Table as TanstackTable,
  type Updater,
} from "@tanstack/react-table"

import { Table, TableBody, TableCell, TableHeader, TableRow, type TableAlign } from "../table"
import { ColumnHeaderMenu } from "./column-header-menu"
import { ColumnResizer } from "./column-resizer"
import { ColumnsMenu } from "./columns-menu"
import { DragAlongCell, SortableHeader } from "./sortable-header"
import { MAX_COLUMN_SIZE, MIN_COLUMN_SIZE, useTablePreferences } from "./use-table-preferences"

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    /** Visible por defecto (true si no se indica). */
    defaultVisible?: boolean
    /** Columna fija: primera, no reordenable ni ocultable. */
    fixed?: boolean
    /** Etiqueta para el menú y los aria-label (por defecto, `header`). */
    label?: string
    /** Alineación de cabecera y celdas por defecto ("center" si no se indica). */
    align?: TableAlign
  }
}

export type DataTableColumn<TData> = ColumnDef<TData, unknown> & { id: string; header: string }

export type DataTableProps<TData> = {
  tableId: string
  /** Si cambian, se repintan las filas: con muchas, créalas con useMemo. */
  columns: DataTableColumn<TData>[]
  data: TData[]
  getRowId: (row: TData) => string
  legacyVisibilityKey?: string
  emptyMessage?: string
  onRowClick?: (row: TData) => void
  rowLabel?: (row: TData) => string
  /** Ocupa todo el alto libre del padre (flex) y hace scroll solo la tabla,
   * en lugar del tope de 70vh. Para pantallas ajustadas al alto (FIT_PATHS). */
  fill?: boolean
}

const NO_ROW_CLICK =
  "a, button, input, select, textarea, label, [role=menuitem], [role=checkbox], [role=button], [role=switch], [data-no-row-click]"

const DEFAULT_ALIGN: TableAlign = "center"

function labelOf<TData>(column: DataTableColumn<TData>) {
  return column.meta?.label ?? column.header
}

export function DataTable<TData>({
  tableId,
  columns,
  data,
  getRowId,
  legacyVisibilityKey,
  emptyMessage = "No hay resultados.",
  onRowClick,
  rowLabel,
  fill = false,
}: DataTableProps<TData>) {
  // Id estable entre servidor y cliente: el de dnd-kit por defecto sale de un
  // contador global y desajusta aria-describedby al hidratar.
  const dndId = useId()
  const prefColumns = useMemo(
    () =>
      columns.map((c) => ({
        id: c.id,
        defaultVisible: c.meta?.fixed ? true : c.meta?.defaultVisible,
        defaultSize: c.size,
        defaultAlign: c.meta?.align ?? DEFAULT_ALIGN,
      })),
    [columns],
  )
  const prefs = useTablePreferences(tableId, prefColumns, { legacyVisibilityKey })

  const fixedIds = useMemo(() => columns.filter((c) => c.meta?.fixed).map((c) => c.id), [columns])
  const columnOrder = useMemo(
    () => [...fixedIds, ...prefs.order.filter((id) => !fixedIds.includes(id))],
    [fixedIds, prefs.order],
  )
  // Siempre visibles: las fijas y las que declaran enableHiding: false.
  const alwaysVisibleIds = useMemo(
    () => columns.filter((c) => c.meta?.fixed || c.enableHiding === false).map((c) => c.id),
    [columns],
  )
  const columnVisibility = useMemo(() => {
    const out = { ...prefs.visibility }
    for (const id of alwaysVisibleIds) out[id] = true
    return out
  }, [prefs.visibility, alwaysVisibleIds])

  const tanstackColumns = useMemo<ColumnDef<TData, unknown>[]>(
    () =>
      columns.map((c) => ({
        minSize: MIN_COLUMN_SIZE,
        maxSize: MAX_COLUMN_SIZE,
        ...c,
        enableHiding: !c.meta?.fixed && c.enableHiding !== false,
      })),
    [columns],
  )

  // Durante el arrastre el tamaño vive en un borrador local; se persiste al soltar.
  const [draftSizing, setDraftSizing] = useState<ColumnSizingState | null>(null)
  const [sizingInfo, setSizingInfo] = useState<ColumnSizingInfoState>({
    startOffset: null,
    startSize: null,
    deltaOffset: null,
    deltaPercentage: null,
    isResizingColumn: false,
    columnSizingStart: [],
  })
  const columnSizing = draftSizing ?? prefs.sizing

  // Fuera de un arrastre (teclado, resetSize) el cambio se persiste al momento:
  // los ids que desaparecen se borran (vuelven a su default) y el resto se guarda.
  function persistSizing(prev: ColumnSizingState, next: ColumnSizingState) {
    const removed = Object.keys(prev).filter((id) => !(id in next))
    if (removed.length > 0) prefs.clearSizing(removed)
    const changed = Object.fromEntries(Object.entries(next).filter(([id, size]) => prev[id] !== size))
    if (Object.keys(changed).length > 0) prefs.setSizing(changed)
  }

  function onColumnSizingChange(updater: Updater<ColumnSizingState>) {
    const { columnSizing: current, columnSizingInfo } = table.getState()
    const next = functionalUpdate(updater, current)
    if (columnSizingInfo.isResizingColumn) setDraftSizing(next)
    else persistSizing(current, next)
  }

  // Sin efectos dentro de updaters (StrictMode los ejecuta dos veces): la transición
  // "arrastrando -> soltado" se detecta aquí y se persiste una sola vez.
  function onColumnSizingInfoChange(updater: Updater<ColumnSizingInfoState>) {
    const { columnSizingInfo: current, columnSizing } = table.getState()
    const next = functionalUpdate(updater, current)
    setSizingInfo(next)
    if (current.isResizingColumn && !next.isResizingColumn) {
      if (draftSizing) persistSizing(prefs.sizing, columnSizing)
      setDraftSizing(null)
    }
  }

  const table = useReactTable({
    data,
    columns: tanstackColumns,
    getRowId: (row) => getRowId(row),
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    manualPagination: true,
    columnResizeMode: "onChange",
    state: { columnVisibility, columnOrder, columnSizing, columnSizingInfo: sizingInfo },
    onColumnVisibilityChange: (updater) => {
      const next = functionalUpdate(updater, columnVisibility)
      for (const [id, visible] of Object.entries(next)) {
        if (!fixedIds.includes(id) && visible !== columnVisibility[id]) prefs.setVisibility(id, visible)
      }
    },
    onColumnOrderChange: (updater) => prefs.setOrder(functionalUpdate(updater, columnOrder)),
    onColumnSizingChange,
    onColumnSizingInfoChange,
  })

  const isResizing = Boolean(sizingInfo.isResizingColumn)
  const headers = table.getFlatHeaders()

  // Variables CSS de ancho: se calculan una vez por render en el <table>,
  // así las celdas no se re-renderizan al arrastrar (patrón "performant column resizing").
  // Cada columna ocupa su parte proporcional del ancho: las visibles llenan
  // siempre el 100 % y, si no caben, la tabla conserva su ancho mínimo en px
  // (suma de tamaños) y aparece scroll horizontal.
  const totalSize = headers.reduce((sum, h) => sum + h.getSize(), 0) || 1
  const columnSizeVars: CSSProperties = {}
  for (const header of headers) {
    ;(columnSizeVars as Record<string, string>)[`--col-${header.column.id}-size`] =
      `${(header.getSize() / totalSize) * 100}%`
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    const from = columnOrder.indexOf(String(active.id))
    const to = columnOrder.indexOf(String(over.id))
    if (from < 0 || to < 0 || to < fixedIds.length) return
    table.setColumnOrder(arrayMove(columnOrder, from, to))
  }

  const labels = Object.fromEntries(columns.map((c) => [c.id, labelOf(c)]))
  const nameOf = (id: string | number) => labels[String(id)] ?? String(id)
  const accessibility = {
    screenReaderInstructions: {
      draggable:
        "Pulsa espacio o Enter para coger la columna, flechas para moverla, espacio o Enter para soltarla, Escape para cancelar.",
    },
    announcements: {
      onDragStart: ({ active }) => `Columna ${nameOf(active.id)} cogida.`,
      onDragOver: ({ active, over }) =>
        over ? `Columna ${nameOf(active.id)} sobre la columna ${nameOf(over.id)}.` : `Columna ${nameOf(active.id)} fuera de la cabecera.`,
      onDragEnd: ({ active, over }) =>
        over
          ? `Columna ${nameOf(active.id)} soltada en la posición ${columnOrder.indexOf(String(over.id)) + 1}.`
          : `Columna ${nameOf(active.id)} soltada.`,
      onDragCancel: ({ active }) => `Movimiento de la columna ${nameOf(active.id)} cancelado.`,
    },
  } satisfies DndContextProps["accessibility"]

  const sortableIds = table
    .getVisibleLeafColumns()
    .map((c) => c.id)
    .filter((id) => !fixedIds.includes(id))
  const visibleCount = table.getVisibleLeafColumns().length

  return (
    <div className={cn("flex flex-col gap-2", fill && "min-h-0 flex-1")}>
      <div className="flex justify-end">
        <ColumnsMenu
          columns={columns.map((c) => ({
            id: c.id,
            label: labelOf(c),
            fixed: alwaysVisibleIds.includes(c.id),
          }))}
          visibility={columnVisibility}
          density={prefs.density}
          onToggle={(id) => table.getColumn(id)?.toggleVisibility()}
          onDensityChange={prefs.setDensity}
          onReset={prefs.reset}
        />
      </div>
      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToHorizontalAxis]}
        onDragEnd={onDragEnd}
        accessibility={accessibility}
      >
        <Table
          stickyHeader
          containerClassName={fill ? "max-h-none min-h-0 flex-1" : undefined}
          density={prefs.density}
          interactive={Boolean(onRowClick)}
          style={{ ...columnSizeVars, tableLayout: "fixed", width: "100%", minWidth: `${totalSize}px` }}
        >
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id} className="hover:bg-transparent">
                <SortableContext items={sortableIds} strategy={horizontalListSortingStrategy}>
                  {group.headers.map((header) => {
                    const def = columns.find((c) => c.id === header.column.id)
                    const label = def ? labelOf(def) : header.column.id
                    return (
                      <SortableHeader
                        key={header.id}
                        header={header}
                        label={label}
                        fixed={fixedIds.includes(header.column.id)}
                        isResizing={isResizing}
                        align={prefs.align[header.column.id] ?? DEFAULT_ALIGN}
                        menu={
                          <ColumnHeaderMenu
                            label={label}
                            align={prefs.align[header.column.id] ?? DEFAULT_ALIGN}
                            onAlignChange={(a) => prefs.setAlign(header.column.id, a)}
                          />
                        }
                      >
                        <ColumnResizer
                          header={header}
                          label={label}
                          onResize={(id, size) => prefs.setSizing({ [id]: size })}
                        />
                      </SortableHeader>
                    )
                  })}
                </SortableContext>
              </TableRow>
            ))}
          </TableHeader>
          <MemoizedBody
            table={table}
            columns={tanstackColumns}
            rows={table.getRowModel().rows}
            sortableIds={sortableIds}
            visibleCount={visibleCount}
            align={prefs.align}
            emptyMessage={emptyMessage}
            onRowClick={onRowClick}
            rowLabel={rowLabel}
            isResizing={isResizing}
          />
        </Table>
      </DndContext>
    </div>
  )
}

type BodyProps<TData> = {
  table: TanstackTable<TData>
  /** No se usa al pintar: está para que las filas se repinten si cambian las columnas. */
  columns: ColumnDef<TData, unknown>[]
  rows: Row<TData>[]
  sortableIds: string[]
  visibleCount: number
  align: Record<string, TableAlign>
  emptyMessage: string
  onRowClick?: (row: TData) => void
  rowLabel?: (row: TData) => string
  isResizing?: boolean
}

function DataTableBody<TData>({
  rows,
  sortableIds,
  visibleCount,
  align,
  emptyMessage,
  onRowClick,
  rowLabel,
  isResizing = false,
}: BodyProps<TData>) {
  if (rows.length === 0) {
    return (
      <TableBody>
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={visibleCount} className="h-24 text-center text-muted-foreground">
            {emptyMessage}
          </TableCell>
        </TableRow>
      </TableBody>
    )
  }

  function handleClick(e: MouseEvent<HTMLTableRowElement>, row: TData) {
    const blocked = (e.target as Element).closest(NO_ROW_CLICK)
    if (blocked && e.currentTarget.contains(blocked)) return
    onRowClick?.(row)
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTableRowElement>, row: TData) {
    if (e.target !== e.currentTarget) return
    if (e.key !== "Enter" && e.key !== " ") return
    e.preventDefault()
    onRowClick?.(row)
  }

  return (
    <TableBody>
      {rows.map((row) => (
        <TableRow
          key={row.id}
          aria-label={rowLabel?.(row.original)}
          tabIndex={onRowClick ? 0 : undefined}
          onClick={onRowClick ? (e) => handleClick(e, row.original) : undefined}
          onKeyDown={onRowClick ? (e) => handleKeyDown(e, row.original) : undefined}
        >
          <SortableContext items={sortableIds} strategy={horizontalListSortingStrategy}>
            {row.getVisibleCells().map((cell) => (
              <DragAlongCell
                key={cell.id}
                cell={cell}
                isResizing={isResizing}
                align={align[cell.column.id] ?? DEFAULT_ALIGN}
              />
            ))}
          </SortableContext>
        </TableRow>
      ))}
    </TableBody>
  )
}


// Siempre el mismo componente (no se remonta el tbody ni se pierde el foco).
// Mientras se redimensiona no se re-renderiza: solo cambian las variables CSS del
// <table>. Durante ese intervalo onRowClick/rowLabel/table pueden quedar desfasados;
// al terminar el resize se re-renderiza con las props actuales.
const MemoizedBody = memo(DataTableBody, (prev, next) => {
  if (prev.isResizing && next.isResizing) return true
  return (Object.keys(next) as (keyof BodyProps<unknown>)[]).every((k) =>
    k === "sortableIds" ? prev.sortableIds.join() === next.sortableIds.join() : prev[k] === next[k],
  )
}) as typeof DataTableBody
