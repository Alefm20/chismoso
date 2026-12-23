"use client"

import { useMemo, useSyncExternalStore } from "react"

import type { TableAlign } from "../table"

export type TableDensity = "comfortable" | "compact"

export type TablePreferenceColumn = {
  id: string
  defaultVisible?: boolean
  defaultSize?: number
  defaultAlign?: TableAlign
}

export type TablePreferences = {
  visibility: Record<string, boolean>
  order: string[]
  sizing: Record<string, number>
  density: TableDensity
  /** Alineación por columna; opcional en v1 (preferencias antiguas no la tienen). */
  align: Record<string, TableAlign>
}

const VERSION = 1
export const MIN_COLUMN_SIZE = 80
export const MAX_COLUMN_SIZE = 600
const CHANGE_EVENT = "findwork:table-preferences"

export function tablePreferencesKey(tableId: string) {
  return `findwork.table.${tableId}`
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange)
  window.addEventListener(CHANGE_EVENT, onChange)
  return () => {
    window.removeEventListener("storage", onChange)
    window.removeEventListener(CHANGE_EVENT, onChange)
  }
}

function read(key: string | undefined): string | null {
  if (!key) return null
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

// Descarta tamaños <= 0 o no finitos y limita el resto a [MIN, MAX].
function clampSize(size: unknown): number | undefined {
  if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) return undefined
  return Math.min(MAX_COLUMN_SIZE, Math.max(MIN_COLUMN_SIZE, size))
}

function normalizeOrder(ids: unknown, known: string[]): string[] {
  const set = new Set(known)
  const order: string[] = []
  for (const id of Array.isArray(ids) ? ids : []) {
    if (typeof id === "string" && set.has(id) && !order.includes(id)) order.push(id)
  }
  for (const id of known) if (!order.includes(id)) order.push(id)
  return order
}

function normalizeSizing(base: Record<string, number>, saved: unknown, known: string[]) {
  const out = { ...base }
  if (isRecord(saved)) {
    for (const [id, size] of Object.entries(saved)) {
      const clamped = clampSize(size)
      if (known.includes(id) && clamped !== undefined) out[id] = clamped
    }
  }
  return out
}

const ALIGNS: readonly string[] = ["start", "center", "end"]

