"use client"

import { useCallback, useInsertionEffect, useRef, useState } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"

export type UrlField<T> = {
  default: T
  // Devuelve el valor normalizado o undefined si el crudo no es válido (-> default).
  // Debe devolver primitivos (string/number/boolean): el estado se compara por
  // identidad (Object.is); con objetos habría un render nuevo en cada lectura.
  parse: (raw: string) => T | undefined
  serialize?: (value: T) => string
}
export type UrlSchema<T> = { [K in keyof T]: UrlField<T[K]> }

function shallowEqual<T extends Record<string, unknown>>(a: T, b: T): boolean {
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every((k) => Object.is(a[k], b[k]))
}

// Estado en la URL. `setState` tiene identidad estable; dos llamadas en el mismo
// tick acumulan sus cambios (no se pisan). Ausente (`?`) y vacío (`?k=`) son
// valores distintos para `parse`.
export function useUrlState<T extends Record<string, unknown>>(
  schema: UrlSchema<T>,
): [T, (patch: Partial<T>) => void] {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const search = searchParams.toString()

  const fresh = {} as Record<string, unknown>
  for (const key of Object.keys(schema)) {
    const field = (schema as Record<string, UrlField<unknown>>)[key]
    const raw = searchParams.get(key)
    const parsed = raw === null ? undefined : field.parse(raw)
    fresh[key] = parsed === undefined ? field.default : parsed
  }
  // Identidad estable mientras los valores no cambian (el schema puede ser en línea).
  const [state, setCached] = useState(fresh)
  if (!shallowEqual(state, fresh)) setCached(fresh)

  const schemaRef = useRef(schema)
  const searchRef = useRef(search)
  const routerRef = useRef(router)
  const pathRef = useRef(pathname)
  // Query completa que pedimos y la URL aún no confirma.
  const pendingRef = useRef<string | null>(null)
  useInsertionEffect(() => {
    schemaRef.current = schema
    // Se vacía cuando la URL confirmada lo alcanza o cambia por otra vía
    // (atrás/adelante). Renders sin cambio de URL no lo tocan.
    if (pendingRef.current !== null && (search === pendingRef.current || search !== searchRef.current)) {
      pendingRef.current = null
    }
    searchRef.current = search
    routerRef.current = router
    pathRef.current = pathname
  })

  const setState = useCallback((patch: Partial<T>) => {
    const sch = schemaRef.current as Record<string, UrlField<unknown>>
    if (pendingRef.current === searchRef.current) pendingRef.current = null
    const params = new URLSearchParams(pendingRef.current ?? searchRef.current)
    for (const key of Object.keys(patch)) {
      const field = sch[key]
      if (!field) continue
      const value = patch[key]
      const ser = field.serialize ?? String
      const text = ser(value)
      if (value === field.default || text === ser(field.default)) params.delete(key)
      else params.set(key, text)
    }
    const qs = params.toString()
    pendingRef.current = qs
    routerRef.current.replace(qs ? `${pathRef.current}?${qs}` : pathRef.current, { scroll: false })
  }, [])

  return [state as T, setState]
}
