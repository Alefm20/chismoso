"use client"
// Lista con los filtros en la dirección, para poder enlazarla ya filtrada. Lo que se escribe en
// el buscador y la página no van en ella.
import { useState } from "react"
import { DEFAULT_PAGE_SIZE, type ListQuery } from "@/components/ds/screens/list-screen"

type Values = Readonly<Record<string, string>>

/** `values` y `setValues`: los filtros de useUrlState. Si cambian desde fuera (un enlace), se vuelve a la página 1. */
export function useUrlList(values: Values, setValues: (next: Record<string, string>) => void) {
  const keys = Object.keys(values)
  const key = keys.map((k) => values[k]).join("|")
  const [list, setList] = useState({ q: "", page: 1, pageSize: DEFAULT_PAGE_SIZE, key })
  const query: ListQuery = { filters: { q: list.q, ...values }, page: list.key === key ? list.page : 1, pageSize: list.pageSize }

  function onQueryChange({ filters, page, pageSize }: ListQuery) {
    const next = Object.fromEntries(keys.map((k) => [k, filters[k] ?? ""]))
    const nextKey = keys.map((k) => next[k]).join("|")
    if (nextKey !== key) setValues(next)
    setList({ q: filters.q, page, pageSize, key: nextKey })
  }
  return { query, onQueryChange }
}

/** Campo de useUrlState que solo acepta uno de `options`; vacío, sin filtrar. */
export const oneOf = (...options: readonly string[]) => ({ default: "", parse: (raw: string) => (options.includes(raw) ? raw : undefined) })