// Parte de los defaults y aplica lo guardado: ids desconocidos y valores inválidos se ignoran.
function normalizeAlign(base: Record<string, TableAlign>, saved: unknown, known: string[]) {
  const out = { ...base }
  if (isRecord(saved)) {
    for (const [id, align] of Object.entries(saved)) {
      if (known.includes(id) && typeof align === "string" && ALIGNS.includes(align)) out[id] = align as TableAlign
    }
  }
  return out
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function defaults(columns: TablePreferenceColumn[]): TablePreferences {
  const sizing: Record<string, number> = {}
  for (const c of columns) {
    const size = clampSize(c.defaultSize)
    if (size !== undefined) sizing[c.id] = size
  }
  const align: Record<string, TableAlign> = {}
  for (const c of columns) if (c.defaultAlign && ALIGNS.includes(c.defaultAlign)) align[c.id] = c.defaultAlign
  return {
    visibility: Object.fromEntries(columns.map((c) => [c.id, c.defaultVisible ?? true])),
    order: columns.map((c) => c.id),
    sizing,
    density: "comfortable",
    align,
  }
}

function mergeVisibility(base: Record<string, boolean>, saved: unknown) {
  const out = { ...base }
  if (isRecord(saved)) {
    for (const id of Object.keys(base)) if (typeof saved[id] === "boolean") out[id] = saved[id] as boolean
  }
  return out
}

function parse(
  columns: TablePreferenceColumn[],
  raw: string | null,
  legacyRaw: string | null,
): TablePreferences {
  const base = defaults(columns)
  if (raw === null) {
    if (legacyRaw === null) return base
    try {
      return { ...base, visibility: mergeVisibility(base.visibility, JSON.parse(legacyRaw)) }
    } catch {
      return base
    }
  }
  let saved: unknown
  try {
    saved = JSON.parse(raw)
  } catch {
    return base
  }
  if (!isRecord(saved) || saved.v !== VERSION) return base

  const order = normalizeOrder(saved.order, base.order)
  const sizing = normalizeSizing(base.sizing, saved.sizing, base.order)

  return {
    visibility: mergeVisibility(base.visibility, saved.visibility),
    order,
    sizing,
    density: saved.density === "compact" ? "compact" : "comfortable",
    align: normalizeAlign(base.align, saved.align, base.order),
  }
}

// Preferencias de tabla en localStorage (visibilidad, orden, tamaño y densidad).
// useSyncExternalStore evita el setState-en-effect y el desajuste de hidratación:
// en servidor se pintan los defaults.
export function useTablePreferences(
  tableId: string,
  columns: TablePreferenceColumn[],
  options?: { legacyVisibilityKey?: string },
) {
  const key = tablePreferencesKey(tableId)
  const legacyKey = options?.legacyVisibilityKey
  const raw = useSyncExternalStore(subscribe, () => read(key), () => null)
  const legacyRaw = useSyncExternalStore(
    subscribe,
    () => (raw === null ? read(legacyKey) : null),
    () => null,
  )
  // Clave estable de las columnas para no reparsear si el array cambia de referencia.
  const columnsKey = JSON.stringify(columns)
  const prefs = useMemo(
    () => parse(JSON.parse(columnsKey) as TablePreferenceColumn[], raw, legacyRaw),
    [columnsKey, raw, legacyRaw],
  )

  const parsedColumns = useMemo(() => JSON.parse(columnsKey) as TablePreferenceColumn[], [columnsKey])

  // Los setters parten del estado ACTUAL en localStorage (no del último render),
  // para que varias escrituras en el mismo handler no se pisen.
  function current(): TablePreferences {
    const nowRaw = read(key)
    return parse(parsedColumns, nowRaw, nowRaw === null ? read(legacyKey) : null)
  }

  function update(change: (prev: TablePreferences) => Partial<TablePreferences>) {
    const prev = current()
    const next = { ...prev, ...change(prev) }
    const ids = prev.order
    const normalized: TablePreferences = {
      ...next,
      order: normalizeOrder(next.order, ids),
      sizing: normalizeSizing(defaults(parsedColumns).sizing, next.sizing, ids),
      align: normalizeAlign(defaults(parsedColumns).align, next.align, ids),
    }
    try {
      localStorage.setItem(key, JSON.stringify({ v: VERSION, ...normalized }))
      // La clave legacy solo se borra en el primer guardado; hasta entonces se sigue leyendo.
      if (legacyKey) localStorage.removeItem(legacyKey)
      window.dispatchEvent(new Event(CHANGE_EVENT))
    } catch {
      // localStorage no disponible (modo privado, etc.); la preferencia no persiste.
    }
  }

  return {
    ...prefs,
    setVisibility(id: string, visible: boolean) {
      update((p) => ({ visibility: { ...p.visibility, [id]: visible } }))
    },
    toggle(id: string) {
      update((p) => ({ visibility: { ...p.visibility, [id]: !p.visibility[id] } }))
    },
    setOrder(ids: string[]) {
      update(() => ({ order: ids }))
    },
    setSizing(sizing: Record<string, number>) {
      // Los valores no válidos se ignoran y se conserva el tamaño anterior.
      update((p) => ({ sizing: normalizeSizing(p.sizing, sizing, p.order) }))
    },
    // Borra el tamaño guardado: la columna vuelve a su defaultSize (o al de TanStack si no tiene).
    clearSizing(ids: string[]) {
      update((p) => ({
        sizing: Object.fromEntries(Object.entries(p.sizing).filter(([id]) => !ids.includes(id))),
      }))
    },
    setDensity(density: TableDensity) {
      update(() => ({ density }))
    },
    setAlign(id: string, align: TableAlign) {
      update((p) => ({ align: { ...p.align, [id]: align } }))
    },
    reset() {
      try {
        localStorage.removeItem(key)
        if (legacyKey) localStorage.removeItem(legacyKey)
        window.dispatchEvent(new Event(CHANGE_EVENT))
      } catch {
        // sin localStorage no hay nada que borrar
      }
    },
  }
}
